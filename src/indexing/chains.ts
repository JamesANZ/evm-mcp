const ANKR_CHAINS: Record<string, string> = {
  ethereum: "eth",
  sepolia: "eth_sepolia",
  polygon: "polygon",
  amoy: "polygon_amoy",
  arbitrum: "arbitrum",
  optimism: "optimism",
  "optimism-sepolia": "optimism_sepolia",
  bsc: "bsc",
  avalanche: "avalanche",
  base: "base",
  "base-sepolia": "base_sepolia",
};

const ALCHEMY_INTERNAL_CHAINS = new Set([
  "ethereum",
  "polygon",
  "base",
  "avalanche",
  "bsc",
]);

export function ankrBlockchain(networkSlug: string): string | undefined {
  return ANKR_CHAINS[networkSlug];
}

export function alchemySupportsInternal(networkSlug: string): boolean {
  return ALCHEMY_INTERNAL_CHAINS.has(networkSlug);
}
