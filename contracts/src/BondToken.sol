// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";

interface IArtSource {
    function tokenURI(address token) external view returns (string memory);
}

interface IVaultFactory {
    function factory() external view returns (address);
}

/// @notice A bond: fixed supply, no owner, no mint, no fees on transfer. Priced in its main coin.
contract BondToken is ERC20 {
    address public immutable coin;
    address public immutable vault;
    bytes32 public immutable seed;
    uint32 public immutable styleId;
    uint256 public immutable createdAt = block.timestamp;

    constructor(string memory name_, string memory symbol_, address coin_, bytes32 seed_, uint32 styleId_, uint256 supply)
        ERC20(name_, symbol_, 18)
    {
        coin = coin_;
        vault = msg.sender;
        seed = seed_;
        styleId = styleId_;
        _mint(msg.sender, supply);
    }

    /// @notice ERC-7572 metadata, drawn on-chain from the seed and the style.
    function contractURI() external view returns (string memory) {
        return IArtSource(IVaultFactory(vault).factory()).tokenURI(address(this));
    }
}
