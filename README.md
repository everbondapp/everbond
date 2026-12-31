# Everbond

![Launch one coin. Its trading fees make the next ones.](.github/banner.png)

Everbond launches a main coin on [Pons](https://ponsfamily.com) v3, a token launchpad on Robinhood Chain (chain id 4663), and keeps making new tokens from its trading fees.

- Each coin gets its own vault, which is the coin's creator fee recipient on Pons.
- A share of those fees, fixed at launch, becomes budget for bonds. The rest belongs to the creator.
- A bond is a new ERC-20 priced in the main coin. Its whole supply of 1 billion is locked in a Uniswap v4 pool.
- Up to half of each bond's spend buys the main coin, swaps it into the new bond and burns the bonds it receives.
- Anyone can call `bond()`. The budget refunds their gas, never more than the bonds spend on the main coin.

The site is https://everbond.app. `/docs` explains the rules in plain words and `/risks` lists what can go wrong. News is on [X](https://x.com/everbondApp).

## $EVERBOND

| | |
| --- | --- |
| Contract address | `0x7878b41F1A3dA03eF6FDb0925d871A3a75A87AC7` |
| Network | Robinhood Chain, chain id 4663 |
| Page | [everbond.app/coin/0x7878…7AC7](https://everbond.app/coin/0x7878b41F1A3dA03eF6FDb0925d871A3a75A87AC7) |

The button at the top of the site opens the same address. Any other address is not ours. $EVERBOND was launched on Pons directly, so it has no Everbond vault and its trading fees do not make bonds.

## What is in here

| Path | What it holds |
| --- | --- |
| `app/`, `components/` | The Next.js 16 site and its API routes |
| `lib/server.ts` | Chain and market reads, server side only |
| `lib/trade.ts` | Quotes, swaps and approvals through the Uniswap Universal Router |
| `lib/addresses.ts`, `lib/abi.ts`, `public/deployment.json` | Written by `scripts/export-contracts.mjs`. Do not edit by hand |
| `contracts/src/` | The Solidity contracts |
| `contracts/test/` | Tests that run against live chain state |
| `scripts/seed-fork.ts` | Fills a local fork with test coins, trades and bonds |

| Contract | What it does |
| --- | --- |
| `EverbondFactory` | Launches a coin on Pons with a new vault. No owner, no upgrades, no fee |
| `EverbondVault` | One per coin. Splits fees, holds the budget, makes bonds and locks their liquidity |
| `BondToken` | A bond. Fixed supply, no owner, no transfer fee |
| `EverbondStyles`, `EverbondArt` | Shared looks, and the on-chain drawing that uses them |
| `EverbondBoard` | Calls, follows and profiles |
| `EverbondAdopter` | Makes a vault for a coin that was launched on Pons without Everbond. Only the wallet that gets the coin's creator fees can use it |

## Run the site

You need Node.js 20.9 or newer.

```sh
npm ci
npm run dev
```

Open http://localhost:3000. Without any settings it reads Robinhood Chain through public RPC endpoints, and moves to the next one when one refuses.

| Variable | Used by | Default |
| --- | --- | --- |
| `RPC_URL` | The server, for all chain reads. Price charts need an endpoint with historical state | Three public endpoints, tried in order |
| `NEXT_PUBLIC_RPC_URL` | The browser, for quotes and receipts. Everyone can see this value, so do not put a private key or a secret endpoint in it | This site's own `/api/rpc`, then the same three |

Both are optional. Copy `.env.example` to `.env.local` to set them.

Before you push, run what CI runs:

```sh
npx tsc --noEmit
npx next build
```

## Test the contracts

You need [Foundry](https://getfoundry.sh). The libraries are already in `contracts/lib`.

```sh
npm run contracts:test
```

The tests fork Robinhood Chain and use the real Pons and Uniswap v4 contracts. Set `RPC` to use another endpoint. The public one limits how many requests it answers, so repeated runs can fail with error 429.

## Work against a local fork

This gives you coins, trades and bonds to look at without spending anything. In one terminal:

```sh
anvil --fork-url https://robinhood.drpc.org --chain-id 4663 --port 8546
```

The Everbond contracts are already on Robinhood Chain, so a new fork includes them and you can skip this step. If you changed the Solidity code, run the export under Deploy, then put the new version on the fork. This sends the four creation transactions from Anvil's public test account:

```sh
node -e 'for (const c of JSON.parse(require("fs").readFileSync("public/deployment.json"))) console.log(c.data)' |
  while read -r data; do
    cast send 0x4e59b44847b379578588920cA78FbF26c0B4956C "$data" \
      --rpc-url http://127.0.0.1:8546 \
      --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
  done
```

Then fill it and start the site:

```sh
npx tsx scripts/seed-fork.ts
RPC_URL=http://127.0.0.1:8546 NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8546 npm run dev
```

The key above is published with Anvil. Never send real money to it.

## Deploy

**Contracts.** They are created through the standard CREATE2 deployer, so each address depends only on the code and the salt, not on who sends it. After changing any Solidity file:

```sh
cd contracts && forge build && cd ..
node scripts/export-contracts.mjs
```

This rewrites the ABIs, the addresses and `public/deployment.json`. New code means new addresses, and coins launched with the old factory will not show up on the new one. The transactions can be sent from any wallet on the site's `/activate` page. Styles and the factory have to be on-chain before launching opens, and calls and profiles need the board.

**Site.** It is a standard Next.js app and runs on Vercel without extra configuration. Set the two variables above if you have your own RPC endpoint.

## Addresses on Robinhood Chain

| Contract | Address |
| --- | --- |
| EverbondFactory | `0x25c810F671EA179cc11DC72436fBBAB9d744bDEA` |
| EverbondVault, the code every vault copies | `0x5dfD0c8aAB60efDD10131edeF4F7fe37aDCa15C3` |
| EverbondStyles | `0xB754b0F99F6aacCf272EE5bab5008974A6048Ea3` |
| EverbondBoard | `0x6AE74daD201fa51cCCbA53293B2023E49bdCDA5c` |
| Pons factory | `0x134216dE473810945cD63d6c874e7a5c42E64ced` |
| Pons fee escrow | `0xBb7CfC31ce0f041D8C63C6A21d8C1076e29EE95C` |
| Uniswap v4 pool manager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` |

The four Everbond contracts are live at the addresses above. `EverbondAdopter` is live too, at `0xC6001bbd99EbEdD6177D84ed7Ea63489b2e633B6`; its source is in this repository and not on Blockscout yet. Each address depends only on the code and the salt, so changed code gets a new one. `/activate` checks the factory, styles and board on-chain. The source of all four is published on Blockscout.

## Limits

- No outside audit. The contracts cannot be upgraded, so a mistake cannot be fixed for coins that already launched.
- Creator fees reach a vault only after Pons sweeps them. The owner of the Pons contracts can also change a coin's fee recipient after launch and stop new launches.
- The vault buys at the current price with no price limit. Each buy is at most 0.025 ETH, and one call spends at most 0.25% of the pool's ETH depth, an allowance that takes ten minutes to refill. In our tests sandwiching one call lost money at every size tried, but that is not a guarantee. Someone who holds the coin through many of these buys can still gain from them, the creator included.
- Nothing makes bonds on its own. Someone has to call `bond()`. `/docs#bot` has a small script for that.
- The site looks at the newest 200 coins and shows up to 300 bonds for each.
- Market data for coins launched elsewhere comes from GeckoTerminal, which can be late or down.

## Licence

The contracts in `contracts/src` are MIT, as their headers say. The libraries in `contracts/lib` keep their own licences.

Everbond is operated by Evergreen Currency Labs LLC. It is not affiliated with Robinhood Markets, Inc. or Pons Labs, LLC.
