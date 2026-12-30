// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IPonsFactory {
    struct Socials { string twitter; string telegram; string discord; string website; string farcaster; }
    struct TokenParams {
        string name; string symbol; string logo; string description; Socials socials;
        address creatorFeeRecipient; uint16 creatorTaxBps; bool buybackEnabled;
        bytes32 expectedEconomics; bytes32 salt;
    }
    struct LaunchedToken {
        address token; address curve; address deployer; address creatorFeeRecipient; address pairToken;
        uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; uint16 creatorTaxBps; bool buybackEnabled;
        uint8 phase; uint256 sweptQuote; uint256 sweptTokens; uint256 sweptAt; bool exists;
    }

    function launchTokenInstant(TokenParams calldata params, uint256 launchConfigId, address pairToken, uint256 devBuyQuote, uint256 minDevBuyOut)
        external payable returns (address token, uint256 positionId);
    function launchFee() external view returns (uint256);
    function getLaunchedToken(address token) external view returns (LaunchedToken memory);
    function hookOf(address token) external view returns (address);
}

interface IPonsEscrow {
    function balanceOf(address recipient) external view returns (uint256);
    function claim() external;
}
