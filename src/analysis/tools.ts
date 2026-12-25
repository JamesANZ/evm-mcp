import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveAddress } from "../addresses/resolve.js";
import {
  describeIndexingProviders,
  getWalletHistory,
} from "../indexing/registry.js";
import { resolveNetwork } from "../network/resolve.js";
import { networkSchema } from "../schemas.js";
import {
  describeScreeningProviders,
  screenTransaction,
  screenWallet,
} from "../screening/registry.js";
import { AppConfig } from "../types.js";
import { runStaticAnalysis } from "./slither.js";

function toolError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: `Error: ${message}` }],
  };
}

function jsonResult(title: string, data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: `**${title}**\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``,
      },
    ],
  };
}

export function registerAnalysisTools(
  server: McpServer,
  config: AppConfig,
): void {
  server.tool(
    "list_chain_analysis_providers",
    "Lists indexing providers for wallet history and commercial providers for wallet or transaction screening, and whether each one is configured.",
    {},
    async () => {
      try {
        return jsonResult("Chain analysis providers", {
          indexing: describeIndexingProviders(config),
          screening: describeScreeningProviders(config),
          staticAnalysis: {
            slitherPath: config.staticAnalysis?.slitherPath ?? "slither",
            roots: config.staticAnalysis?.roots ?? [process.cwd()],
          },
        });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.tool(
    "get_wallet_history",
    "Returns a wallet's recent transactions, token transfers, and internal transfers from an indexing provider. Use this when the caller knows a wallet but not each transaction hash. Requires ETHERSCAN_API_KEY, ALCHEMY_API_KEY, ANKR_API_KEY, or QUICKNODE_ENDPOINT.",
    {
      address: z
        .string()
        .describe("Wallet address, wallet alias, or known name"),
      provider: z
        .enum(["etherscan", "alchemy", "ankr", "quicknode"])
        .optional()
        .describe(
          "Indexing provider. Defaults to the first configured provider.",
        ),
      page: z
        .number()
        .int()
        .min(1)
        .optional()
        .default(1)
        .describe("Page number, starting at 1"),
      pageSize: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .default(25)
        .describe("Results per page, max 100"),
      pageToken: z
        .string()
        .optional()
        .describe("Pagination token from a previous Alchemy or Ankr response"),
      tokenContract: z
        .string()
        .optional()
        .describe("Optional token contract, used by QuickNode token transfers"),
      ...networkSchema,
    },
    async ({
      address,
      provider,
      page,
      pageSize,
      pageToken,
      tokenContract,
      network,
    }) => {
      try {
        const chain = resolveNetwork(network, config);
        const resolved = resolveAddress(address, network, config);
        const history = await getWalletHistory(
          config,
          {
            address: resolved.address,
            chainId: chain.chainId,
            networkSlug: chain.slug,
            page,
            pageSize,
            pageToken,
            tokenContract,
          },
          provider,
        );
        return jsonResult("Wallet history", {
          ...history,
          resolved_alias: resolved.matchedAlias ?? resolved.name ?? null,
        });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.tool(
    "screen_wallet",
    "Screens a wallet with a commercial chain-analysis provider and returns risk, labels, and exposure when the provider supplies them. Requires CHAINALYSIS_API_KEY, SCORECHAIN_API_KEY, or MERKLE_SCIENCE_API_KEY.",
    {
      address: z
        .string()
        .describe("Wallet address, wallet alias, or known name"),
      provider: z
        .enum(["chainalysis", "scorechain", "merkle"])
        .optional()
        .describe(
          "Screening provider. Defaults to the first configured provider.",
        ),
      ...networkSchema,
    },
    async ({ address, provider, network }) => {
      try {
        const chain = resolveNetwork(network, config);
        const resolved = resolveAddress(address, network, config);
        const report = await screenWallet(
          config,
          resolved.address,
          chain.slug,
          provider,
        );
        return jsonResult("Wallet screening", {
          ...report,
          resolved_alias: resolved.matchedAlias ?? resolved.name ?? null,
        });
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.tool(
    "analyze_transaction",
    "Screens a transaction hash with a commercial provider that supports transaction analysis. Scorechain and Merkle Science can score a transaction. Chainalysis address screening in this server scores wallets, not transaction hashes.",
    {
      txHash: z.string().describe("Transaction hash"),
      provider: z
        .enum(["scorechain", "merkle", "chainalysis"])
        .optional()
        .describe(
          "Screening provider. Defaults to Scorechain or Merkle Science.",
        ),
      ...networkSchema,
    },
    async ({ txHash, provider, network }) => {
      try {
        const chain = resolveNetwork(network, config);
        const report = await screenTransaction(
          config,
          txHash,
          chain.slug,
          provider,
        );
        return jsonResult("Transaction analysis", report);
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.tool(
    "run_static_analysis",
    "Runs Slither on Solidity contracts in a local project directory and returns structured findings for the conversation. The project must compile. Slither must be installed on the same machine as this MCP server.",
    {
      projectPath: z
        .string()
        .describe(
          "Absolute path to the contract project directory, or a single .sol file",
        ),
      detectors: z
        .array(z.string())
        .optional()
        .describe(
          "Optional Slither detector names, for example reentrancy-eth",
        ),
      excludeDetectors: z
        .array(z.string())
        .optional()
        .describe("Optional detector names to skip"),
      minImpact: z
        .enum(["high", "medium", "low", "informational"])
        .optional()
        .describe("Drop findings below this impact"),
      includeSummary: z
        .boolean()
        .optional()
        .default(false)
        .describe("Also return Slither's human-readable contract summary"),
    },
    async ({
      projectPath,
      detectors,
      excludeDetectors,
      minImpact,
      includeSummary,
    }) => {
      try {
        const analysis = config.staticAnalysis;
        const result = await runStaticAnalysis({
          projectPath,
          roots: analysis?.roots ?? [process.cwd()],
          slitherPath: analysis?.slitherPath ?? "slither",
          timeoutMs: analysis?.timeoutMs ?? 120000,
          detectors,
          excludeDetectors,
          minImpact,
          printers: includeSummary ? ["human-summary"] : undefined,
        });
        return jsonResult("Static analysis", result);
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.tool(
    "describe_contracts",
    "Runs a Slither printer on a local contract project and returns inheritance or a contract summary. Use this to explain how contracts relate, separate from vulnerability findings.",
    {
      projectPath: z
        .string()
        .describe(
          "Absolute path to the contract project directory, or a single .sol file",
        ),
      printer: z
        .enum(["inheritance", "human-summary", "contract-summary"])
        .optional()
        .default("inheritance")
        .describe("Which Slither printer to run"),
    },
    async ({ projectPath, printer }) => {
      try {
        const analysis = config.staticAnalysis;
        const result = await runStaticAnalysis({
          projectPath,
          roots: analysis?.roots ?? [process.cwd()],
          slitherPath: analysis?.slitherPath ?? "slither",
          timeoutMs: analysis?.timeoutMs ?? 120000,
          detectors: ["pragma"],
          printers: [printer],
        });
        return jsonResult("Contract description", {
          ok: result.ok,
          projectPath: result.projectPath,
          printer,
          printers: result.printers,
          error: result.error,
        });
      } catch (error) {
        return toolError(error);
      }
    },
  );
}
