// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {IPonsFactory} from "./interfaces/IPons.sol";

/// @notice Profiles, follows and calls. A call stores the pool's own price at that moment, once per
/// wallet and coin, and can never be edited.
contract EverbondBoard {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    struct Call { address who; address coin; int24 tick; uint8 reason; uint40 at; }
    struct Profile { string name; string link; uint32 styleId; }

    error AlreadyCalled();
    error NotEthPair();
    error TooLong();

    event Called(uint256 indexed id, address indexed who, address indexed coin, int24 tick, uint8 reason);
    event Followed(address indexed who, address indexed target, bool on);
    event ProfileChanged(address indexed who, string name, string link, uint32 styleId);

    IPonsFactory public immutable pons;
    IPoolManager public immutable poolManager;

    Call[] private _calls;
    mapping(address who => Profile) public profiles;
    mapping(address who => mapping(address coin => bool)) public called;
    mapping(address who => mapping(address target => bool)) public follows;

    constructor(IPonsFactory pons_, IPoolManager poolManager_) {
        pons = pons_;
        poolManager = poolManager_;
    }

    function call(address coin, uint8 reason) external returns (uint256 id) {
        if (called[msg.sender][coin]) revert AlreadyCalled();
        IPonsFactory.LaunchedToken memory t = pons.getLaunchedToken(coin);
        if (!t.exists || t.pairToken != address(0)) revert NotEthPair();
        PoolKey memory key =
            PoolKey(Currency.wrap(address(0)), Currency.wrap(coin), t.poolFee, t.tickSpacing, IHooks(pons.hookOf(coin)));
        (, int24 tick,,) = poolManager.getSlot0(key.toId());
        called[msg.sender][coin] = true;
        id = _calls.length;
        _calls.push(Call(msg.sender, coin, tick, reason, uint40(block.timestamp)));
        emit Called(id, msg.sender, coin, tick, reason);
    }

    function follow(address target, bool on) external {
        follows[msg.sender][target] = on;
        emit Followed(msg.sender, target, on);
    }

    function setProfile(string calldata name, string calldata link, uint32 styleId) external {
        if (bytes(name).length > 32 || bytes(link).length > 100) revert TooLong();
        profiles[msg.sender] = Profile(name, link, styleId);
        emit ProfileChanged(msg.sender, name, link, styleId);
    }

    function callCount() external view returns (uint256) {
        return _calls.length;
    }

    /// @notice Newest first.
    function latest(uint256 skip, uint256 max) external view returns (Call[] memory out) {
        uint256 len = _calls.length;
        if (skip >= len) return out;
        uint256 n = len - skip < max ? len - skip : max;
        out = new Call[](n);
        for (uint256 i; i < n; ++i) out[i] = _calls[len - 1 - skip - i];
    }
}
