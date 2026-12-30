// Turns the Foundry build into what the app needs: ABIs, init code and the CREATE2 addresses the
// contracts will have no matter who sends the deployment. Run after `forge build`.
import { readFileSync, writeFileSync } from "node:fs";
import { concatHex, encodeAbiParameters, getContractAddress, keccak256, toHex } from "viem";

const DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
const PONS = "0x134216dE473810945cD63d6c874e7a5c42E64ced";
const ESCROW = "0xBb7CfC31ce0f041D8C63C6A21d8C1076e29EE95C";
const POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
const salt = keccak256(toHex("everbond.v1"));

const load = (name) => JSON.parse(readFileSync(new URL(`../contracts/out/${name}.sol/${name}.json`, import.meta.url)));
const addresses = (n) => Array(n).fill({ type: "address" });
const plan = (name, args) => {
  const { bytecode } = load(name);
  const initCode = args.length ? concatHex([bytecode.object, encodeAbiParameters(addresses(args.length), args)]) : bytecode.object;
  const address = getContractAddress({ from: DEPLOYER, salt, bytecode: initCode, opcode: "CREATE2" });
  return { name, address, data: concatHex([salt, initCode]) };
};

const styles = plan("EverbondStyles", []);
const factory = plan("EverbondFactory", [PONS, ESCROW, POOL_MANAGER, styles.address]);
const board = plan("EverbondBoard", [PONS, POOL_MANAGER]);
const adopter = plan("EverbondAdopter", [PONS, ESCROW, POOL_MANAGER, styles.address]);

const out = new URL("../lib/", import.meta.url);
writeFileSync(new URL("addresses.ts", out), `// Written by scripts/export-contracts.mjs
export const CREATE2_DEPLOYER = "${DEPLOYER}" as const;
export const PONS_FACTORY = "${PONS}" as const;
export const PONS_ESCROW = "${ESCROW}" as const;
export const POOL_MANAGER = "${POOL_MANAGER}" as const;
export const STYLES = "${styles.address}" as const;
export const FACTORY = "${factory.address}" as const;
export const BOARD = "${board.address}" as const;
export const ADOPTER = "${adopter.address}" as const;
`);
const abi = (name) => JSON.stringify(load(name).abi);
writeFileSync(new URL("abi.ts", out), `// Written by scripts/export-contracts.mjs
export const factoryAbi = ${abi("EverbondFactory")} as const;
export const vaultAbi = ${abi("EverbondVault")} as const;
export const stylesAbi = ${abi("EverbondStyles")} as const;
export const boardAbi = ${abi("EverbondBoard")} as const;
export const adopterAbi = ${abi("EverbondAdopter")} as const;
export const bondAbi = ${abi("BondToken")} as const;
`);
writeFileSync(new URL("../public/deployment.json", import.meta.url), JSON.stringify([styles, factory, board, adopter]));
console.log(Object.fromEntries([styles, factory, board, adopter].map((c) => [c.name, `${c.address} (${(c.data.length - 2) / 2} bytes)`])));
