import { fetchJson } from "../http/fetchJson.js";
import {
  asArray,
  asRecord,
  emptyHistory,
  HistoryItem,
  IndexingProvider,
  text,
  WalletHistoryQuery,
  WalletHistoryResult,
} from "./types.js";

const ETHERSCAN_V2 = "https://api.etherscan.io/v2/api";

function mapTx(
  row: Record<string, unknown>,
  kind: HistoryItem["kind"],
): HistoryItem {
  return {
    kind,
    hash: text(row.hash),
    from: text(row.from),
    to: text(row.to),
    value: text(row.value),
    asset: kind === "token" ? text(row.tokenSymbol) || undefined : undefined,
    contractAddress:
      kind === "token" ? text(row.contractAddress) || undefined : undefined,
    blockNumber: text(row.blockNumber) || undefined,
    timestamp: text(row.timeStamp) || undefined,
    status: text(row.isError) === "1" ? "failed" : "success",
  };
}

async function etherscanAccount(
  apiKey: string,
  chainId: number,
  action: string,
  query: WalletHistoryQuery,
): Promise<HistoryItem[]> {
  const url = new URL(ETHERSCAN_V2);
  url.searchParams.set("chainid", String(chainId));
  url.searchParams.set("module", "account");
  url.searchParams.set("action", action);
  url.searchParams.set("address", query.address);
  url.searchParams.set("page", String(query.page));
  url.searchParams.set("offset", String(query.pageSize));
  url.searchParams.set("sort", "desc");
  url.searchParams.set("apikey", apiKey);

  const body = asRecord(
    await fetchJson(url.toString(), { method: "GET" }, [apiKey]),
  );
  if (!body) {
    throw new Error("Etherscan returned an unexpected response");
  }

  const status = text(body.status);
  const message = text(body.message);
  const result = body.result;
  if (status === "0") {
    if (
      message.toLowerCase().includes("no transactions found") ||
      (Array.isArray(result) && result.length === 0)
    ) {
      return [];
    }
    throw new Error(`Etherscan ${action} failed: ${text(result) || message}`);
  }

  const kind: HistoryItem["kind"] =
    action === "tokentx"
      ? "token"
      : action === "txlistinternal"
        ? "internal"
        : "native";
  return asArray(result)
    .map((row) => asRecord(row))
    .filter((row): row is Record<string, unknown> => Boolean(row))
    .map((row) => mapTx(row, kind));
}

export function createEtherscanProvider(
  apiKey: string | undefined,
): IndexingProvider {
  return {
    id: "etherscan",
    label: "Etherscan",
    configured: Boolean(apiKey),
    supports() {
      return true;
    },
    async getWalletHistory(query) {
      if (!apiKey) {
        throw new Error("ETHERSCAN_API_KEY is not set");
      }
      const [transactions, tokenTransfers, internalTransactions] =
        await Promise.all([
          etherscanAccount(apiKey, query.chainId, "txlist", query),
          etherscanAccount(apiKey, query.chainId, "tokentx", query),
          etherscanAccount(apiKey, query.chainId, "txlistinternal", query),
        ]);
      const result: WalletHistoryResult = {
        ...emptyHistory("etherscan", query),
        transactions,
        tokenTransfers,
        internalTransactions,
        notes: [
          "Etherscan returns one page of normal transactions, token transfers, and internal transactions.",
          "Some chains need a paid Etherscan plan.",
        ],
      };
      if (
        transactions.length === query.pageSize ||
        tokenTransfers.length === query.pageSize ||
        internalTransactions.length === query.pageSize
      ) {
        result.nextPage = query.page + 1;
      }
      return result;
    },
  };
}
