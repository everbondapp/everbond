// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {BondToken} from "./BondToken.sol";
import {IPonsEscrow} from "./interfaces/IPons.sol";

interface IStyleSource {
    function styles() external view returns (IStyleCount);
}

interface IStyleCount {
    function count() external view returns (uint256);
}

/// @notice One vault per main coin. It is the coin's creator fee recipient on Pons, so trading
/// fees land here as ETH. The locked share becomes budget for new bonds: tokens priced in the main
/// coin, each with its whole supply in a Uniswap v4 position that this contract cannot withdraw.
contract EverbondVault is IUnlockCallback {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    enum Mode { Steady, Volume, Highs, Snowball, WindDown }

    struct Settings {
        Mode mode;
        bool paused;
        uint32 gap;        // seconds between bonds; the first gap for Snowball and WindDown
        uint32 endGap;     // the gap Snowball shrinks to, or WindDown grows to
        uint32 quiet;      // Volume and Highs: one bond after this long without a trigger; 0 = never, Volume only
        uint96 feeStep;    // Volume: wei of creator fees per bond
        uint24 tickStep;   // Highs: ticks above the best price that set off a bond
        uint96 spend;      // wei of budget per bond, caller refund included
        uint96 reserve;    // wei always left in the budget
        uint32 maxBonds;   // 0 = no limit
        uint16 dailyCap;   // 0 = no limit
        uint24 poolFee;    // LP fee of new bonds, in hundredths of a bip
        uint32 styleId;
    }

    error AlreadyInitialized();
    error NotFactory();
    error NotCreator();
    error NotPoolManager();
    error BadSettings();
    error BadWords();
    error NothingDue();
    error UnknownBond();
    error NoFreePool();
    error DeployFailed();
    error NoLaunchLiquidity();
    error Reentered();
    error TransferFailed();

    event FeesReceived(uint256 amount, uint256 toBudget, uint256 toCreator);
    event ToppedUp(address indexed from, uint256 amount);
    event ToppedUpWithdrawn(uint256 amount);
    event CreatorPaid(address indexed to, uint256 amount);
    event Bonded(
        address indexed bond, uint256 indexed index, bytes32 seed, uint32 styleId,
        uint24 poolFee, uint256 coinBought, uint256 bondBurned, uint256 spent, address caller
    );
    event BondFeesCollected(address indexed bond, uint256 coinAmount, uint256 bondAmount);
    event SettingsChanged(Settings settings);
    event WordsChanged(string[] first, string[] second);
    event CreatorChanged(address indexed creator);

    uint256 internal constant SUPPLY = 1_000_000_000 ether;
    int24 internal constant SPACING = 200;
    /// @dev A bond opens at 0.1 main coin each, so its opening value is 10% of the coin's.
    int24 internal constant OPEN_TICK = -23_000;
    int24 internal constant EDGE_TICK = 887_200;
    uint256 internal constant MIN_SPEND = 0.0001 ether;
    uint256 internal constant MAX_SPEND = 0.05 ether;
    uint256 internal constant CALLER_TIP = 0.00001 ether;
    uint256 internal constant MAX_BATCH = 10;
    uint256 internal constant POOL_TRIES = 16;
    uint24 internal constant MIN_TICK_STEP = 200;
    uint256 internal constant MAX_QUIET = 30 days;
    /// @dev Budget buys may use at most 1/400 of the coin pool's ETH depth per ten minutes. Trading around one
    /// buy then costs more in Pons fees than it takes. Someone who holds through many buys still gains from
    /// them, as with any buyback; the long window only gives everyone else time to trade against that.
    uint256 internal constant DEPTH_DIVISOR = 400;
    uint256 internal constant BUY_WINDOW = 600;
    /// @dev Calls are at least one gap apart, or this much when the gap is longer.
    uint256 internal constant CALL_WINDOW = 60;
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    address public immutable factory;
    IPoolManager public immutable poolManager;
    IPonsEscrow public immutable escrow;

    address public coin;
    address public creator;
    uint16 public shareBps; // creator fees that make bonds; fixed at launch
    bool private locked;
    PoolKey public coinKey;
    Settings private _settings;
    string[] private _first;
    string[] private _second;

    uint256 public feeBudget;     // from trading fees; can only be spent on bonds
    uint256 public topUpBudget;   // sent in by hand; the creator can take it back
    uint256 public creatorOwed;
    uint256 public feesSinceBond; // Volume mode
    uint256 public totalFees;
    uint256 public lastBondAt;
    uint256 public lastBuyAt;
    uint128 public launchLiquidity; // the locked Pons position; later liquidity cannot raise the buy limit
    uint160 public launchSqrtPrice; // the cheapest the coin can really be; nothing is for sale beyond it
    uint256 public scheduleStart; // index the current schedule counts from
    int24 public bestTick;        // lowest pool tick seen: ETH is currency0, so lower = dearer coin
    uint256 public today;
    uint256 public todayCount;
    address[] public bonds;
    mapping(address bond => uint24 fee) public feeOf; // nonzero only for this vault's bonds

    modifier nonReentrant() {
        if (locked) revert Reentered();
        locked = true;
        _;
        locked = false;
    }

    modifier onlyCreator() {
        if (msg.sender != creator) revert NotCreator();
        _;
    }

    constructor(IPoolManager poolManager_, IPonsEscrow escrow_) {
        factory = msg.sender;
        poolManager = poolManager_;
        escrow = escrow_;
        creator = DEAD; // the implementation itself is never used
    }

    // ------------------------------------------------------------------ setup

    function initialize(address creator_, uint16 shareBps_, Settings calldata s, string[] calldata a, string[] calldata b)
        external
    {
        if (msg.sender != factory) revert NotFactory();
        if (creator != address(0)) revert AlreadyInitialized();
        if (shareBps_ < 1_000 || shareBps_ > 10_000 || creator_ == address(0)) revert BadSettings();
        creator = creator_;
        shareBps = shareBps_;
        _setSettings(s);
        _setWords(a, b);
    }

    function bindCoin(address coin_, uint24 fee, int24 spacing, address hook) external {
        if (msg.sender != factory) revert NotFactory();
        if (coin != address(0)) revert AlreadyInitialized();
        coin = coin_;
        coinKey = PoolKey(Currency.wrap(address(0)), Currency.wrap(coin_), fee, spacing, IHooks(hook));
        lastBondAt = block.timestamp;
        lastBuyAt = block.timestamp;
        (launchSqrtPrice, bestTick,,) = poolManager.getSlot0(coinKey.toId());
        // Pons locks the whole supply from the lowest usable tick up to the opening price. Read it at that
        // low end: the pool reports no active liquidity until the first buy.
        (launchLiquidity,) = poolManager.getTickLiquidity(coinKey.toId(), TickMath.minUsableTick(spacing));
        if (launchLiquidity == 0) revert NoLaunchLiquidity(); // the vault could never buy
    }

    function _spotTick() private view returns (int24 tick) {
        (, tick,,) = poolManager.getSlot0(coinKey.toId());
    }

    // ------------------------------------------------------------------ money in

    /// @dev Escrow payouts are fees and get split. Anything else is a top-up.
    receive() external payable {
        if (msg.sender == address(escrow)) {
            uint256 toBudget = msg.value * shareBps / 10_000;
            feeBudget += toBudget;
            creatorOwed += msg.value - toBudget;
            feesSinceBond += msg.value;
            totalFees += msg.value;
            emit FeesReceived(msg.value, toBudget, msg.value - toBudget);
        } else {
            topUpBudget += msg.value;
            emit ToppedUp(msg.sender, msg.value);
        }
    }

    /// @notice Pull swept creator fees from Pons. Anyone can call it.
    function harvest() public returns (uint256 amount) {
        amount = escrow.balanceOf(address(this));
        // If Pons refuses to pay out, the fees stay in the escrow and the vault carries on with what it has.
        if (amount != 0) try escrow.claim() {} catch { amount = 0; }
    }

    // ------------------------------------------------------------------ bonding

    function budget() public view returns (uint256) {
        return feeBudget + topUpBudget;
    }

    function bondCount() external view returns (uint256) {
        return bonds.length;
    }

    /// @notice The wait before the next bond, for the timed modes.
    function currentGap() public view returns (uint256) {
        Settings storage s = _settings;
        if (s.mode == Mode.Steady || s.mode == Mode.Volume || s.mode == Mode.Highs) return s.gap;
        uint256 steps = bonds.length - scheduleStart;
        if (s.mode == Mode.Snowball) {
            uint256 g = steps > 31 ? 0 : uint256(s.gap) >> steps;
            return g < s.endGap ? s.endGap : g;
        }
        uint256 w = steps > 31 ? type(uint32).max : uint256(s.gap) << steps;
        return w > s.endGap ? s.endGap : w;
    }

    /// @notice How many bonds the schedule and the budget allow right now, up to 10.
    function due() public view returns (uint256 n) {
        Settings storage s = _settings;
        if (s.paused || coin == address(0)) return 0;
        // One call per gap (a minute at most), so owed bonds cannot be rushed out with no room left to buy.
        if (block.timestamp - lastBuyAt < (s.gap < CALL_WINDOW ? s.gap : CALL_WINDOW)) return 0;
        uint256 elapsed = block.timestamp - lastBondAt;
        if (s.mode == Mode.Steady) {
            n = elapsed / s.gap;
        } else if (s.mode == Mode.Snowball || s.mode == Mode.WindDown) {
            n = elapsed >= currentGap() ? 1 : 0;
        } else {
            if (s.mode == Mode.Volume) {
                n = feesSinceBond / s.feeStep;
            } else {
                n = int256(bestTick) - int256(_spotTick()) >= int256(uint256(s.tickStep)) ? 1 : 0;
            }
            if (elapsed < s.gap) n = 0;
            else if (n == 0 && s.quiet != 0 && elapsed >= s.quiet) n = 1;
        }
        if (n > MAX_BATCH) n = MAX_BATCH;

        uint256 total = budget();
        uint256 affordable = total > s.reserve ? (total - s.reserve) / s.spend : 0;
        if (n > affordable) n = affordable;
        if (s.maxBonds != 0) {
            uint256 left = s.maxBonds > bonds.length ? s.maxBonds - bonds.length : 0;
            if (n > left) n = left;
        }
        if (s.dailyCap != 0) {
            uint256 used = today == block.timestamp / 1 days ? todayCount : 0;
            uint256 leftToday = s.dailyCap > used ? s.dailyCap - used : 0;
            if (n > leftToday) n = leftToday;
        }
    }

    /// @notice Make the bonds that are due. Anyone can call it; the budget refunds the caller's gas
    /// at the base fee plus a small tip, never more than the bonds spend on the main coin.
    function bond(uint256 max) external nonReentrant returns (uint256 made) {
        uint256 gasAtStart = gasleft();
        harvest();
        made = due();
        if (made > max) made = max;
        if (made == 0) revert NothingDue();

        Settings memory s = _settings;
        _advance(s, made);

        uint256 perBuy = s.spend / 2;
        uint256 room = buyRoom() / made;
        if (perBuy > room) perBuy = room; // what is not spent stays in the budget
        uint256 cap = perBuy * made; // so calling can never be a way to drain the budget
        uint256 tip = perBuy / 20 < CALLER_TIP ? perBuy / 20 : CALLER_TIP;
        lastBuyAt = block.timestamp;
        for (uint256 i; i < made; ++i) _bondOnce(s, perBuy);
        if (s.mode == Mode.Highs) {
            // Read after the vault's own buys, so they never count as a new high.
            int24 tick = _spotTick();
            if (tick < bestTick) bestTick = tick;
        }

        uint256 refund = (gasAtStart - gasleft() + 60_000) * block.basefee * 110 / 100 + tip * made;
        if (refund > cap) refund = cap;
        _spend(perBuy * made + refund);
        _send(msg.sender, refund);
    }

    /// @notice The most the next call may spend on buying the main coin.
    function buyRoom() public view returns (uint256) {
        (uint160 sqrtPrice,,,) = poolManager.getSlot0(coinKey.toId());
        // Until the first buy, anyone can move the price past the opening for free. It means nothing there.
        if (sqrtPrice > launchSqrtPrice) sqrtPrice = launchSqrtPrice;
        uint256 depth = FullMath.mulDiv(launchLiquidity, 1 << 96, sqrtPrice);
        uint256 waited = block.timestamp - lastBuyAt;
        if (waited > BUY_WINDOW) waited = BUY_WINDOW;
        return depth * waited / (DEPTH_DIVISOR * BUY_WINDOW);
    }

    function _advance(Settings memory s, uint256 made) private {
        if (s.mode == Mode.Volume) {
            uint256 used = uint256(s.feeStep) * made;
            feesSinceBond = feesSinceBond > used ? feesSinceBond - used : 0;
        }
        if (s.mode == Mode.Steady) {
            // Move the clock by what was made, so a small call cannot erase bonds that are owed.
            uint256 backlog = MAX_BATCH * s.gap;
            uint256 oldest = block.timestamp > backlog ? block.timestamp - backlog : 0;
            lastBondAt = (lastBondAt > oldest ? lastBondAt : oldest) + made * s.gap;
        } else {
            lastBondAt = block.timestamp;
        }
        uint256 day = block.timestamp / 1 days;
        if (today != day) (today, todayCount) = (day, 0);
        todayCount += made;
    }

    function _bondOnce(Settings memory s, uint256 buy) private {
        uint256 index = bonds.length;
        bytes32 seed = keccak256(abi.encode(address(this), index, blockhash(block.number - 1), block.timestamp));
        (string memory name_, string memory symbol_) = _nameFor(seed);
        address token = _deploy(name_, symbol_, seed, s);
        bonds.push(token);
        feeOf[token] = s.poolFee;

        (uint256 coinBought, uint256 burned) = abi.decode(
            poolManager.unlock(abi.encode(true, token, s.poolFee, buy)), (uint256, uint256)
        );
        emit Bonded(token, index, seed, s.styleId, s.poolFee, coinBought, burned, buy, msg.sender);
    }

    /// @dev Anyone can open a v4 pool for an address that has no token yet. The address therefore depends on
    /// the caller and the gas they send, and any address whose pool is already open is skipped.
    function _deploy(string memory name_, string memory symbol_, bytes32 seed, Settings memory s) private returns (address token) {
        bytes memory init = abi.encodePacked(type(BondToken).creationCode, abi.encode(name_, symbol_, coin, seed, s.styleId, SUPPLY));
        bytes32 initHash = keccak256(init);
        uint256 entropy = gasleft();
        for (uint256 i; i < POOL_TRIES; ++i) {
            bytes32 salt = keccak256(abi.encode(seed, msg.sender, entropy, i));
            token = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, initHash)))));
            (PoolKey memory key,) = bondKey(token, s.poolFee);
            (uint160 opened,,,) = poolManager.getSlot0(key.toId());
            if (opened != 0) continue;
            assembly ("memory-safe") { token := create2(0, add(init, 32), mload(init), salt) }
            if (token == address(0)) revert DeployFailed();
            return token;
        }
        revert NoFreePool();
    }

    /// @notice Send a bond's trading fees to the creator. Liquidity never moves.
    function collect(address[] calldata list) external nonReentrant {
        for (uint256 i; i < list.length; ++i) {
            uint24 fee = feeOf[list[i]];
            if (fee == 0) revert UnknownBond();
            (uint256 c, uint256 b) =
                abi.decode(poolManager.unlock(abi.encode(false, list[i], fee, uint256(0))), (uint256, uint256));
            emit BondFeesCollected(list[i], c, b);
        }
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (bool open, address token, uint24 fee, uint256 buy) = abi.decode(data, (bool, address, uint24, uint256));
        return open ? _open(token, fee, buy) : _collect(token, fee);
    }

    function _open(address token, uint24 fee, uint256 buy) private returns (bytes memory) {
        (PoolKey memory key, bool bondIs0) = bondKey(token, fee);
        poolManager.initialize(key, TickMath.getSqrtPriceAtTick(bondIs0 ? OPEN_TICK : -OPEN_TICK));

        // The whole supply, one-sided, from the opening price up.
        (BalanceDelta added,) = poolManager.modifyLiquidity(key, _range(bondIs0, _liquidity()), "");
        uint256 owed = uint256(uint128(-(bondIs0 ? added.amount0() : added.amount1())));
        poolManager.sync(Currency.wrap(token));
        BondToken(token).transfer(address(poolManager), owed);
        poolManager.settle();

        if (buy == 0) return abi.encode(uint256(0), uint256(0));

        // Buy the main coin with budget, spend all of it on the new bond, burn what comes back.
        BalanceDelta bought =
            poolManager.swap(coinKey, SwapParams(true, -int256(buy), TickMath.MIN_SQRT_PRICE + 1), "");
        poolManager.settle{value: uint256(uint128(-bought.amount0()))}();
        uint256 coinIn = uint256(uint128(bought.amount1()));

        bool zeroForOne = !bondIs0;
        BalanceDelta first = poolManager.swap(
            key,
            SwapParams(zeroForOne, -int256(coinIn), zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1),
            ""
        );
        uint256 out = uint256(uint128(bondIs0 ? first.amount0() : first.amount1()));
        poolManager.take(Currency.wrap(token), DEAD, out);
        return abi.encode(coinIn, out);
    }

    function _collect(address token, uint24 fee) private returns (bytes memory) {
        (PoolKey memory key, bool bondIs0) = bondKey(token, fee);
        (BalanceDelta d,) = poolManager.modifyLiquidity(key, _range(bondIs0, 0), "");
        uint256 a0 = uint256(uint128(d.amount0()));
        uint256 a1 = uint256(uint128(d.amount1()));
        if (a0 != 0) poolManager.take(key.currency0, creator, a0);
        if (a1 != 0) poolManager.take(key.currency1, creator, a1);
        return bondIs0 ? abi.encode(a1, a0) : abi.encode(a0, a1);
    }

    function bondKey(address token, uint24 fee) public view returns (PoolKey memory key, bool bondIs0) {
        bondIs0 = token < coin;
        (address c0, address c1) = bondIs0 ? (token, coin) : (coin, token);
        key = PoolKey(Currency.wrap(c0), Currency.wrap(c1), fee, SPACING, IHooks(address(0)));
    }

    function _range(bool bondIs0, uint256 liquidity) private pure returns (ModifyLiquidityParams memory) {
        (int24 lower, int24 upper) = bondIs0 ? (OPEN_TICK, EDGE_TICK) : (-EDGE_TICK, -OPEN_TICK);
        return ModifyLiquidityParams(lower, upper, int256(liquidity), bytes32(0));
    }

    /// @dev Both orientations mirror each other, so one formula covers them.
    function _liquidity() private pure returns (uint256) {
        uint160 a = TickMath.getSqrtPriceAtTick(-EDGE_TICK);
        uint160 b = TickMath.getSqrtPriceAtTick(-OPEN_TICK);
        return FullMath.mulDiv(SUPPLY, 1 << 96, b - a) - 1e9;
    }

    // ------------------------------------------------------------------ names

    function _nameFor(bytes32 seed) private view returns (string memory name_, string memory symbol_) {
        string memory a = _first[uint256(uint64(bytes8(seed))) % _first.length];
        string memory b = _second[uint256(uint64(bytes8(seed << 64))) % _second.length];
        name_ = string.concat(a, " ", b);
        symbol_ = string.concat(_upper(a, 4), _upper(b, 5));
    }

    function _upper(string memory word, uint256 max) private pure returns (string memory) {
        bytes memory w = bytes(word);
        bytes memory out = new bytes(max);
        uint256 n;
        for (uint256 i; i < w.length && n < max; ++i) {
            bytes1 c = w[i];
            if (c >= 0x61 && c <= 0x7a) c = bytes1(uint8(c) - 32);
            if ((c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39)) out[n++] = c;
        }
        assembly { mstore(out, n) }
        return string(out);
    }

    // ------------------------------------------------------------------ creator

    function settings() external view returns (Settings memory) {
        return _settings;
    }

    function words() external view returns (string[] memory, string[] memory) {
        return (_first, _second);
    }

    function setSettings(Settings calldata s) external onlyCreator {
        _setSettings(s);
    }

    function setWords(string[] calldata a, string[] calldata b) external onlyCreator {
        _setWords(a, b);
    }

    function setCreator(address next) external onlyCreator {
        if (next == address(0)) revert BadSettings();
        creator = next;
        emit CreatorChanged(next);
    }

    /// @notice Pay the creator's share. Anyone can call it; it only ever goes to the creator.
    function payCreator() external nonReentrant {
        harvest();
        uint256 amount = creatorOwed;
        creatorOwed = 0;
        emit CreatorPaid(creator, amount);
        _send(creator, amount);
    }

    /// @notice Take back ETH that was topped up by hand. Budget that came from fees stays.
    function withdrawTopUp(uint256 amount) external onlyCreator nonReentrant {
        topUpBudget -= amount;
        emit ToppedUpWithdrawn(amount);
        _send(msg.sender, amount);
    }

    function _setSettings(Settings calldata s) private {
        if (s.gap == 0 || s.spend < MIN_SPEND || s.spend > MAX_SPEND) revert BadSettings();
        if (s.poolFee < 3_000 || s.poolFee > 10_000) revert BadSettings();
        if (s.mode == Mode.Volume && s.feeStep == 0) revert BadSettings();
        if (s.mode == Mode.Highs && (s.tickStep < MIN_TICK_STEP || s.quiet == 0 || s.quiet > MAX_QUIET)) revert BadSettings();
        if (s.mode == Mode.Snowball && (s.endGap == 0 || s.endGap > s.gap)) revert BadSettings();
        if (s.mode == Mode.WindDown && s.endGap < s.gap) revert BadSettings();
        if (s.styleId >= IStyleSource(factory).styles().count()) revert BadSettings();
        if (s.mode != _settings.mode) {
            // A new schedule starts from nothing: no owed bonds, no fees counted under the old one.
            if (coin != address(0)) {
                harvest();
                lastBondAt = block.timestamp;
            }
            scheduleStart = bonds.length;
            feesSinceBond = 0;
        }
        // Saving settings also restarts the high mark, so a one-off spike cannot switch Highs off for good.
        if (s.mode == Mode.Highs && coin != address(0)) bestTick = _spotTick();
        _settings = s;
        emit SettingsChanged(s);
    }

    function _setWords(string[] calldata a, string[] calldata b) private {
        if (a.length == 0 || b.length == 0 || a.length > 32 || b.length > 32) revert BadWords();
        for (uint256 i; i < a.length; ++i) _checkWord(a[i]);
        for (uint256 i; i < b.length; ++i) _checkWord(b[i]);
        _first = a;
        _second = b;
        emit WordsChanged(a, b);
    }

    /// @dev Letters, digits and inner spaces only, with at least one letter or digit first, so a
    /// name can never break the metadata JSON and a ticker is never empty.
    function _checkWord(string calldata word) private pure {
        bytes calldata w = bytes(word);
        if (w.length == 0 || w.length > 20) revert BadWords();
        for (uint256 i; i < w.length; ++i) {
            bytes1 c = w[i];
            bool ok = (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39);
            if (!ok && (c != 0x20 || i == 0 || i == w.length - 1)) revert BadWords();
        }
    }

    // ------------------------------------------------------------------ accounting

    /// @dev Fee budget goes first, so a top-up stays withdrawable for as long as possible.
    function _spend(uint256 amount) private {
        uint256 fromFees = amount < feeBudget ? amount : feeBudget;
        feeBudget -= fromFees;
        topUpBudget -= amount - fromFees;
    }

    function _send(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
