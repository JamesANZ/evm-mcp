import { getBuiltinChains } from "./chains/registry.js";
import { parseCustomNetworks } from "./chains/custom.js";
import {
  parseKnownAddresses,
  parseWalletAddresses,
} from "./addresses/custom.js";
import { getBuiltinProviders } from "./providers/builtin.js";
import { parseCustomProviders } from "./providers/custom.js";
import {
  AppConfig,
  IndexingConfig,
  NetworkConfig,
  ScreeningConfig,
  StaticAnalysisConfig,
} from "./types.js";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const warnings: string[] = [];

  const infuraApiKey = env.INFURA_API_KEY?.trim();
  const alchemyApiKey = env.ALCHEMY_API_KEY?.trim();
  const defaultNetwork = env.DEFAULT_NETWORK?.trim() || "ethereum";
  const defaultProvider = env.DEFAULT_PROVIDER?.trim();
  const providerOrder = (env.RPC_PROVIDER_ORDER?.trim() || "infura,alchemy")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const customNetworks = parseCustomNetworks(env.CUSTOM_NETWORKS);

  const allNetworksForParsing = getAllNetworksFromParts(customNetworks);

  const knownAddresses = parseKnownAddresses(
    env.KNOWN_ADDRESSES,
    allNetworksForParsing,
  );
  const walletAddresses = parseWalletAddresses(
    env.WALLET_ADDRESSES,
    allNetworksForParsing,
  );

  const knownNetworkSlugs = new Set<string>();
  for (const chain of getBuiltinChains()) {
    knownNetworkSlugs.add(chain.slug);
    chain.aliases?.forEach((a) => knownNetworkSlugs.add(a));
  }
  for (const network of customNetworks) {
    knownNetworkSlugs.add(network.slug);
    network.aliases?.forEach((a) => knownNetworkSlugs.add(a));
  }

  const customProviders = parseCustomProviders(
    env.CUSTOM_PROVIDERS,
    knownNetworkSlugs,
    warnings,
  );

  const builtinProviders = getBuiltinProviders(infuraApiKey, alchemyApiKey);

  const hasDirectRpcNetwork = customNetworks.some((n) => n.rpcUrl);
  const hasConfiguredProvider =
    builtinProviders.length > 0 ||
    customProviders.some(
      (p) => !p.apiKeyEnv || (p.apiKey && p.apiKey.length > 0),
    ) ||
    customProviders.some((p) => !p.apiKeyEnv);

  if (!hasConfiguredProvider && !hasDirectRpcNetwork) {
    console.error(
      "Error: at least one provider API key or custom network with rpcUrl is required",
    );
    console.error("Examples:");
    console.error("  INFURA_API_KEY=your-key");
    console.error("  DEFAULT_PROVIDER=infura");
    console.error(
      '  CUSTOM_NETWORKS=[{"name":"MyChain","chainId":999,"rpcUrl":"https://..."}]',
    );
    process.exit(1);
  }

  for (const warning of warnings) {
    console.error(`Warning: ${warning}`);
  }

  return {
    infuraApiKey,
    alchemyApiKey,
    defaultNetwork,
    defaultProvider,
    providerOrder,
    customProviders,
    customNetworks,
    knownAddresses,
    walletAddresses,
    warnings,
    indexing: parseIndexingConfig(env),
    screening: parseScreeningConfig(env),
    staticAnalysis: parseStaticAnalysisConfig(env),
  };
}

function splitList(value: string | undefined, fallback: string[]): string[] {
  const items = (value ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return items.length > 0 ? items : fallback;
}

function parseQuickNodeEndpoints(
  raw: string | undefined,
  warnings: string[],
): Record<string, string> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      warnings.push(
        "QUICKNODE_ENDPOINTS must be a JSON object of network slug to URL",
      );
      return {};
    }
    const endpoints: Record<string, string> = {};
    for (const [slug, url] of Object.entries(parsed)) {
      if (typeof url === "string" && url.trim()) {
        endpoints[slug.trim().toLowerCase()] = url.trim();
      }
    }
    return endpoints;
  } catch {
    warnings.push("QUICKNODE_ENDPOINTS is not valid JSON");
    return {};
  }
}

function parseIndexingConfig(env: NodeJS.ProcessEnv): IndexingConfig {
  const warnings: string[] = [];
  const config: IndexingConfig = {
    etherscanApiKey: env.ETHERSCAN_API_KEY?.trim() || undefined,
    ankrApiKey: env.ANKR_API_KEY?.trim() || undefined,
    quicknodeEndpoint: env.QUICKNODE_ENDPOINT?.trim() || undefined,
    quicknodeEndpoints: parseQuickNodeEndpoints(
      env.QUICKNODE_ENDPOINTS,
      warnings,
    ),
    providerOrder: splitList(env.INDEXING_PROVIDER_ORDER, [
      "etherscan",
      "alchemy",
      "ankr",
      "quicknode",
    ]),
  };
  for (const warning of warnings) {
    console.error(`Warning: ${warning}`);
  }
  return config;
}

function parseScreeningConfig(env: NodeJS.ProcessEnv): ScreeningConfig {
  return {
    chainalysisApiKey: env.CHAINALYSIS_API_KEY?.trim() || undefined,
    scorechainApiKey: env.SCORECHAIN_API_KEY?.trim() || undefined,
    merkleScienceApiKey: env.MERKLE_SCIENCE_API_KEY?.trim() || undefined,
    providerOrder: splitList(env.SCREENING_PROVIDER_ORDER, [
      "chainalysis",
      "scorechain",
      "merkle",
    ]),
  };
}

function parseStaticAnalysisConfig(
  env: NodeJS.ProcessEnv,
): StaticAnalysisConfig {
  const roots = (env.STATIC_ANALYSIS_ROOTS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const timeout = Number(env.STATIC_ANALYSIS_TIMEOUT_MS ?? "120000");
  return {
    roots: roots.length > 0 ? roots : [process.cwd()],
    slitherPath: env.SLITHER_PATH?.trim() || "slither",
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 120000,
  };
}

function getAllNetworksFromParts(
  customNetworks: NetworkConfig[],
): NetworkConfig[] {
  const byChainId = new Map<number, NetworkConfig>();
  for (const chain of getBuiltinChains()) {
    byChainId.set(chain.chainId, { ...chain });
  }
  for (const network of customNetworks) {
    byChainId.set(network.chainId, { ...network });
  }
  return Array.from(byChainId.values());
}

export function getAllNetworks(config: AppConfig): NetworkConfig[] {
  const byChainId = new Map<number, NetworkConfig>();

  for (const chain of getBuiltinChains()) {
    byChainId.set(chain.chainId, { ...chain });
  }

  for (const network of config.customNetworks) {
    byChainId.set(network.chainId, { ...network });
  }

  return Array.from(byChainId.values());
}

export function getAllProviders(config: AppConfig) {
  const builtin = getBuiltinProviders(
    config.infuraApiKey,
    config.alchemyApiKey,
  );
  return [...builtin, ...config.customProviders];
}
