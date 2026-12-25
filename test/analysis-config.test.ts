import { loadConfig } from "../src/config.js";

describe("analysis configuration", () => {
  it("reads indexing, screening, and Slither settings from the environment", () => {
    const config = loadConfig({
      INFURA_API_KEY: "infura-key",
      ETHERSCAN_API_KEY: "etherscan-key",
      ANKR_API_KEY: "ankr-key",
      QUICKNODE_ENDPOINT: "https://example.quiknode.pro/token/",
      QUICKNODE_ENDPOINTS: JSON.stringify({
        polygon: "https://polygon.example/",
      }),
      CHAINALYSIS_API_KEY: "chainalysis-key",
      SCORECHAIN_API_KEY: "scorechain-key",
      MERKLE_SCIENCE_API_KEY: "merkle-key",
      STATIC_ANALYSIS_ROOTS: "/tmp/contracts,/tmp/other",
      SLITHER_PATH: "/usr/local/bin/slither",
      STATIC_ANALYSIS_TIMEOUT_MS: "45000",
    });

    expect(config.indexing?.etherscanApiKey).toBe("etherscan-key");
    expect(config.indexing?.ankrApiKey).toBe("ankr-key");
    expect(config.indexing?.quicknodeEndpoints.polygon).toBe(
      "https://polygon.example/",
    );
    expect(config.screening?.chainalysisApiKey).toBe("chainalysis-key");
    expect(config.screening?.scorechainApiKey).toBe("scorechain-key");
    expect(config.screening?.merkleScienceApiKey).toBe("merkle-key");
    expect(config.staticAnalysis?.roots).toEqual([
      "/tmp/contracts",
      "/tmp/other",
    ]);
    expect(config.staticAnalysis?.slitherPath).toBe("/usr/local/bin/slither");
    expect(config.staticAnalysis?.timeoutMs).toBe(45000);
  });
});
