import { fetchJson } from "../http/fetchJson.js";
import { asRecord, text } from "../indexing/types.js";
import { ScreeningProvider, ScreeningReport } from "./types.js";

const SCORECHAIN_CHAINS: Record<string, string> = {
  ethereum: "ETHEREUM",
  polygon: "POLYGON",
  arbitrum: "ARBITRUMONE",
  optimism: "OPTIMISM",
  bsc: "BSC",
  avalanche: "AVALANCHE",
  base: "BASE",
};

async function score(
  apiKey: string,
  objectType: "ADDRESS" | "TRANSACTION",
  objectId: string,
  networkSlug: string,
): Promise<ScreeningReport> {
  const blockchain = SCORECHAIN_CHAINS[networkSlug];
  if (!blockchain) {
    throw new Error(
      `Scorechain does not score ${networkSlug} in this integration`,
    );
  }

  const body = asRecord(
    await fetchJson(
      "https://api.scorechain.com/v1/scoringAnalysis",
      {
        method: "POST",
        headers: {
          Authorization: `ApiKey ${apiKey}`,
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          analysisType: objectType === "ADDRESS" ? "FULL" : "INCOMING",
          objectType,
          objectId,
          blockchain,
          coin: objectType === "ADDRESS" ? "ALL" : "MAIN",
        }),
      },
      [apiKey],
    ),
  );
  if (!body) {
    throw new Error("Scorechain returned an unexpected response");
  }

  const analysis = asRecord(body.analysis) ?? body;
  const scoreValue = analysis.score ?? body.score;
  const scoreNumber =
    typeof scoreValue === "number" ? scoreValue : Number(scoreValue);
  const severity = text(analysis.severity ?? body.severity) || undefined;

  return {
    provider: "scorechain",
    subjectType: objectType === "ADDRESS" ? "address" : "transaction",
    subject: objectId,
    network: networkSlug,
    risk: severity,
    score: Number.isFinite(scoreNumber) ? scoreNumber : undefined,
    scoreNote:
      "Scorechain scores run from 0 to 100. A lower score means higher risk.",
    summary: severity
      ? `Scorechain severity is ${severity}.`
      : "Scorechain returned a scoring analysis.",
    details: body,
  };
}

export function createScorechainProvider(
  apiKey: string | undefined,
): ScreeningProvider {
  return {
    id: "scorechain",
    label: "Scorechain",
    configured: Boolean(apiKey),
    supportsAddress: true,
    supportsTransaction: true,
    supportsNetwork(networkSlug) {
      return Boolean(SCORECHAIN_CHAINS[networkSlug]);
    },
    screenAddress(address, networkSlug) {
      if (!apiKey) throw new Error("SCORECHAIN_API_KEY is not set");
      return score(apiKey, "ADDRESS", address, networkSlug);
    },
    screenTransaction(txHash, networkSlug) {
      if (!apiKey) throw new Error("SCORECHAIN_API_KEY is not set");
      return score(apiKey, "TRANSACTION", txHash, networkSlug);
    },
  };
}
