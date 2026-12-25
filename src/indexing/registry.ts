import { AppConfig } from "../types.js";
import { createAlchemyIndexingProvider } from "./alchemy.js";
import { createAnkrProvider } from "./ankr.js";
import { createEtherscanProvider } from "./etherscan.js";
import { createQuickNodeProvider } from "./quicknode.js";
import {
  IndexingProvider,
  WalletHistoryQuery,
  WalletHistoryResult,
} from "./types.js";

export function listIndexingProviders(config: AppConfig): IndexingProvider[] {
  const indexing = config.indexing;
  return [
    createEtherscanProvider(indexing?.etherscanApiKey),
    createAlchemyIndexingProvider(config.alchemyApiKey),
    createAnkrProvider(indexing?.ankrApiKey),
    createQuickNodeProvider(
      indexing?.quicknodeEndpoint,
      indexing?.quicknodeEndpoints ?? {},
    ),
  ];
}

export function describeIndexingProviders(config: AppConfig) {
  return listIndexingProviders(config).map((provider) => ({
    id: provider.id,
    name: provider.label,
    configured: provider.configured,
  }));
}

export async function getWalletHistory(
  config: AppConfig,
  query: WalletHistoryQuery,
  requestedProvider?: string,
): Promise<WalletHistoryResult> {
  const providers = listIndexingProviders(config);
  const order = config.indexing?.providerOrder ?? [
    "etherscan",
    "alchemy",
    "ankr",
    "quicknode",
  ];

  const candidates = requestedProvider
    ? providers.filter((provider) => provider.id === requestedProvider)
    : order
        .map((id) => providers.find((provider) => provider.id === id))
        .filter((provider): provider is IndexingProvider => Boolean(provider));

  if (requestedProvider && candidates.length === 0) {
    throw new Error(
      `Unknown indexing provider "${requestedProvider}". Use etherscan, alchemy, ankr, or quicknode.`,
    );
  }

  const usable = candidates.filter(
    (provider) =>
      provider.configured &&
      provider.supports(query.networkSlug, query.chainId),
  );
  if (usable.length === 0) {
    throw new Error(
      "No indexing provider is configured for this network. Set ETHERSCAN_API_KEY, ALCHEMY_API_KEY, ANKR_API_KEY, or QUICKNODE_ENDPOINT.",
    );
  }

  const errors: string[] = [];
  for (const provider of usable) {
    try {
      return await provider.getWalletHistory(query);
    } catch (error) {
      errors.push(
        `${provider.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      if (requestedProvider) {
        throw error;
      }
    }
  }

  throw new Error(`Wallet history lookup failed. ${errors.join(" | ")}`);
}
