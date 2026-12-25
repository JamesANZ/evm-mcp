import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveAnalysisTarget,
  runStaticAnalysis,
} from "../src/analysis/slither.js";

function writeFakeSlither(dir: string, script: string): string {
  const path = join(dir, "fake-slither");
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  return path;
}

describe("Slither static analysis", () => {
  it("rejects a project path outside the allowed roots", () => {
    const root = mkdtempSync(join(tmpdir(), "slither-root-"));
    const outside = mkdtempSync(join(tmpdir(), "slither-outside-"));
    expect(() => resolveAnalysisTarget(outside, [root])).toThrow(
      /outside the allowed analysis folders/,
    );
  });

  it("returns structured findings from Slither JSON", async () => {
    const root = mkdtempSync(join(tmpdir(), "slither-project-"));
    mkdirSync(join(root, "contracts"));
    writeFileSync(join(root, "contracts", "Vault.sol"), "contract Vault {}");
    const slitherPath = writeFakeSlither(
      root,
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes("--print")) {
  process.stdout.write(JSON.stringify({
    success: true,
    error: null,
    results: { printers: [{ printer: "inheritance", description: "Vault" }] }
  }));
  process.exit(0);
}
process.stdout.write(JSON.stringify({
  success: true,
  error: null,
  results: {
    detectors: [
      {
        check: "reentrancy-eth",
        impact: "High",
        confidence: "Medium",
        description: "Reentrancy in Vault.withdraw()",
        elements: [{
          source_mapping: {
            filename_relative: "contracts/Vault.sol",
            lines: [12, 13]
          }
        }]
      },
      {
        check: "naming-convention",
        impact: "Informational",
        confidence: "High",
        description: "Name is not mixedCase",
        elements: []
      }
    ]
  }
}));
`,
    );

    const result = await runStaticAnalysis({
      projectPath: root,
      roots: [root],
      slitherPath,
      timeoutMs: 5000,
      minImpact: "high",
      printers: ["inheritance"],
    });

    expect(result.ok).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.check).toBe("reentrancy-eth");
    expect(result.findings[0]?.file).toBe("contracts/Vault.sol");
    expect(result.findings[0]?.lines).toEqual([12, 13]);
    expect(result.counts.High).toBe(1);
    expect(result.printers).toEqual([
      { printer: "inheritance", description: "Vault" },
    ]);
  });

  it("returns the compiler error instead of an empty finding list", async () => {
    const root = mkdtempSync(join(tmpdir(), "slither-fail-"));
    const slitherPath = writeFakeSlither(
      root,
      `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  success: false,
  error: "Invalid compilation",
  results: {}
}));
process.exit(1);
`,
    );

    const result = await runStaticAnalysis({
      projectPath: root,
      roots: [root],
      slitherPath,
      timeoutMs: 5000,
    });
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([]);
    expect(result.error).toMatch(/Invalid compilation/);
  });

  it("rejects detector names that are not plain identifiers", async () => {
    const root = mkdtempSync(join(tmpdir(), "slither-detect-"));
    await expect(
      runStaticAnalysis({
        projectPath: root,
        roots: [root],
        slitherPath: "slither",
        timeoutMs: 1000,
        detectors: ["reentrancy-eth; rm -rf /"],
      }),
    ).rejects.toThrow(/Invalid detector name/);
  });
});
