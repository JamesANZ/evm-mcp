export interface ScreeningReport {
  provider: string;
  subjectType: "address" | "transaction";
  subject: string;
  network: string;
  risk?: string;
  score?: number;
  scoreNote?: string;
  summary: string;
  details: Record<string, unknown>;
}

export interface ScreeningProvider {
  id: string;
  label: string;
  configured: boolean;
  supportsAddress: boolean;
  supportsTransaction: boolean;
  supportsNetwork(networkSlug: string): boolean;
  screenAddress(address: string, networkSlug: string): Promise<ScreeningReport>;
  screenTransaction?(
    txHash: string,
    networkSlug: string,
  ): Promise<ScreeningReport>;
}
