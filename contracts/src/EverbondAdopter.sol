// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {EverbondVault} from "./EverbondVault.sol";
import {EverbondStyles} from "./EverbondStyles.sol";
import {IPonsFactory, IPonsEscrow} from "./interfaces/IPons.sol";

/// @notice The same vault, for a coin that was already trading before it had one.
contract AdoptedVault is EverbondVault {
    constructor(IPoolManager poolManager_, IPonsEscrow escrow_) EverbondVault(poolManager_, escrow_) {}

    /// @dev bindCoin reads the pool as it is today. The buy limit needs the pool as it was at launch.
    function setOpening(uint128 liquidity, uint160 sqrtPrice) external {
        if (msg.sender != factory) revert NotFactory();
        (launchLiquidity, launchSqrtPrice) = (liquidity, sqrtPrice);
    }
}

/// @notice Makes a vault for a coin that was launched on Pons without Everbond. Only the wallet that receives
/// the coin's creator fees can ask for one, and the vault earns nothing until that wallet makes it the fee
/// recipient on Pons. After that the wallet cannot take the role back. No owner, no upgrade path, no fee.
contract EverbondAdopter {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    error NotFeeRecipient();
    error NotAnEthCoin();
    error UnknownOpening();
    error CloneFailed();

    event Adopted(address indexed coin, address indexed vault, address indexed creator, uint16 shareBps);

    /// @dev Pons opens every coin of its one launch setup here, with the whole supply locked below it.
    int24 internal constant OPEN_TICK = 191_400;
    uint256 internal constant SUPPLY = 1_000_000_000 ether;

    IPonsFactory public immutable pons;
    IPoolManager public immutable poolManager;
    EverbondStyles public immutable styles;
    AdoptedVault public immutable vaultImplementation;

    address[] public coins;
    mapping(address coin => address vault) public vaultOf;

    constructor(IPonsFactory pons_, IPonsEscrow escrow_, IPoolManager poolManager_, EverbondStyles styles_) {
        pons = pons_;
        poolManager = poolManager_;
        styles = styles_;
        vaultImplementation = new AdoptedVault(poolManager_, escrow_);
    }

    /// @notice Make a vault for `coin`. Until it is the fee recipient, asking again replaces it.
    function adopt(
        address coin, uint16 shareBps, EverbondVault.Settings calldata settings, string[] calldata first, string[] calldata second
    ) external returns (address payable vault) {
        IPonsFactory.LaunchedToken memory t = pons.getLaunchedToken(coin);
        if (!t.exists || t.creatorFeeRecipient != msg.sender) revert NotFeeRecipient();
        if (t.pairToken != address(0)) revert NotAnEthCoin();
        address hook = pons.hookOf(coin);
        (uint128 liquidity, uint160 sqrtPrice) = _opening(coin, t.poolFee, t.tickSpacing, hook);

        vault = _clone();
        AdoptedVault(vault).initialize(msg.sender, shareBps, settings, first, second);
        AdoptedVault(vault).bindCoin(coin, t.poolFee, t.tickSpacing, hook);
        AdoptedVault(vault).setOpening(liquidity, sqrtPrice);

        if (vaultOf[coin] == address(0)) coins.push(coin);
        vaultOf[coin] = vault;
        emit Adopted(coin, vault, msg.sender, shareBps);
    }

    /// @notice Whether the coin's creator fees go to its vault now.
    function connected(address coin) external view returns (bool) {
        address vault = vaultOf[coin];
        return vault != address(0) && pons.getLaunchedToken(coin).creatorFeeRecipient == vault;
    }

    function coinCount() external view returns (uint256) {
        return coins.length;
    }

    function tokenURI(address token) external view returns (string memory) {
        return styles.uri(token);
    }

    /// @dev The launch position follows from the supply and the opening price, so liquidity that others add
    /// cannot raise the buy limit. The pool only has to show that a position of at least that size is there.
    function _opening(address coin, uint24 fee, int24 spacing, address hook) private view returns (uint128 liquidity, uint160 sqrtPrice) {
        PoolId id = PoolKey(Currency.wrap(address(0)), Currency.wrap(coin), fee, spacing, IHooks(hook)).toId();
        int24 lowest = TickMath.minUsableTick(spacing);
        sqrtPrice = TickMath.getSqrtPriceAtTick(OPEN_TICK);
        liquidity = uint128(FullMath.mulDiv(SUPPLY, 1 << 96, sqrtPrice - TickMath.getSqrtPriceAtTick(lowest)));
        (uint128 atLowest,) = poolManager.getTickLiquidity(id, lowest);
        (uint128 atOpening,) = poolManager.getTickLiquidity(id, OPEN_TICK);
        if (atLowest < liquidity || atOpening < liquidity) revert UnknownOpening();
    }

    function _clone() private returns (address payable vault) {
        address impl = address(vaultImplementation);
        assembly ("memory-safe") {
            mstore(0x00, or(shr(0xe8, shl(0x60, impl)), 0x3d602d80600a3d3981f3363d3d373d3d3d363d73000000))
            mstore(0x20, or(shl(0x78, impl), 0x5af43d82803e903d91602b57fd5bf3))
            vault := create(0, 0x09, 0x37)
        }
        if (vault == address(0)) revert CloneFailed();
    }
}
