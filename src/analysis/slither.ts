import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";

const DETECTOR_NAME = /^[a-z0-9][a-z0-9-]*$/;
const IMPACT_ORDER = ["informational", "optimization", "low", "medium", "high"];
const MAX_FINDINGS = 40;
const MAX_DESCRIPTION = 500;

export interface SlitherFinding {
  check: string;
  impact: string;
  confidence: string;
  description: string;
  file?: string;
  lines?: number[];
}

export interface StaticAnalysisResult {
  ok: boolean;
  projectPath: string;
  findings: SlitherFinding[];
  counts: Record<string, number>;
  truncated: boolean;
  printers?: unknown;
  error?: string;
  notes: string[];
}

export interface SlitherRunOptions {
  projectPath: string;
  roots: string[];
  slitherPath: string;
  timeoutMs: number;
  detectors?: string[];
  excludeDetectors?: string[];
  minImpact?: string;
  printers?: string[];
}

function isInside(root: string, target: string): boolean {
  return (
    target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
  );
}

export function resolveAnalysisTarget(
  projectPath: string,
  roots: string[],
): string {
  if (!projectPath || projectPath.includes("\0")) {
    throw new Error("projectPath is required");
  }
  const absolute = isAbsolute(projectPath) ? projectPath : resolve(projectPath);
  let resolvedTarget: string;
  try {
    resolvedTarget = realpathSync(absolute);
  } catch {
    throw new Error(`Project path was not found: ${projectPath}`);
  }
  if (
    !statSync(resolvedTarget).isDirectory() &&
    !resolvedTarget.endsWith(".sol")
  ) {
    throw new Error("projectPath must be a directory or a .sol file");
  }

  const resolvedRoots = roots.map((root) => {
    try {
      return realpathSync(root);
    } catch {
      return resolve(root);
    }
  });
  if (!resolvedRoots.some((root) => isInside(root, resolvedTarget))) {
    throw new Error(
      "projectPath is outside the allowed analysis folders. Set STATIC_ANALYSIS_ROOTS to the project directory.",
    );
  }
  return resolvedTarget;
}

function assertDetectorNames(names: string[] | undefined, label: string): void {
  for (const name of names ?? []) {
    if (!DETECTOR_NAME.test(name)) {
      throw new Error(`Invalid ${label} name: ${name}`);
    }
  }
}

function runSlither(
  slitherPath: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(slitherPath, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Slither timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.length > 8_000_000) {
        child.kill("SIGKILL");
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        reject(
          new Error(
            "Slither is not installed. Install it with: python3 -m pip install slither-analyzer",
          ),
        );
        return;
      }
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

function parseJsonOutput(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Slither did not return JSON");
  }
  return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
}

function findingFrom(raw: Record<string, unknown>): SlitherFinding {
  const elements = Array.isArray(raw.elements) ? raw.elements : [];
  const first = elements[0] as Record<string, unknown> | undefined;
  const mapping = first?.source_mapping as Record<string, unknown> | undefined;
  const description = String(raw.description ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return {
    check: String(raw.check ?? ""),
    impact: String(raw.impact ?? ""),
    confidence: String(raw.confidence ?? ""),
    description:
      description.length > MAX_DESCRIPTION
        ? `${description.slice(0, MAX_DESCRIPTION)}…`
        : description,
    file: mapping
      ? String(mapping.filename_relative ?? mapping.filename_short ?? "")
      : undefined,
    lines: Array.isArray(mapping?.lines)
      ? mapping.lines.filter((line): line is number => typeof line === "number")
      : undefined,
  };
}

function impactRank(impact: string): number {
  const index = IMPACT_ORDER.indexOf(impact.toLowerCase());
  return index === -1 ? 0 : index;
}

export async function runStaticAnalysis(
  options: SlitherRunOptions,
): Promise<StaticAnalysisResult> {
  assertDetectorNames(options.detectors, "detector");
  assertDetectorNames(options.excludeDetectors, "detector");
  const target = resolveAnalysisTarget(options.projectPath, options.roots);
  const cwd = statSync(target).isDirectory() ? target : resolve(target, "..");

  const args = [
    target,
    "--json",
    "-",
    "--json-types",
    "detectors,console",
    "--fail-none",
    "--disable-color",
    "--exclude-dependencies",
  ];
  if (options.detectors?.length) {
    args.push("--detect", options.detectors.join(","));
  }
  if (options.excludeDetectors?.length) {
    args.push("--exclude", options.excludeDetectors.join(","));
  }

  const run = await runSlither(
    options.slitherPath,
    args,
    cwd,
    options.timeoutMs,
  );
  let parsed: Record<string, unknown>;
  try {
    parsed = parseJsonOutput(run.stdout);
  } catch {
    const detail = (run.stderr || run.stdout || "no output").slice(0, 800);
    return {
      ok: false,
      projectPath: target,
      findings: [],
      counts: {},
      truncated: false,
      error: `Slither could not analyze this project. Contracts must compile, and the Solidity version must match. ${detail}`,
      notes: [],
    };
  }

  if (parsed.success === false) {
    return {
      ok: false,
      projectPath: target,
      findings: [],
      counts: {},
      truncated: false,
      error: String(parsed.error ?? "Slither analysis failed"),
      notes: [
        "Slither needs a project that compiles, including installed dependencies and a matching solc version.",
      ],
    };
  }

  const results = (parsed.results ?? {}) as Record<string, unknown>;
  const rawFindings = Array.isArray(results.detectors) ? results.detectors : [];
  const minRank = options.minImpact ? impactRank(options.minImpact) : 0;
  const findings = rawFindings
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null,
    )
    .map(findingFrom)
    .filter((finding) => impactRank(finding.impact) >= minRank);

  const counts: Record<string, number> = {};
  for (const finding of findings) {
    const key = finding.impact || "Unknown";
    counts[key] = (counts[key] ?? 0) + 1;
  }

  const notes = [
    "These findings are leads from static analysis, not a finished audit.",
    "Dependency folders are excluded. Existing slither-disable comments and slither.db.json are honored by Slither.",
  ];

  const result: StaticAnalysisResult = {
    ok: true,
    projectPath: target,
    findings: findings.slice(0, MAX_FINDINGS),
    counts,
    truncated: findings.length > MAX_FINDINGS,
    notes,
  };

  if (options.printers?.length) {
    result.printers = await runPrinters(options, target, cwd);
  }
  return result;
}

const ALLOWED_PRINTERS = new Set([
  "inheritance",
  "human-summary",
  "contract-summary",
]);

async function runPrinters(
  options: SlitherRunOptions,
  target: string,
  cwd: string,
): Promise<unknown> {
  const printers = options.printers ?? [];
  for (const printer of printers) {
    if (!ALLOWED_PRINTERS.has(printer)) {
      throw new Error(
        `Unsupported printer "${printer}". Use inheritance, human-summary, or contract-summary.`,
      );
    }
  }
  const run = await runSlither(
    options.slitherPath,
    [
      target,
      "--print",
      printers.join(","),
      "--json",
      "-",
      "--json-types",
      "printers,console",
      "--fail-none",
      "--disable-color",
    ],
    cwd,
    options.timeoutMs,
  );
  try {
    const parsed = parseJsonOutput(run.stdout);
    const results = (parsed.results ?? {}) as Record<string, unknown>;
    return results.printers ?? parsed;
  } catch {
    return {
      error: (run.stderr || run.stdout || "Printer output was not JSON").slice(
        0,
        800,
      ),
    };
  }
}
