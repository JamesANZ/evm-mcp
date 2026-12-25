import { fetchJson } from "../http/fetchJson.js";
import { asArray, asRecord, text } from "../indexing/types.js";
import { ScreeningProvider, ScreeningReport } from "./types.js";

const BASE = "https://api.chainalysis.com/api/risk/v2/entities";

function headers(apiKey: string): Record<string, string> {
  return {
    Token: apiKey,
    accept: "application/json",
    "content-type": "application/json",
  };
}

export function createChainalysisProvider(
  apiKey: string | undefined,
): ScreeningProvider {
  return {
    id: "chainalysis",
    label: "Chainalysis",
    configured: Boolean(apiKey),
    supportsAddress: true,
    supportsTransaction: false,
    supportsNetwork() {
      return true;
    },
    async screenAddress(address, networkSlug) {
      if (!apiKey) {
        throw new Error("CHAINALYSIS_API_KEY is not set");
      }

      await fetchJson(
        BASE,
        {
          method: "POST",
          headers: headers(apiKey),
          body: JSON.stringify({ address }),
        },
        [apiKey],
      );

      const body = asRecord(
        await fetchJson(
          `${BASE}/${encodeURIComponent(address)}`,
          { method: "GET", headers: headers(apiKey) },
          [apiKey],
        ),
      );
      if (!body) {
        throw new Error("Chainalysis returned an unexpected response");
      }

      const risk = text(body.risk) || undefined;
      const cluster = asRecord(body.cluster);
      const identifications = asArray(body.addressIdentifications);
      const exposures = asArray(body.exposures);
      const triggers = asArray(body.triggers);

      const report: ScreeningReport = {
        provider: "chainalysis",
        subjectType: "address",
        subject: address,
        network: networkSlug,
        risk,
        summary: risk
          ? `Chainalysis rated this address ${risk}.`
          : "Chainalysis returned an address screening result.",
        details: {
          riskReason: body.riskReason ?? null,
          addressType: body.addressType ?? null,
          clusterName: cluster?.name ?? null,
          clusterCategory: cluster?.category ?? null,
          sanctionsOrIdentifications: identifications,
          exposures,
          triggers,
        },
      };
      if (text(body.riskReason)) {
        report.summary += ` ${text(body.riskReason)}`;
      }
      return report;
    },
  };
}
