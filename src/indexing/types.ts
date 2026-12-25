export type HistoryKind = "native" | "token" | "internal";

export interface HistoryItem {
  kind: HistoryKind;
  hash: string;
  from: string;
  to: string;
  value: string;
  asset?: string;
  contractAddress?: string;
  blockNumber?: string;
  timestamp?: string;
  status?: string;
}

export interface WalletHistoryQuery {
  address: string;
  chainId: number;
  networkSlug: string;
  page: number;
  pageSize: number;
  pageToken?: string;
  tokenContract?: string;
}

export interface WalletHistoryResult {
  provider: string;
  network: string;
  address: string;
  transactions: HistoryItem[];
  tokenTransfers: HistoryItem[];
  internalTransactions: HistoryItem[];
  nextPage?: number;
  nextPageToken?: string;
  notes: string[];
}

export interface IndexingProvider {
  id: string;
  label: string;
  configured: boolean;
  supports(networkSlug: string, chainId: number): boolean;
  getWalletHistory(query: WalletHistoryQuery): Promise<WalletHistoryResult>;
}

export function emptyHistory(
  provider: string,
  query: WalletHistoryQuery,
  notes: string[] = [],
): WalletHistoryResult {
  return {
    provider,
    network: query.networkSlug,
    address: query.address,
    transactions: [],
    tokenTransfers: [],
    internalTransactions: [],
    notes,
  };
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value);
}
