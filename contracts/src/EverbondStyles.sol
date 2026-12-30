// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {EverbondArt} from "./EverbondArt.sol";
import {BondToken} from "./BondToken.sol";

/// @notice Shared looks. Anyone can publish one; bonds that already use it keep it.
contract EverbondStyles {
    struct Style { address author; uint96 palette; uint8 form; bool hidden; string name; }

    error BadStyle();
    error NotAuthor();

    event StylePublished(uint256 indexed id, address indexed author, string name, uint96 palette, uint8 form);
    event StyleHidden(uint256 indexed id, bool hidden);

    Style[] private _styles;

    constructor() {
        _publish("Ember link", 0x140d0a_ff7a3d_ffc27a_8f3b22, 0);
        _publish("Tidewire", 0x06151a_3fd6c4_e8fff7_1c6e7a, 1);
        _publish("Meadow", 0xf3efe0_2f6b3c_e0a526_8dbb5a, 2);
        _publish("Night ferry", 0x0e1022_f2d16b_7f8cff_e9ecff, 3);
        _publish("Clay press", 0xe9d8c4_a23b2a_31231c_d98a5b, 0);
        _publish("Signal", 0x0b0b0b_d9ff3f_ffffff_6f7f1f, 1);
    }

    function publish(string calldata name, uint96 palette, uint8 form) external returns (uint256) {
        bytes calldata n = bytes(name);
        if (n.length == 0 || n.length > 32 || form > 3) revert BadStyle();
        for (uint256 i; i < n.length; ++i) {
            if (uint8(n[i]) < 0x20 || n[i] == '"' || n[i] == "\\") revert BadStyle();
        }
        return _publish(name, palette, form);
    }

    function setHidden(uint256 id, bool hidden) external {
        if (_styles[id].author != msg.sender) revert NotAuthor();
        _styles[id].hidden = hidden;
        emit StyleHidden(id, hidden);
    }

    function count() external view returns (uint256) {
        return _styles.length;
    }

    function page(uint256 from, uint256 max) external view returns (Style[] memory out) {
        uint256 end = from + max > _styles.length ? _styles.length : from + max;
        if (from >= end) return out;
        out = new Style[](end - from);
        for (uint256 i = from; i < end; ++i) out[i - from] = _styles[i];
    }

    function image(bytes32 seed, uint256 id) public view returns (string memory) {
        Style storage s = _styles[id < _styles.length ? id : 0];
        return string.concat("data:image/svg+xml;base64,", EverbondArt.base64(bytes(EverbondArt.svg(seed, s.palette, s.form))));
    }

    function uri(address token) external view returns (string memory) {
        BondToken t = BondToken(token);
        bytes memory json = abi.encodePacked('{"name":"', t.name(), '","symbol":"', t.symbol(), '","image":"', image(t.seed(), t.styleId()), '"}');
        return string.concat("data:application/json;base64,", EverbondArt.base64(json));
    }

    function _publish(string memory name, uint96 palette, uint8 form) private returns (uint256 id) {
        id = _styles.length;
        _styles.push(Style(msg.sender, palette, form, false, name));
        emit StylePublished(id, msg.sender, name, palette, form);
    }
}
