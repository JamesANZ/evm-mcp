import { buildRpcUrl } from "../providers/registry.js";
import { getAlchemyPreset } from "../providers/builtin.js";
import { fetchJson } from "../http/fetchJson.js";
import { alchemySupportsInternal } from "./chains.js";
import {
  asArray,
  asRecord,
  emptyHistory,
  HistoryItem,
  IndexingProvider,
  text,
  WalletHistoryQuery,
} from "./types.js";

function categoriesFor(networkSlug: string): string[] {
  const categories = ["external", "erc20", "erc721", "erc1155"];
  if (alchemySupportsInternal(networkSlug)) {
    categories.splice(1, 0, "internal");
  }
  return categories;
}

function mapTransfer(row: Record<string, unknown>): HistoryItem {
  const category = text(row.category);
  const kind: HistoryItem["kind"] =
    category === "internal"
      ? "internal"
      : category === "external"
        ? "native"
        : "token";
  const raw = asRecord(row.rawContract);
  return {
    kind,
    hash: text(row.hash),
    from: text(row.from),
    to: text(row.to),
    value: text(row.value) || text(raw?.value),
    asset: text(row.asset) || undefined,
    contractAddress: text(raw?.address) || undefined,
    blockNumber: text(row.blockNum) || undefined,
  };
}

async function fetchDirection(
  rpcUrl: string,
  apiKey: string,
  query: WalletHistoryQuery,
  direction: "fromAddress" | "toAddress",
): Promise<{ items: HistoryItem[]; pageKey?: string }> {
  const params: Record<string, unknown> = {
    fromBlock: "0x0",
    toBlock: "latest",
    [direction]: query.address,
    category: categoriesFor(query.networkSlug),
    excludeZeroValue: false,
    withMetadata: false,
    order: "desc",
    maxCount: `0x${query.pageSize.toString(16)}`,
  };
  if (query.pageToken) {
    params.pageKey = query.pageToken;
  }

  const body = asRecord(
    await fetchJson(
      rpcUrl,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "alchemy_getAssetTransfers",
          params: [params],
        }),
      },
      [apiKey],
    ),
  );
  if (!body) {
    throw new Error("Alchemy returned an unexpected response");
  }
  if (body.error) {
    throw new Error(
      `Alchemy transfer lookup failed: ${JSON.stringify(body.error)}`,
    );
  }
  const result = asRecord(body.result);
  const items = asArray(result?.transfers)
    .map((row) => asRecord(row))
    .filter((row): row is Record<string, unknown> => Boolean(row))
    .map(mapTransfer);
  const pageKey = text(result?.pageKey);
  return { items, pageKey: pageKey || undefined };
}

export function createAlchemyIndexingProvider(
  apiKey: string | undefined,
): IndexingProvider {
  return {
    id: "alchemy",
    label: "Alchemy",
    configured: Boolean(apiKey),
    supports(networkSlug) {
      if (!apiKey) return false;
      try {
        buildRpcUrl(getAlchemyPreset(apiKey), networkSlug);
        return true;
      } catch {
        return false;
      }
    },
    async getWalletHistory(query) {
      if (!apiKey) {
        throw new Error("ALCHEMY_API_KEY is not set");
      }
      const rpcUrl = buildRpcUrl(getAlchemyPreset(apiKey), query.networkSlug);
      const [outgoing, incoming] = await Promise.all([
        fetchDirection(rpcUrl, apiKey, query, "fromAddress"),
        fetchDirection(rpcUrl, apiKey, query, "toAddress"),
      ]);

      const seen = new Set<string>();
      const merged: HistoryItem[] = [];
      for (const item of [...outgoing.items, ...incoming.items]) {
        const key = `${item.hash}:${item.kind}:${item.from}:${item.to}:${item.value}:${item.contractAddress ?? ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }

      const notes = [
        "Alchemy history is the latest page of incoming and outgoing transfers, merged together.",
      ];
      if (!alchemySupportsInternal(query.networkSlug)) {
        notes.push(
          "Alchemy does not return internal transfers on this network. Use Etherscan for contract-moved native coin.",
        );
      }
      if (query.page > 1 && !query.pageToken) {
        notes.push(
          "Alchemy paginates with pageToken from the previous response, not with a page number.",
        );
      }

      return {
        ...emptyHistory("alchemy", query, notes),
        transactions: merged
          .filter((item) => item.kind === "native")
          .slice(0, query.pageSize),
        tokenTransfers: merged
          .filter((item) => item.kind === "token")
          .slice(0, query.pageSize),
        internalTransactions: merged
          .filter((item) => item.kind === "internal")
          .slice(0, query.pageSize),
        nextPageToken: outgoing.pageKey || incoming.pageKey,
      };
    },
  };
}
