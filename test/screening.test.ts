import { screenTransaction, screenWallet } from "../src/screening/registry.js";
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
    screening: {
      providerOrder: ["chainalysis", "scorechain", "merkle"],
    },
    ...overrides,
  };
}

describe("commercial chain analysis", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("registers and retrieves a Chainalysis address screening", async () => {
    const calls: Array<{ url: string; method?: string; token?: string }> = [];
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        method: init?.method,
        token: headers.get("Token") ?? undefined,
      });
      if (init?.method === "POST") {
        return new Response(JSON.stringify({ address: "0xabc" }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          address: "0xabc",
          risk: "Low",
          riskReason: "No exposure",
          cluster: { name: "Example", category: "exchange" },
          addressIdentifications: [],
          exposures: [],
          triggers: [],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const report = await screenWallet(
      makeConfig({
        screening: {
          chainalysisApiKey: "chainalysis-key",
          providerOrder: ["chainalysis"],
        },
      }),
      "0xabc",
      "ethereum",
    );

    expect(report.provider).toBe("chainalysis");
    expect(report.risk).toBe("Low");
    expect(report.details.clusterName).toBe("Example");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[1]?.url).toContain("/entities/0xabc");
    expect(calls[0]?.token).toBe("chainalysis-key");
  });

  it("scores a transaction with Scorechain", async () => {
    global.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("ApiKey scorechain-key");
      const body = JSON.parse(String(init?.body)) as {
        objectType: string;
        blockchain: string;
      };
      expect(body.objectType).toBe("TRANSACTION");
      expect(body.blockchain).toBe("ETHEREUM");
      return new Response(JSON.stringify({ score: 82, severity: "LOW_RISK" }), {
        status: 200,
      });
    }) as typeof fetch;

    const report = await screenTransaction(
      makeConfig({
        screening: {
          scorechainApiKey: "scorechain-key",
          providerOrder: ["scorechain"],
        },
      }),
      "0xdead",
      "ethereum",
    );
    expect(report.score).toBe(82);
    expect(report.scoreNote).toMatch(/lower score means higher risk/);
  });

  it("screens a Merkle Science wallet with the Ethereum chain code", async () => {
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/blockchains/")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                blockchain: 1,
                blockchain_short: "ETH",
                blockchain_verbose: "Ethereum",
              },
            ],
          }),
          { status: 200 },
        );
      }
      const body = JSON.parse(String(init?.body)) as { blockchain: number };
      expect(body.blockchain).toBe(1);
      return new Response(
        JSON.stringify({ risk_level: 2, risk_level_verbose: "Medium" }),
        { status: 200 },
      );
    }) as typeof fetch;

    const report = await screenWallet(
      makeConfig({
        screening: {
          merkleScienceApiKey: "merkle-key",
          providerOrder: ["merkle"],
        },
      }),
      "0xabc",
      "ethereum",
      "merkle",
    );
    expect(report.risk).toBe("Medium");
  });

  it("refuses to treat Chainalysis as a transaction screener", async () => {
    await expect(
      screenTransaction(
        makeConfig({
          screening: {
            chainalysisApiKey: "chainalysis-key",
            providerOrder: ["chainalysis"],
          },
        }),
        "0xdead",
        "ethereum",
        "chainalysis",
      ),
    ).rejects.toThrow(/does not score an arbitrary transaction hash/);
  });
});
