import { getWalletHistory } from "../src/indexing/registry.js";
import { AppConfig } from "../src/types.js";

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    defaultNetwork: "ethereum",
    providerOrder: ["infura"],
    customProviders: [],
    customNetworks: [],
    knownAddresses: [],
    walletAddresses: [],
    warnings: [],
    infuraApiKey: "infura-key",
    indexing: {
      quicknodeEndpoints: {},
      providerOrder: ["etherscan", "alchemy", "ankr", "quicknode"],
    },
    ...overrides,
  };
}

const query = {
  address: "0xd8da6bf26964af9d7eed9e03e53415d37aa96045",
  chainId: 1,
  networkSlug: "ethereum",
  page: 1,
  pageSize: 2,
};

describe("wallet history indexing", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("reads normal, token, and internal history from Etherscan", async () => {
    const calls: string[] = [];
    global.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const action = new URL(url).searchParams.get("action");
      const row =
        action === "tokentx"
          ? {
              hash: "0xtoken",
              from: "0x1",
              to: query.address,
              value: "100",
              tokenSymbol: "USDC",
              contractAddress: "0xtokencontract",
              blockNumber: "10",
              timeStamp: "1",
              isError: "0",
            }
          : {
              hash: action === "txlistinternal" ? "0xinternal" : "0xnative",
              from: "0x1",
              to: query.address,
              value: "5",
              blockNumber: "10",
              timeStamp: "1",
              isError: "0",
            };
      return new Response(
        JSON.stringify({ status: "1", message: "OK", result: [row] }),
        { status: 200 },
      );
    }) as typeof fetch;

    const history = await getWalletHistory(
      makeConfig({
        indexing: {
          etherscanApiKey: "etherscan-key",
          quicknodeEndpoints: {},
          providerOrder: ["etherscan"],
        },
      }),
      query,
    );

    expect(history.provider).toBe("etherscan");
    expect(history.transactions[0]?.hash).toBe("0xnative");
    expect(history.tokenTransfers[0]?.asset).toBe("USDC");
    expect(history.internalTransactions[0]?.hash).toBe("0xinternal");
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain("chainid=1");
    expect(calls[0]).toContain("apikey=etherscan-key");
  });

  it("treats an empty Etherscan page as no history", async () => {
    global.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: "0",
          message: "No transactions found",
          result: [],
        }),
        { status: 200 },
      )) as typeof fetch;

    const history = await getWalletHistory(
      makeConfig({
        indexing: {
          etherscanApiKey: "etherscan-key",
          quicknodeEndpoints: {},
          providerOrder: ["etherscan"],
        },
      }),
      query,
      "etherscan",
    );
    expect(history.transactions).toEqual([]);
  });

  it("reads Ankr transactions and token transfers", async () => {
    global.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { method: string };
      const result =
        payload.method === "ankr_getTokenTransfers"
          ? {
              transfers: [
                {
                  transactionHash: "0xtoken",
                  fromAddress: "0x1",
                  toAddress: query.address,
                  value: "1.5",
                  tokenSymbol: "DAI",
                  contractAddress: "0xdai",
                  blockHeight: 12,
                },
              ],
            }
          : {
              transactions: [
                {
                  hash: "0xnative",
                  from: "0x1",
                  to: query.address,
                  value: "9",
                  blockNumber: "0xc",
                },
              ],
              nextPageToken: "next",
            };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
        status: 200,
      });
    }) as typeof fetch;

    const history = await getWalletHistory(
      makeConfig({
        indexing: {
          ankrApiKey: "ankr-key",
          quicknodeEndpoints: {},
          providerOrder: ["ankr"],
        },
      }),
      query,
      "ankr",
    );
    expect(history.transactions[0]?.hash).toBe("0xnative");
    expect(history.tokenTransfers[0]?.asset).toBe("DAI");
    expect(history.nextPageToken).toBe("next");
    expect(history.internalTransactions).toEqual([]);
  });

  it("reads QuickNode transactions from the configured endpoint", async () => {
    global.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { method: string };
      if (payload.method === "qn_getWalletTokenTransactions") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { paginatedItems: [] },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            paginatedItems: [
              {
                transactionHash: "0xqn",
                fromAddress: "0x1",
                toAddress: query.address,
                value: "3",
                blockNumber: "11",
                blockTimestamp: "2024-01-01T00:00:00.000Z",
                status: "confirmed",
              },
            ],
            totalPages: 2,
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const history = await getWalletHistory(
      makeConfig({
        indexing: {
          quicknodeEndpoint: "https://example.quiknode.pro/token/",
          quicknodeEndpoints: {},
          providerOrder: ["quicknode"],
        },
      }),
      query,
      "quicknode",
    );
    expect(history.transactions[0]?.hash).toBe("0xqn");
    expect(history.nextPage).toBe(2);
  });

  it("merges Alchemy incoming and outgoing transfers", async () => {
    global.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as {
        params: Array<Record<string, unknown>>;
      };
      const outbound = Boolean(payload.params[0]?.fromAddress);
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            transfers: [
              {
                hash: outbound ? "0xout" : "0xin",
                from: outbound ? query.address : "0x1",
                to: outbound ? "0x2" : query.address,
                value: 1,
                asset: "ETH",
                category: "external",
                blockNum: "0x10",
                rawContract: { value: "0x1", address: null },
              },
            ],
            pageKey: "",
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const history = await getWalletHistory(
      makeConfig({ alchemyApiKey: "alchemy-key" }),
      query,
      "alchemy",
    );
    expect(history.transactions.map((item) => item.hash).sort()).toEqual([
      "0xin",
      "0xout",
    ]);
  });

  it("explains when no indexing provider is configured", async () => {
    await expect(getWalletHistory(makeConfig(), query)).rejects.toThrow(
      /No indexing provider is configured/,
    );
  });
});
