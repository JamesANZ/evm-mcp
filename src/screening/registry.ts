import { AppConfig } from "../types.js";
import { createChainalysisProvider } from "./chainalysis.js";
import { createMerkleProvider } from "./merkle.js";
import { createScorechainProvider } from "./scorechain.js";
import { ScreeningProvider, ScreeningReport } from "./types.js";

export function listScreeningProviders(config: AppConfig): ScreeningProvider[] {
  const screening = config.screening;
  return [
    createChainalysisProvider(screening?.chainalysisApiKey),
    createScorechainProvider(screening?.scorechainApiKey),
    createMerkleProvider(screening?.merkleScienceApiKey),
  ];
}

export function describeScreeningProviders(config: AppConfig) {
  return listScreeningProviders(config).map((provider) => ({
    id: provider.id,
    name: provider.label,
    configured: provider.configured,
    screensWallets: provider.supportsAddress,
    screensTransactions: provider.supportsTransaction,
  }));
}

function orderedProviders(
  config: AppConfig,
  requestedProvider: string | undefined,
  networkSlug: string,
  kind: "address" | "transaction",
): ScreeningProvider[] {
  const providers = listScreeningProviders(config);
  const order = config.screening?.providerOrder ?? [
    "chainalysis",
    "scorechain",
    "merkle",
  ];
  const selected = requestedProvider
    ? providers.filter((provider) => provider.id === requestedProvider)
    : order
        .map((id) => providers.find((provider) => provider.id === id))
        .filter((provider): provider is ScreeningProvider => Boolean(provider));

  if (requestedProvider && selected.length === 0) {
    throw new Error(
      `Unknown screening provider "${requestedProvider}". Use chainalysis, scorechain, or merkle.`,
    );
  }

  return selected.filter((provider) => {
    if (!provider.configured || !provider.supportsNetwork(networkSlug))
      return false;
    return kind === "address"
      ? provider.supportsAddress
      : provider.supportsTransaction;
  });
}

export async function screenWallet(
  config: AppConfig,
  address: string,
  networkSlug: string,
  requestedProvider?: string,
): Promise<ScreeningReport> {
  const usable = orderedProviders(
    config,
    requestedProvider,
    networkSlug,
    "address",
  );
  if (usable.length === 0) {
    throw new Error(
      "No wallet screening provider is configured for this network. Set CHAINALYSIS_API_KEY, SCORECHAIN_API_KEY, or MERKLE_SCIENCE_API_KEY.",
    );
  }

  const errors: string[] = [];
  for (const provider of usable) {
    try {
      return await provider.screenAddress(address, networkSlug);
    } catch (error) {
      errors.push(
        `${provider.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      if (requestedProvider) throw error;
    }
  }
  throw new Error(`Wallet screening failed. ${errors.join(" | ")}`);
}

export async function screenTransaction(
  config: AppConfig,
  txHash: string,
  networkSlug: string,
  requestedProvider?: string,
): Promise<ScreeningReport> {
  if (requestedProvider === "chainalysis") {
    throw new Error(
      "Chainalysis address screening scores a wallet. It does not score an arbitrary transaction hash. Use scorechain or merkle for a transaction.",
    );
  }

  const usable = orderedProviders(
    config,
    requestedProvider,
    networkSlug,
    "transaction",
  );
  if (usable.length === 0) {
    throw new Error(
      "No transaction screening provider is configured for this network. Set SCORECHAIN_API_KEY or MERKLE_SCIENCE_API_KEY. Chainalysis in this server screens wallets, not transaction hashes.",
    );
  }

  const errors: string[] = [];
  for (const provider of usable) {
    try {
      if (!provider.screenTransaction) {
        throw new Error(`${provider.id} cannot screen transactions`);
      }
      return await provider.screenTransaction(txHash, networkSlug);
    } catch (error) {
      errors.push(
        `${provider.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      if (requestedProvider) throw error;
    }
  }
  throw new Error(`Transaction screening failed. ${errors.join(" | ")}`);
}
