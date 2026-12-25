import { fetchJson } from "../http/fetchJson.js";
import { ankrBlockchain } from "./chains.js";
import {
  asArray,
  asRecord,
  emptyHistory,
  HistoryItem,
  IndexingProvider,
  text,
  WalletHistoryQuery,
} from "./types.js";

async function ankrCall(
  apiKey: string,
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const body = asRecord(
    await fetchJson(
      `https://rpc.ankr.com/multichain/${apiKey}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      },
      [apiKey],
    ),
  );
  if (!body) {
    throw new Error("Ankr returned an unexpected response");
  }
  if (body.error) {
    throw new Error(`Ankr ${method} failed: ${JSON.stringify(body.error)}`);
  }
  return asRecord(body.result) ?? {};
}

function mapAnkrTx(row: Record<string, unknown>): HistoryItem {
  return {
    kind: "native",
    hash: text(row.hash),
    from: text(row.from),
    to: text(row.to),
    value: text(row.value),
    blockNumber: text(row.blockNumber) || undefined,
    timestamp: text(row.timestamp) || undefined,
    status: text(row.status) || undefined,
  };
}

function mapAnkrTransfer(row: Record<string, unknown>): HistoryItem {
  return {
    kind: "token",
    hash: text(row.transactionHash),
    from: text(row.fromAddress),
    to: text(row.toAddress),
    value: text(row.valueRawInteger) || text(row.value),
    asset: text(row.tokenSymbol) || undefined,
    contractAddress: text(row.contractAddress) || undefined,
    blockNumber: text(row.blockHeight) || undefined,
    timestamp: text(row.timestamp) || undefined,
  };
}

export function createAnkrProvider(
  apiKey: string | undefined,
): IndexingProvider {
  return {
    id: "ankr",
    label: "Ankr",
    configured: Boolean(apiKey),
    supports(networkSlug) {
      return Boolean(ankrBlockchain(networkSlug));
    },
    async getWalletHistory(query) {
      if (!apiKey) {
        throw new Error("ANKR_API_KEY is not set");
      }
      const blockchain = ankrBlockchain(query.networkSlug);
      if (!blockchain) {
        throw new Error(`Ankr does not index ${query.networkSlug}`);
      }

      const shared = {
        blockchain: [blockchain],
        pageSize: query.pageSize,
        descOrder: true,
        ...(query.pageToken ? { pageToken: query.pageToken } : {}),
      };

      const [txResult, transferResult] = await Promise.all([
        ankrCall(apiKey, "ankr_getTransactionsByAddress", {
          ...shared,
          address: query.address,
        }),
        ankrCall(apiKey, "ankr_getTokenTransfers", {
          ...shared,
          address: [query.address],
        }),
      ]);

      const transactions = asArray(txResult.transactions)
        .map((row) => asRecord(row))
        .filter((row): row is Record<string, unknown> => Boolean(row))
        .map(mapAnkrTx);
      const tokenTransfers = asArray(transferResult.transfers)
        .map((row) => asRecord(row))
        .filter((row): row is Record<string, unknown> => Boolean(row))
        .map(mapAnkrTransfer);

      return {
        ...emptyHistory("ankr", query, [
          "Ankr returns normal transactions and token transfers. It does not return internal traces.",
        ]),
        transactions,
        tokenTransfers,
        nextPageToken:
          text(txResult.nextPageToken) ||
          text(transferResult.nextPageToken) ||
          undefined,
      };
    },
  };
}
