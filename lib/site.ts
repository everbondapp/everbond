import type { Address } from "viem";

/** Everbond's own pages. An empty string means there is nothing to link to yet. */
export const X_URL = "https://x.com/everbondApp";
export const GITHUB_URL: string = "https://github.com/everbondapp/everbond";

/** The $EVERBOND contract. It was launched on Pons directly, so it has no vault and makes no bonds. */
export const TOKEN: Address | "" = "0x7878b41F1A3dA03eF6FDb0925d871A3a75A87AC7";
