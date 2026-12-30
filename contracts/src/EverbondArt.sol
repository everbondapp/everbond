// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Draws a bond's picture: loops that share one centre. Integer math only, so the web app
/// redraws exactly the same picture from the same seed.
library EverbondArt {
    bytes internal constant B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    /// @param palette four RGB colours packed high to low: ground, then three inks
    function svg(bytes32 seed, uint96 palette, uint8 form) internal pure returns (string memory out) {
        uint256 n = 3 + uint8(seed[0]) % 5;
        uint256 turn = uint256(uint8(seed[1])) * 360 / 256;
        uint256 w = 10 + uint8(seed[2]) % 18;
        uint256 a = 60 + uint8(seed[3]) % 60;
        uint256 b = 110 + uint8(seed[4]) % 60;
        out = string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#',
            hexColor(palette, 0), '"/><g fill="none" stroke-width="', str(w), '">'
        );
        for (uint256 i; i < n; ++i) {
            string memory tail = string.concat(
                ' stroke="#', hexColor(palette, 1 + i % 3), '" transform="rotate(', str((turn + i * 360 / n) % 360), ' 200 200)"/>'
            );
            out = string.concat(out, shape(form, a, b, i), tail);
        }
        out = string.concat(out, '</g><circle cx="200" cy="200" r="', str(8 + uint8(seed[5]) % 16), '" fill="#', hexColor(palette, 1), '"/></svg>');
    }

    function shape(uint8 form, uint256 a, uint256 b, uint256 i) internal pure returns (string memory) {
        if (form == 0) { // links
            return string.concat('<rect x="', str(200 - a / 2), '" y="', str(210 - b), '" width="', str(a), '" height="', str(b), '" rx="', str(a / 2), '"');
        }
        if (form == 1) { // rings
            return string.concat('<circle cx="200" cy="', str(200 - a * 2 / 3), '" r="', str(b / 2 + 10), '"');
        }
        if (form == 2) { // petals
            return string.concat('<ellipse cx="200" cy="', str(200 - b / 2), '" rx="', str(a / 3), '" ry="', str(b / 2), '"');
        }
        // orbits
        uint256 r = 30 + i * 20;
        return string.concat('<circle cx="200" cy="200" r="', str(r), '" stroke-dasharray="', str(r * 4), " ", str(r * 2), '"');
    }

    function hexColor(uint96 palette, uint256 slot) internal pure returns (string memory) {
        uint24 rgb = uint24(palette >> (72 - 24 * slot));
        bytes memory o = new bytes(6);
        for (uint256 i; i < 6; ++i) o[i] = bytes("0123456789abcdef")[(rgb >> (20 - 4 * i)) & 15];
        return string(o);
    }

    function str(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) ++len;
        bytes memory o = new bytes(len);
        for (; v != 0; v /= 10) o[--len] = bytes1(uint8(48 + v % 10));
        return string(o);
    }

    function base64(bytes memory d) internal pure returns (string memory) {
        uint256 len = d.length;
        bytes memory o = new bytes(4 * ((len + 2) / 3));
        bytes memory t = B64;
        uint256 j;
        for (uint256 i; i < len; i += 3) {
            uint256 x = uint256(uint8(d[i])) << 16;
            if (i + 1 < len) x |= uint256(uint8(d[i + 1])) << 8;
            if (i + 2 < len) x |= uint8(d[i + 2]);
            o[j++] = t[x >> 18];
            o[j++] = t[(x >> 12) & 63];
            o[j++] = i + 1 < len ? t[(x >> 6) & 63] : bytes1("=");
            o[j++] = i + 2 < len ? t[x & 63] : bytes1("=");
        }
        return string(o);
    }
}
