// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {EverbondAdopter, AdoptedVault} from "../src/EverbondAdopter.sol";
import {EverbondFactory} from "../src/EverbondFactory.sol";
import {EverbondVault} from "../src/EverbondVault.sol";
import {EverbondStyles} from "../src/EverbondStyles.sol";
import {BondToken} from "../src/BondToken.sol";
import {IPonsFactory, IPonsEscrow} from "../src/interfaces/IPons.sol";
import {Trader, IEscrowCredit} from "./Everbond.t.sol";

interface IPonsHook {
    function feeSweepOperator() external view returns (address);
    function sweepPoolFees(bytes32 id, uint256 minOut) external;
}
interface IPonsRecipient { function transferCreatorFeeRecipient(address token, address next) external; }

/// Runs on a fork, against the real $EVERBOND coin and the wallet that launched it.
contract AdopterForkTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IPonsFactory constant PONS = IPonsFactory(0x134216dE473810945cD63d6c874e7a5c42E64ced);
    IPonsEscrow constant ESCROW = IPonsEscrow(0xBb7CfC31ce0f041D8C63C6A21d8C1076e29EE95C);
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    EverbondFactory constant LIVE = EverbondFactory(0x25c810F671EA179cc11DC72436fBBAB9d744bDEA);
    address constant COIN = 0x7878b41F1A3dA03eF6FDb0925d871A3a75A87AC7;
    address constant OWNER = 0x01C4Efe388c3CC7c2c21A1a74bf94bfFbC8f9513;

    EverbondAdopter a;
    Trader trader;
    address stranger = makeAddr("stranger");

    receive() external payable {}

    function setUp() public {
        string memory rpc = vm.envOr("RPC", string("https://robinhood.drpc.org"));
        uint256 at = vm.envOr("BLOCK", uint256(0));
        if (at == 0) vm.createSelectFork(rpc); else vm.createSelectFork(rpc, at);
        a = new EverbondAdopter(PONS, ESCROW, PM, LIVE.styles());
        trader = new Trader(PM);
        vm.deal(address(trader), 100 ether);
        vm.fee(0.02 gwei);
    }

    function _settings() internal pure returns (EverbondVault.Settings memory s) {
        s.gap = 60; s.spend = 0.001 ether; s.poolFee = 3_000;
    }

    function _words() internal pure returns (string[] memory x, string[] memory y) {
        x = new string[](2); y = new string[](2);
        (x[0], x[1]) = ("Iron", "Velvet");
        (y[0], y[1]) = ("Otter", "Harbor");
    }

    function _adopt(uint16 share, EverbondVault.Settings memory s) internal returns (EverbondVault v) {
        (string[] memory x, string[] memory y) = _words();
        vm.prank(OWNER);
        v = EverbondVault(a.adopt(COIN, share, s, x, y));
    }

    function _connect(uint16 share, EverbondVault.Settings memory s) internal returns (EverbondVault v) {
        v = _adopt(share, s);
        vm.prank(OWNER);
        IPonsRecipient(address(PONS)).transferCreatorFeeRecipient(COIN, address(v));
    }

    function _key(EverbondVault v) internal view returns (PoolKey memory k) {
        (k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks) = v.coinKey();
    }

    function _sweepIn(EverbondVault v, uint256 amount) internal {
        address hook = PONS.hookOf(COIN);
        vm.deal(hook, hook.balance + amount);
        vm.prank(hook);
        IEscrowCredit(address(ESCROW)).credit{value: amount}(address(v));
    }

    function test_connect_then_fees_make_bonds_and_buy_the_coin() public {
        EverbondVault v = _adopt(5_000, _settings());
        assertFalse(a.connected(COIN), "a vault alone changes nothing");
        assertEq(PONS.getLaunchedToken(COIN).creatorFeeRecipient, OWNER);
        vm.prank(OWNER);
        IPonsRecipient(address(PONS)).transferCreatorFeeRecipient(COIN, address(v));
        assertEq(PONS.getLaunchedToken(COIN).creatorFeeRecipient, address(v), "takes effect at once");
        assertTrue(a.connected(COIN));
        assertEq(a.coinCount(), 1);
        assertEq(v.creator(), OWNER);

        _sweepIn(v, 0.02 ether);
        vm.warp(vm.getBlockTimestamp() + 600);
        (uint160 before,,,) = PM.getSlot0(_key(v).toId());
        assertEq(v.bond(10), 10);
        (uint160 afterBuy,,,) = PM.getSlot0(_key(v).toId());
        assertLt(afterBuy, before, "the vault bought the coin");
        assertEq(v.totalFees(), 0.02 ether);
        assertEq(v.creatorOwed(), 0.01 ether);
        assertEq(address(v).balance, v.budget() + v.creatorOwed(), "books match balance");
        BondToken b = BondToken(v.bonds(0));
        assertEq(b.coin(), COIN);
        assertGt(b.balanceOf(0x000000000000000000000000000000000000dEaD), 0, "and burned the bonds it got");
        assertGt(bytes(b.contractURI()).length, 500, "picture");
        uint256 had = OWNER.balance;
        v.payCreator();
        assertEq(OWNER.balance - had, 0.01 ether);
    }

    /// Nothing faked: a real trade, then the sweep the way Pons itself sends it.
    function test_a_real_trade_and_a_real_sweep_reach_the_vault() public {
        EverbondVault v = _connect(5_000, _settings());
        PoolKey memory k = _key(v);
        uint256 before = ESCROW.balanceOf(OWNER);
        trader.swap(k, true, 1 ether);
        IPonsHook hook = IPonsHook(address(k.hooks));
        vm.prank(hook.feeSweepOperator());
        hook.sweepPoolFees(PoolId.unwrap(k.toId()), 0);
        uint256 got = ESCROW.balanceOf(address(v));
        console2.log("from 1 ETH of buying, vault got", got);
        console2.log("old recipient got", ESCROW.balanceOf(OWNER) - before);
        assertGt(got, 0.03 ether, "3% tax and its part of the 1% fee");
        v.harvest();
        assertEq(v.totalFees(), got);
    }

    /// The numbers for the buy limit must be the ones a coin gets when it launches through the live factory.
    function test_opening_matches_a_fresh_launch() public {
        EverbondVault v = _adopt(5_000, _settings());
        EverbondFactory.Launch memory p;
        (p.name, p.symbol) = ("Test Coin", "TEST");
        (p.shareBps, p.settings) = (5_000, _settings());
        (p.first, p.second) = _words();
        vm.deal(address(this), 1 ether);
        (, address payable fresh) = LIVE.launch{value: PONS.launchFee()}(p);
        assertEq(v.launchSqrtPrice(), EverbondVault(fresh).launchSqrtPrice());
        assertLe(v.launchLiquidity(), EverbondVault(fresh).launchLiquidity());
        assertApproxEqRel(v.launchLiquidity(), EverbondVault(fresh).launchLiquidity(), 1e9);
    }

    function test_only_the_fee_recipient_can_adopt_and_nobody_can_rebind() public {
        (string[] memory x, string[] memory y) = _words();
        vm.prank(stranger);
        vm.expectRevert(EverbondAdopter.NotFeeRecipient.selector);
        a.adopt(COIN, 5_000, _settings(), x, y);
        vm.expectRevert(EverbondAdopter.NotFeeRecipient.selector);
        a.adopt(stranger, 5_000, _settings(), x, y);

        EverbondVault v = _connect(5_000, _settings());
        address[3] memory who = [OWNER, stranger, address(LIVE)];
        for (uint256 i; i < who.length; ++i) {
            vm.startPrank(who[i]);
            vm.expectRevert(EverbondVault.NotFactory.selector);
            AdoptedVault(payable(address(v))).setOpening(1, 1);
            vm.expectRevert(EverbondVault.NotFactory.selector);
            v.bindCoin(COIN, 0, 200, address(0));
            vm.expectRevert(EverbondVault.NotFactory.selector);
            v.initialize(who[i], 5_000, _settings(), x, y);
            vm.stopPrank();
        }
        AdoptedVault code = a.vaultImplementation();
        vm.expectRevert(EverbondVault.NotFactory.selector);
        code.setOpening(1, 1);
    }

    function test_a_vault_can_be_replaced_only_before_it_is_connected() public {
        EverbondVault first = _adopt(1_000, _settings());
        EverbondVault second = _connect(9_000, _settings());
        assertTrue(address(first) != address(second));
        assertEq(a.vaultOf(COIN), address(second));
        assertEq(a.coinCount(), 1, "listed once");
        (string[] memory x, string[] memory y) = _words();
        vm.startPrank(OWNER);
        vm.expectRevert(EverbondAdopter.NotFeeRecipient.selector);
        a.adopt(COIN, 1_000, _settings(), x, y);
        vm.expectRevert();
        IPonsRecipient(address(PONS)).transferCreatorFeeRecipient(COIN, OWNER);
        vm.stopPrank();
    }

    function test_the_fee_budget_cannot_be_taken_out() public {
        EverbondVault v = _connect(5_000, _settings());
        _sweepIn(v, 1 ether);
        v.harvest();
        vm.prank(OWNER);
        vm.expectRevert();
        v.withdrawTopUp(1);
        assertEq(v.feeBudget(), 0.5 ether);
    }

    /// Same audit as for launched coins, at the real price of the real coin. This one also has a 3% creator tax.
    function test_sandwich_of_one_call_never_pays() public {
        EverbondVault.Settings memory s = _settings();
        s.gap = 1; s.spend = 0.05 ether;
        EverbondVault v = _connect(1_000, s);
        _sweepIn(v, 20 ether);
        vm.warp(vm.getBlockTimestamp() + 1200);
        PoolKey memory k = _key(v);
        uint256 tax = PONS.getLaunchedToken(COIN).creatorTaxBps;
        uint256[6] memory sizes = [uint256(0.01 ether), 0.05 ether, 0.3 ether, 1 ether, 3 ether, 10 ether];
        for (uint256 i; i < sizes.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 got = trader.swap(k, true, sizes[i]);
            v.harvest();
            uint256 room = v.buyRoom();
            uint256 pool = v.budget();
            assertGt(room, 0.01 ether, "the vault really buys");
            v.bond(10);
            assertGt(pool - v.budget(), 0);
            uint256 back = trader.swap(k, false, got);
            console2.log("in, out", sizes[i], back);
            uint256 rebate = (sizes[i] + back) * (70 + tax) / 10_000 * 90 / 100;
            assertLt(back + rebate, sizes[i], "sandwich must lose, even for the creator");
            vm.revertToState(snap);
        }
    }

    /// If the coin falls below today's price, the limit has to fall with it.
    function test_buy_limit_follows_the_price_down() public {
        EverbondVault v = _connect(5_000, _settings());
        vm.warp(vm.getBlockTimestamp() + 600);
        PoolKey memory k = _key(v);
        uint256 now_ = v.buyRoom();
        uint256 got = trader.swap(k, true, 5 ether);
        assertGt(v.buyRoom(), now_);
        trader.swap(k, false, got);
        assertLe(v.buyRoom(), now_ * 1001 / 1000);
        assertGt(v.buyRoom(), 0.01 ether);
    }
}
