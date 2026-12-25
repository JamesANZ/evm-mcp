import { fetchJson } from "../http/fetchJson.js";
import {
  asArray,
  asRecord,
  emptyHistory,
  HistoryItem,
  IndexingProvider,
  text,
  WalletHistoryQuery,
} from "./types.js";

async function quicknodeCall(
  endpoint: string,
  method: string,
  params: unknown[],
): Promise<Record<string, unknown>> {
  const body = asRecord(
    await fetchJson(
      endpoint,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      },
      [endpoint],
    ),
  );
  if (!body) {
    throw new Error("QuickNode returned an unexpected response");
  }
  if (body.error) {
    throw new Error(
      `QuickNode ${method} failed: ${JSON.stringify(body.error)}`,
    );
  }
  return asRecord(body.result) ?? {};
}

function mapQnTx(row: Record<string, unknown>): HistoryItem {
  return {
    kind: "native",
    hash: text(row.transactionHash),
    from: text(row.fromAddress),
    to: text(row.toAddress),
    value: text(row.value),
    contractAddress: text(row.contractAddress) || undefined,
    blockNumber: text(row.blockNumber) || undefined,
    timestamp: text(row.blockTimestamp) || undefined,
    status: text(row.status) || undefined,
  };
}

function mapQnToken(row: Record<string, unknown>): HistoryItem {
  return {
    kind: "token",
    hash: text(row.transactionHash),
    from: text(row.fromAddress),
    to: text(row.toAddress),
    value: text(row.decimalSentAmount) || text(row.sentAmount),
    contractAddress:
      text(row.sentTokenContractAddress) ||
      text(row.receivedTokenContractAddress) ||
      undefined,
    blockNumber: text(row.blockNumber) || undefined,
    timestamp: text(row.timestamp) || undefined,
  };
}

export function createQuickNodeProvider(
  defaultEndpoint: string | undefined,
  endpoints: Record<string, string>,
): IndexingProvider {
  const endpointFor = (networkSlug: string): string | undefined =>
    endpoints[networkSlug] || defaultEndpoint;

  return {
    id: "quicknode",
    label: "QuickNode",
    configured: Boolean(defaultEndpoint) || Object.keys(endpoints).length > 0,
    supports(networkSlug) {
      return Boolean(endpointFor(networkSlug));
    },
    async getWalletHistory(query) {
      const endpoint = endpointFor(query.networkSlug);
      if (!endpoint) {
        throw new Error(
          "Set QUICKNODE_ENDPOINT or QUICKNODE_ENDPOINTS for this network",
        );
      }

      const txResult = await quicknodeCall(
        endpoint,
        "qn_getTransactionsByAddress",
        [
          {
            address: query.address,
            page: query.page,
            perPage: Math.min(query.pageSize, 100),
          },
        ],
      );

      const transactions = asArray(txResult.paginatedItems)
        .map((row) => asRecord(row))
        .filter((row): row is Record<string, unknown> => Boolean(row))
        .map(mapQnTx);

      let tokenTransfers: HistoryItem[] = [];
      const notes = [
        "QuickNode transaction history needs the Token and NFT API add-on on the endpoint.",
        "Failed transactions are not returned by qn_getTransactionsByAddress.",
      ];

      try {
        const tokenParams: Record<string, unknown> = {
          address: query.address,
          page: query.page,
          perPage: Math.min(query.pageSize, 100),
        };
        if (query.tokenContract) {
          tokenParams.contract = query.tokenContract;
        }
        const tokenResult = await quicknodeCall(
          endpoint,
          "qn_getWalletTokenTransactions",
          [tokenParams],
        );
        tokenTransfers = asArray(tokenResult.paginatedItems)
          .map((row) => asRecord(row))
          .filter((row): row is Record<string, unknown> => Boolean(row))
          .map(mapQnToken);
      } catch (error) {
        notes.push(
          `Token transfers were not returned: ${error instanceof Error ? error.message : String(error)}. Pass tokenContract if the endpoint requires a token.`,
        );
      }

      const totalPages = Number(txResult.totalPages ?? 0);
      return {
        ...emptyHistory("quicknode", query, notes),
        transactions,
        tokenTransfers,
        nextPage: totalPages > query.page ? query.page + 1 : undefined,
      };
    },
  };
}
