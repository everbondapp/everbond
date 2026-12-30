// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {EverbondFactory} from "../src/EverbondFactory.sol";
import {EverbondVault} from "../src/EverbondVault.sol";
import {EverbondStyles} from "../src/EverbondStyles.sol";
import {EverbondBoard} from "../src/EverbondBoard.sol";
import {BondToken} from "../src/BondToken.sol";
import {IPonsFactory, IPonsEscrow} from "../src/interfaces/IPons.sol";

interface IEscrowCredit { function credit(address recipient) external payable; }

contract Trader is IUnlockCallback {
    IPoolManager immutable pm;
    constructor(IPoolManager pm_) { pm = pm_; }
    receive() external payable {}

    function swap(PoolKey memory key, bool zeroForOne, uint256 amountIn) external payable returns (uint256) {
        return abi.decode(pm.unlock(abi.encode(key, zeroForOne, amountIn)), (uint256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, bool z, uint256 amountIn) = abi.decode(data, (PoolKey, bool, uint256));
        BalanceDelta d = pm.swap(key, SwapParams(z, -int256(amountIn), z ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1), "");
        (Currency cin, Currency cout) = z ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        uint256 owe = uint256(uint128(-(z ? d.amount0() : d.amount1())));
        uint256 out = uint256(uint128(z ? d.amount1() : d.amount0()));
        if (Currency.unwrap(cin) == address(0)) pm.settle{value: owe}();
        else { pm.sync(cin); ERC20(Currency.unwrap(cin)).transfer(address(pm), owe); pm.settle(); }
        pm.take(cout, address(this), out);
        return abi.encode(out);
    }
}

/// Runs against live Robinhood Chain state: the real Pons v3 factory, hook, escrow and Uniswap v4.
contract EverbondForkTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IPonsFactory constant PONS = IPonsFactory(0x134216dE473810945cD63d6c874e7a5c42E64ced);
    IPonsEscrow constant ESCROW = IPonsEscrow(0xBb7CfC31ce0f041D8C63C6A21d8C1076e29EE95C);
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);

    EverbondFactory f;
    EverbondBoard board;
    Trader trader;
    address creator = makeAddr("creator");
    address keeper = makeAddr("keeper");

    receive() external payable {}

    function setUp() public {
        // Set BLOCK to pin the fork: Forge then keeps what it read on disk, and reruns are quick.
        string memory rpc = vm.envOr("RPC", string("https://robinhood.drpc.org"));
        uint256 at = vm.envOr("BLOCK", uint256(0));
        if (at == 0) vm.createSelectFork(rpc); else vm.createSelectFork(rpc, at);
        f = new EverbondFactory(PONS, ESCROW, PM, new EverbondStyles());
        board = new EverbondBoard(PONS, PM);
        trader = new Trader(PM);
        vm.deal(creator, 100 ether);
        vm.deal(address(this), 100 ether);
        vm.deal(keeper, 1 ether);
        vm.fee(0.02 gwei);
    }

    function _settings() internal pure returns (EverbondVault.Settings memory s) {
        s.gap = 60; s.spend = 0.001 ether; s.poolFee = 3_000; s.feeStep = 0.001 ether; s.tickStep = 953;
    }

    function _words() internal pure returns (string[] memory a, string[] memory b) {
        a = new string[](3); b = new string[](3);
        (a[0], a[1], a[2]) = ("Iron", "Velvet", "Long");
        (b[0], b[1], b[2]) = ("Otter", "Harbor", "Quartz");
    }

    function _launch(EverbondVault.Settings memory s, uint256 devBuy, uint256 budget) internal returns (address coin, EverbondVault v) {
        EverbondFactory.Launch memory p;
        (p.name, p.symbol, p.description) = ("Test Coin", "TEST", "fork test");
        (p.shareBps, p.settings, p.devBuy, p.budget) = (5_000, s, devBuy, budget);
        (p.first, p.second) = _words();
        p.salt = keccak256("salt");
        uint256 value = PONS.launchFee() + devBuy + budget;
        vm.prank(creator);
        address payable vault;
        (coin, vault) = f.launch{value: value}(p);
        v = EverbondVault(vault);
        vm.warp(vm.getBlockTimestamp() + 5); vm.roll(vm.getBlockNumber() + 50);
    }

    function _coinKey(EverbondVault v) internal view returns (PoolKey memory k) {
        (k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks) = v.coinKey();
    }

    /// The operator's sweep credits the escrow from the hook, so do the same thing.
    function _sweepIn(EverbondVault v, uint256 amount) internal {
        address hook = PONS.hookOf(v.coin());
        vm.deal(hook, hook.balance + amount);
        vm.prank(hook);
        IEscrowCredit(address(ESCROW)).credit{value: amount}(address(v));
    }

    function test_launch_routes_fees_to_vault_and_dev_buy_to_creator() public {
        (address coin, EverbondVault v) = _launch(_settings(), 0.01 ether, 0.02 ether);
        assertEq(PONS.getLaunchedToken(coin).creatorFeeRecipient, address(v));
        assertGt(ERC20(coin).balanceOf(creator), 0, "dev buy delivered");
        assertEq(ERC20(coin).balanceOf(address(f)), 0);
        assertEq(address(f).balance, 0);
        assertEq(v.topUpBudget(), 0.02 ether);
        assertEq(f.vaultOf(coin), address(v));
        assertEq(v.creator(), creator);
    }

    function test_bond_creates_locked_tradeable_pool() public {
        (address coin, EverbondVault v) = _launch(_settings(), 0, 0.05 ether);
        trader.swap{value: 0.2 ether}(_coinKey(v), true, 0.2 ether);
        vm.warp(vm.getBlockTimestamp() + 60 * 6);
        vm.roll(vm.getBlockNumber() + 100);
        uint256 dueNow = v.due();
        assertEq(dueNow, 6);
        uint256 before = keeper.balance;
        vm.prank(keeper);
        uint256 g = gasleft();
        assertEq(v.bond(10), 6);
        console2.log("gas for 6 bonds", g - gasleft());
        assertGt(keeper.balance, before, "caller refunded");
        assertEq(v.bondCount(), 6);
        assertEq(address(v).balance, v.budget() + v.creatorOwed(), "books match balance");

        bool saw0; bool saw1;
        for (uint256 i; i < 6; ++i) {
            address b = v.bonds(i);
            (PoolKey memory key, bool is0) = v.bondKey(b, 3_000);
            if (is0) saw0 = true; else saw1 = true;
            assertGt(PM.getLiquidity(key.toId()), 0, "pool is live");
            assertLt(BondToken(b).balanceOf(address(v)), 1e18, "supply is in the pool");
            assertGt(BondToken(b).balanceOf(address(0xdEaD)), 0, "first buy burned");

            // Buy the bond with the coin, then sell it back: both directions must work.
            uint256 coins = ERC20(coin).balanceOf(address(trader)) / 20;
            uint256 got = trader.swap(key, !is0, coins);
            assertGt(got, 0);
            uint256 back = trader.swap(key, is0, got);
            assertGt(back, 0);
            assertLt(back, coins, "no free money");

            address[] memory one = new address[](1); one[0] = b;
            uint256 c0 = ERC20(coin).balanceOf(creator);
            v.collect(one);
            assertGt(ERC20(coin).balanceOf(creator), c0, "bond fees reach the creator");
            assertGt(PM.getLiquidity(key.toId()), 0, "liquidity untouched by collect");
        }
        console2.log("covered bond=currency0", saw0, "bond=currency1", saw1);
        console2.log(BondToken(v.bonds(0)).name(), BondToken(v.bonds(0)).symbol());
    }

    function test_opening_price_is_a_tenth_of_the_coin() public {
        (address coin, EverbondVault v) = _launch(_settings(), 0, 0.05 ether);
        uint256 coins = trader.swap{value: 0.1 ether}(_coinKey(v), true, 0.1 ether);
        vm.warp(vm.getBlockTimestamp() + 61);
        v.bond(1);
        (PoolKey memory key, bool is0) = v.bondKey(v.bonds(0), 3_000);
        uint256 got = trader.swap(key, !is0, coins / 1e6);
        assertApproxEqRel(got, coins / 1e6 * 10, 0.05e18);
        coin;
    }

    function test_fee_split_and_creator_payout() public {
        (, EverbondVault v) = _launch(_settings(), 0, 0);
        _sweepIn(v, 1 ether);
        assertEq(v.harvest(), 1 ether);
        assertEq(v.feeBudget(), 0.5 ether);
        assertEq(v.creatorOwed(), 0.5 ether);
        uint256 before = creator.balance;
        v.payCreator(); // anyone may call, only the creator is paid
        assertEq(creator.balance - before, 0.5 ether);
    }

    function test_fee_budget_cannot_be_withdrawn_but_top_up_can() public {
        (, EverbondVault v) = _launch(_settings(), 0, 0.02 ether);
        _sweepIn(v, 1 ether);
        v.harvest();
        vm.startPrank(creator);
        v.withdrawTopUp(0.02 ether);
        vm.expectRevert();
        v.withdrawTopUp(1);
        vm.stopPrank();
        assertEq(v.feeBudget(), 0.5 ether);
        vm.expectRevert(EverbondVault.NotCreator.selector);
        v.withdrawTopUp(0);
    }

    function test_real_trades_accrue_fees_for_the_vault() public {
        (, EverbondVault v) = _launch(_settings(), 0, 0);
        PoolKey memory k = _coinKey(v);
        bytes32 id = PoolId.unwrap(k.toId());
        trader.swap{value: 1 ether}(k, true, 1 ether);
        (bool ok, bytes memory r) = address(k.hooks).staticcall(abi.encodeWithSignature("pendingFees(bytes32,address)", id, address(0)));
        assertTrue(ok);
        assertApproxEqRel(abi.decode(r, (uint256)), 0.01 ether, 0.02e18, "1% hook fee is pending in ETH");
    }

    function test_schedules() public {
        EverbondVault.Settings memory s = _settings();
        s.mode = EverbondVault.Mode.Snowball; s.gap = 800; s.endGap = 100;
        (, EverbondVault v) = _launch(s, 0, 0.05 ether);
        assertEq(v.currentGap(), 800);
        for (uint256 i; i < 4; ++i) { vm.warp(vm.getBlockTimestamp() + 800); v.bond(5); }
        assertEq(v.bondCount(), 4);
        assertEq(v.currentGap(), 100);

        s.mode = EverbondVault.Mode.WindDown; s.gap = 10; s.endGap = 40;
        vm.prank(creator); v.setSettings(s);
        assertEq(v.currentGap(), 10);
        vm.warp(vm.getBlockTimestamp() + 10); v.bond(1);
        assertEq(v.currentGap(), 20);

        s.mode = EverbondVault.Mode.Volume; s.gap = 1; s.feeStep = 0.1 ether;
        vm.prank(creator); v.setSettings(s);
        vm.warp(vm.getBlockTimestamp() + 5);
        assertEq(v.due(), 0);
        _sweepIn(v, 0.35 ether);
        assertEq(v.bond(10), 3);

        s.mode = EverbondVault.Mode.Highs; s.tickStep = 953; s.quiet = 1 hours;
        vm.prank(creator); v.setSettings(s);
        vm.warp(vm.getBlockTimestamp() + 5);
        assertEq(v.due(), 0);
        trader.swap{value: 0.5 ether}(_coinKey(v), true, 0.5 ether);
        assertEq(v.due(), 1);
        v.bond(1);
        vm.warp(vm.getBlockTimestamp() + 5);
        assertEq(v.due(), 0, "same high does not count twice");
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        assertEq(v.due(), 1, "quiet fallback");
    }

    function test_limits() public {
        EverbondVault.Settings memory s = _settings();
        s.dailyCap = 2; s.reserve = 0.018 ether;
        (, EverbondVault v) = _launch(s, 0, 0.02 ether);
        vm.warp((vm.getBlockTimestamp() / 1 days + 1) * 1 days + 1 hours);
        assertEq(v.bond(10), 2);
        vm.expectRevert(EverbondVault.NothingDue.selector);
        v.bond(10);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertLe(v.due(), 1);
        s.paused = true;
        vm.prank(creator); v.setSettings(s);
        assertEq(v.due(), 0);
    }

    function test_outsiders_cannot_touch_a_vault() public {
        (address coin, EverbondVault v) = _launch(_settings(), 0, 0.01 ether);
        (string[] memory a, string[] memory b) = _words();
        EverbondVault.Settings memory s = _settings();
        vm.startPrank(keeper);
        vm.expectRevert(EverbondVault.NotCreator.selector); v.setSettings(s);
        vm.expectRevert(EverbondVault.NotCreator.selector); v.setWords(a, b);
        vm.expectRevert(EverbondVault.NotCreator.selector); v.setCreator(keeper);
        vm.expectRevert(EverbondVault.NotFactory.selector); v.initialize(keeper, 5_000, s, a, b);
        vm.expectRevert(EverbondVault.NotFactory.selector); v.bindCoin(coin, 0, 200, address(0));
        vm.expectRevert(EverbondVault.NotPoolManager.selector); v.unlockCallback("");
        address[] memory fake = new address[](1); fake[0] = coin;
        vm.expectRevert(EverbondVault.UnknownBond.selector); v.collect(fake);
        vm.stopPrank();
        a[0] = 'x","y';
        vm.prank(creator);
        vm.expectRevert(EverbondVault.BadWords.selector); v.setWords(a, b);
    }

    /// Audit: opening the next bond's pool first must not stop a vault.
    function test_opened_pools_are_skipped() public {
        (address coin, EverbondVault v) = _launch(_settings(), 0, 0.05 ether);
        vm.warp(vm.getBlockTimestamp() + 61);
        for (uint256 n = 1; n < 12; ++n) {
            (PoolKey memory k, bool is0) = v.bondKey(vm.computeCreateAddress(address(v), n), 3_000);
            PM.initialize(k, TickMath.getSqrtPriceAtTick(is0 ? int24(100_000) : int24(-100_000)));
        }
        uint256 snap = vm.snapshotState();
        v.bond{gas: 5_000_000}(1);
        address predicted = v.bonds(0);
        vm.revertToState(snap);
        // The strongest attacker: knows the caller, the block and the exact gas, and opens that pool.
        (PoolKey memory key, bool first) = v.bondKey(predicted, 3_000);
        PM.initialize(key, TickMath.getSqrtPriceAtTick(first ? int24(100_000) : int24(-100_000)));
        assertEq(v.bond{gas: 5_000_000}(1), 1);
        assertTrue(v.bonds(0) != predicted, "moved to a free address");
        coin;
    }

    /// Audit: trading around one call must lose money at every size, with the worst settings a creator can pick.
    /// Holding through many calls can still gain, as with any buyback. The risks page says so.
    function test_sandwich_of_one_call_never_pays() public {
        EverbondVault.Settings memory s = _settings();
        s.gap = 1; s.spend = 0.05 ether;
        (address coin, EverbondVault v) = _launch(s, 0, 0);
        _sweepIn(v, 2 ether);
        vm.deal(address(trader), 100 ether);
        vm.warp(vm.getBlockTimestamp() + 1200);
        PoolKey memory k = _coinKey(v);
        uint256[6] memory sizes = [uint256(0.01 ether), 0.05 ether, 0.3 ether, 1 ether, 3 ether, 10 ether];
        for (uint256 i; i < sizes.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 got = trader.swap(k, true, sizes[i]);
            v.harvest(); // bond() would claim it first anyway, so count it before
            uint256 room = v.buyRoom();
            uint256 pool = v.budget();
            assertGt(room, 0.01 ether, "the vault really buys");
            v.bond(10);
            assertGe(pool - v.budget(), room / 10 * 10, "and used its whole limit");
            uint256 back = trader.swap(k, false, got);
            console2.log("in, out", sizes[i], back);
            // A creator with the smallest locked share gets 70% x 90% of the hook fee back.
            uint256 rebate = (sizes[i] + back) / 100 * 63 / 100;
            assertLt(back + rebate, sizes[i], "sandwich must lose, even for the creator");
            vm.revertToState(snap);
        }
        coin;
    }

    /// A launch with no first buy leaves the pool with no active liquidity. The limit must still be right.
    function test_buy_limit_without_dev_buy() public {
        (, EverbondVault v) = _launch(_settings(), 0, 0.05 ether);
        vm.warp(vm.getBlockTimestamp() + 600);
        assertGt(v.buyRoom(), 0.01 ether);
        assertLt(v.buyRoom(), 0.015 ether);
        v.bond(1);
        assertEq(v.buyRoom(), 0, "used up for now");
    }

    function test_small_call_keeps_owed_bonds() public {
        (, EverbondVault v) = _launch(_settings(), 0, 0.05 ether);
        vm.warp(vm.getBlockTimestamp() + 60 * 5);
        assertEq(v.due(), 5);
        v.bond(1);
        assertEq(v.due(), 0, "one call per minute");
        vm.warp(vm.getBlockTimestamp() + 60);
        assertEq(v.due(), 5, "four still owed, plus the new minute");
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertEq(v.due(), 10, "backlog stays at ten");
    }

    function test_highs_recovers_from_a_spike() public {
        EverbondVault.Settings memory s = _settings();
        s.mode = EverbondVault.Mode.Highs; s.quiet = 1 days; s.gap = 1;
        (, EverbondVault v) = _launch(s, 0, 0.05 ether);
        PoolKey memory k = _coinKey(v);
        uint256 got = trader.swap{value: 5 ether}(k, true, 5 ether);
        v.bond(1);
        trader.swap(k, false, got);
        vm.warp(vm.getBlockTimestamp() + 60);
        trader.swap{value: 1 ether}(k, true, 1 ether);
        assertEq(v.due(), 0);
        vm.prank(creator); v.setSettings(s);
        trader.swap{value: 1 ether}(k, true, 1 ether);
        assertEq(v.due(), 1, "saving settings restarts the high mark");
        s.quiet = 0;
        vm.prank(creator);
        vm.expectRevert(EverbondVault.BadSettings.selector); v.setSettings(s);
    }

    /// Audit: calling must not be a way to turn locked budget into profit, even with settings picked for it.
    function test_calling_is_not_a_way_to_drain_the_budget() public {
        EverbondVault.Settings memory s = _settings();
        s.mode = EverbondVault.Mode.Volume; s.feeStep = 1; s.gap = 1; s.spend = 0.0001 ether;
        (, EverbondVault v) = _launch(s, 0, 0);
        _sweepIn(v, 1 ether); v.harvest();
        trader.swap{value: 1 ether}(_coinKey(v), true, 1 ether);
        vm.warp(vm.getBlockTimestamp() + 600); v.bond(1);
        uint256 b0 = v.feeBudget(); uint256 k0 = keeper.balance; uint256 used;
        for (uint256 i; i < 3; ++i) {
            vm.warp(vm.getBlockTimestamp() + 1); vm.roll(vm.getBlockNumber() + 8);
            vm.prank(keeper); uint256 g = gasleft(); v.bond(10); used += g - gasleft() + 21_000;
        }
        uint256 spent = b0 - v.feeBudget(); uint256 paid = keeper.balance - k0;
        console2.log("spent, paid, gas cost", spent, paid, used * block.basefee);
        assertLe(paid * 2, spent, "the caller never gets more than the coin buys");
        assertLt(paid, used * block.basefee, "calling every second costs more than it returns");
    }

    /// Audit: before the first buy anyone can move the empty pool's price for free.
    function test_price_push_on_an_unbought_coin_changes_nothing() public {
        (address coin, EverbondVault v) = _launch(_settings(), 0, 0.05 ether);
        vm.warp(vm.getBlockTimestamp() + 600);
        uint256 room = v.buyRoom();
        Trader other = new Trader(PM);
        assertEq(ERC20(coin).balanceOf(address(other)), 0);
        other.swap(_coinKey(v), false, 1);
        assertEq(v.buyRoom(), room);
        v.bond(1);
        assertGt(BondToken(v.bonds(0)).balanceOf(address(0xdEaD)), 0, "the vault still buys");
    }

    /// Audit: a refusal by the Pons escrow must not stop bonds that the vault can already pay for.
    function test_escrow_refusal_does_not_stop_bonds() public {
        (, EverbondVault v) = _launch(_settings(), 0, 0);
        _sweepIn(v, 1 ether); v.harvest();
        _sweepIn(v, 1 ether);
        vm.warp(vm.getBlockTimestamp() + 60);
        vm.mockCallRevert(address(ESCROW), abi.encodeWithSelector(ESCROW.claim.selector), "no");
        assertEq(v.bond(1), 1);
        v.payCreator();
        assertEq(v.creatorOwed(), 0);
        vm.clearMockedCalls();
        assertEq(v.harvest(), 1 ether, "nothing was lost");
    }

    function test_very_long_wait_can_still_bond() public {
        EverbondVault.Settings memory s = _settings();
        s.gap = 200_000_000;
        (, EverbondVault v) = _launch(s, 0, 0.05 ether);
        vm.warp(vm.getBlockTimestamp() + 200_000_001);
        assertEq(v.bond(1), 1);
    }

    function test_new_schedule_starts_from_nothing() public {
        EverbondVault.Settings memory s = _settings();
        (, EverbondVault v) = _launch(s, 0, 0.05 ether);
        _sweepIn(v, 1 ether); // earned under Steady, not claimed yet
        s.mode = EverbondVault.Mode.Volume;
        vm.prank(creator); v.setSettings(s);
        assertEq(v.totalFees(), 1 ether);
        vm.warp(vm.getBlockTimestamp() + 61);
        vm.expectRevert(EverbondVault.NothingDue.selector); v.bond(10);
        s.mode = EverbondVault.Mode.Steady;
        vm.prank(creator); v.setSettings(s);
        assertEq(v.due(), 0, "no bonds owed for time under the old schedule");
        s.mode = EverbondVault.Mode.Highs; s.quiet = 31 days;
        vm.prank(creator);
        vm.expectRevert(EverbondVault.BadSettings.selector); v.setSettings(s);
    }

    function test_mode_switch_and_unknown_style() public {
        EverbondVault.Settings memory s = _settings();
        (, EverbondVault v) = _launch(s, 0, 0);
        _sweepIn(v, 1 ether); v.harvest();
        s.mode = EverbondVault.Mode.Volume;
        vm.prank(creator); v.setSettings(s);
        assertEq(v.feesSinceBond(), 0, "old fees do not trigger the new schedule");
        s.styleId = 6;
        vm.prank(creator);
        vm.expectRevert(EverbondVault.BadSettings.selector); v.setSettings(s);
    }

    function test_metadata_and_board() public {
        (address coin, EverbondVault v) = _launch(_settings(), 0, 0.01 ether);
        vm.warp(vm.getBlockTimestamp() + 61);
        v.bond(1);
        string memory uri = BondToken(v.bonds(0)).contractURI();
        assertGt(bytes(uri).length, 500);
        vm.startPrank(keeper);
        board.call(coin, 1);
        vm.expectRevert(EverbondBoard.AlreadyCalled.selector); board.call(coin, 1);
        board.follow(creator, true);
        board.setProfile("Keeper", "https://example.com", 2);
        vm.stopPrank();
        assertEq(board.latest(0, 10).length, 1);
        assertTrue(board.follows(keeper, creator));
    }
}
