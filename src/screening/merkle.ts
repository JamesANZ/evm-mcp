import { fetchJson } from "../http/fetchJson.js";
import { asArray, asRecord, text } from "../indexing/types.js";
import { ScreeningProvider, ScreeningReport } from "./types.js";

const BASE = "https://api.merklescience.com/api/v4.2";

const FALLBACK_CODES: Record<string, number> = {
  ethereum: 1,
  bsc: 8,
  polygon: 9,
};

const NAME_HINTS: Record<string, string[]> = {
  ethereum: ["ethereum", "eth"],
  polygon: ["polygon", "matic"],
  bsc: ["binance", "bnb", "bsc"],
  arbitrum: ["arbitrum"],
  optimism: ["optimism"],
  base: ["base"],
  avalanche: ["avalanche"],
};

function headers(apiKey: string): Record<string, string> {
  return {
    "X-API-KEY": apiKey,
    accept: "application/json",
    "content-type": "application/json",
  };
}

async function resolveBlockchain(
  apiKey: string,
  networkSlug: string,
): Promise<number | string> {
  try {
    const body = await fetchJson(
      `${BASE}/blockchains/`,
      { method: "GET", headers: headers(apiKey) },
      [apiKey],
    );
    const record = asRecord(body);
    const rows = asArray(record?.results ?? body);
    const hints = NAME_HINTS[networkSlug] ?? [networkSlug];
    for (const row of rows) {
      const item = asRecord(row);
      if (!item) continue;
      const haystack = [
        text(item.blockchain_short),
        text(item.blockchain_verbose),
        text(item.blockchain),
      ]
        .join(" ")
        .toLowerCase();
      if (hints.some((hint) => haystack.includes(hint))) {
        const code = item.blockchain;
        if (typeof code === "number" || typeof code === "string") {
          return code;
        }
      }
    }
  } catch {
    // Fall back to the documented codes when the chain list cannot be read.
  }

  const fallback = FALLBACK_CODES[networkSlug];
  if (fallback === undefined) {
    throw new Error(
      `Merkle Science chain code for ${networkSlug} is unknown. The account's /blockchains list did not include it.`,
    );
  }
  return fallback;
}

function reportFrom(
  providerBody: Record<string, unknown>,
  subjectType: "address" | "transaction",
  subject: string,
  networkSlug: string,
): ScreeningReport {
  const risk =
    text(providerBody.risk_level_verbose) ||
    text(providerBody.risk_level) ||
    undefined;
  return {
    provider: "merkle",
    subjectType,
    subject,
    network: networkSlug,
    risk,
    summary: risk
      ? `Merkle Science risk level is ${risk}.`
      : "Merkle Science returned a screening result.",
    details: providerBody,
  };
}

export function createMerkleProvider(
  apiKey: string | undefined,
): ScreeningProvider {
  return {
    id: "merkle",
    label: "Merkle Science",
    configured: Boolean(apiKey),
    supportsAddress: true,
    supportsTransaction: true,
    supportsNetwork(networkSlug) {
      return Boolean(NAME_HINTS[networkSlug]);
    },
    async screenAddress(address, networkSlug) {
      if (!apiKey) throw new Error("MERKLE_SCIENCE_API_KEY is not set");
      const blockchain = await resolveBlockchain(apiKey, networkSlug);
      const body = asRecord(
        await fetchJson(
          `${BASE}/addresses/`,
          {
            method: "POST",
            headers: headers(apiKey),
            body: JSON.stringify({
              identifier: address,
              blockchain,
              show_alerts: true,
            }),
          },
          [apiKey],
        ),
      );
      if (!body)
        throw new Error("Merkle Science returned an unexpected response");
      return reportFrom(body, "address", address, networkSlug);
    },
    async screenTransaction(txHash, networkSlug) {
      if (!apiKey) throw new Error("MERKLE_SCIENCE_API_KEY is not set");
      const blockchain = await resolveBlockchain(apiKey, networkSlug);
      const body = asRecord(
        await fetchJson(
          `${BASE}/transactions/`,
          {
            method: "POST",
            headers: headers(apiKey),
            body: JSON.stringify({
              identifier: txHash,
              blockchain,
              show_alerts: true,
            }),
          },
          [apiKey],
        ),
      );
      if (!body)
        throw new Error("Merkle Science returned an unexpected response");
      return reportFrom(body, "transaction", txHash, networkSlug);
    },
  };
}
