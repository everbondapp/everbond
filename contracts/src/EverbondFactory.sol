// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {EverbondVault} from "./EverbondVault.sol";
import {EverbondStyles} from "./EverbondStyles.sol";
import {IPonsFactory, IPonsEscrow} from "./interfaces/IPons.sol";

/// @notice Launches a main coin on Pons v3 with a fresh vault as its creator fee recipient.
/// No owner, no upgrade path and no fee of its own.
contract EverbondFactory {
    struct Launch {
        string name; string symbol; string logo; string description; IPonsFactory.Socials socials;
        uint16 creatorTaxBps; uint256 devBuy; uint256 minDevBuyOut; uint256 budget;
        uint16 shareBps; EverbondVault.Settings settings; string[] first; string[] second;
        bytes32 expectedEconomics; bytes32 salt;
    }

    error WrongValue(uint256 expected);
    error CloneFailed();
    error TransferFailed();

    event Launched(address indexed coin, address indexed vault, address indexed creator, uint16 shareBps, uint256 devBuy, uint256 budget);

    IPonsFactory public immutable pons;
    EverbondVault public immutable vaultImplementation;
    EverbondStyles public immutable styles;

    address[] public coins;
    mapping(address coin => address vault) public vaultOf;

    constructor(IPonsFactory pons_, IPonsEscrow escrow_, IPoolManager poolManager_, EverbondStyles styles_) {
        pons = pons_;
        styles = styles_;
        vaultImplementation = new EverbondVault(poolManager_, escrow_);
    }

    function launch(Launch calldata p) external payable returns (address coin, address payable vault) {
        uint256 forPons = pons.launchFee() + p.devBuy;
        if (msg.value != forPons + p.budget) revert WrongValue(forPons + p.budget);

        bytes32 salt = keccak256(abi.encode(msg.sender, p.salt)); // yours alone, so a copied launch cannot take your address
        vault = _clone(salt);
        EverbondVault(vault).initialize(msg.sender, p.shareBps, p.settings, p.first, p.second);

        (coin,) = pons.launchTokenInstant{value: forPons}(
            IPonsFactory.TokenParams({
                name: p.name, symbol: p.symbol, logo: p.logo, description: p.description, socials: p.socials,
                creatorFeeRecipient: vault, creatorTaxBps: p.creatorTaxBps, buybackEnabled: false,
                expectedEconomics: p.expectedEconomics, salt: salt
            }),
            0, address(0), p.devBuy, p.minDevBuyOut
        );
        IPonsFactory.LaunchedToken memory t = pons.getLaunchedToken(coin);
        EverbondVault(vault).bindCoin(coin, t.poolFee, t.tickSpacing, pons.hookOf(coin));

        coins.push(coin);
        vaultOf[coin] = vault;

        uint256 bought = ERC20(coin).balanceOf(address(this));
        if (bought != 0) ERC20(coin).transfer(msg.sender, bought);
        if (p.budget != 0) {
            (bool ok,) = vault.call{value: p.budget}("");
            if (!ok) revert TransferFailed();
        }
        emit Launched(coin, vault, msg.sender, p.shareBps, p.devBuy, p.budget);
    }

    function coinCount() external view returns (uint256) {
        return coins.length;
    }

    function tokenURI(address token) external view returns (string memory) {
        return styles.uri(token);
    }

    function _clone(bytes32 salt) private returns (address payable vault) {
        address impl = address(vaultImplementation);
        assembly ("memory-safe") {
            mstore(0x00, or(shr(0xe8, shl(0x60, impl)), 0x3d602d80600a3d3981f3363d3d373d3d3d363d73000000))
            mstore(0x20, or(shl(0x78, impl), 0x5af43d82803e903d91602b57fd5bf3))
            vault := create2(0, 0x09, 0x37, salt)
        }
        if (vault == address(0)) revert CloneFailed();
    }
}
