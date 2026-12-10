import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import dotenv from "dotenv";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const DEFAULT_MIN_ACCURACY = 95.0;
const POLICY_RESULTS_PATH = path.join(
  process.cwd(),
  "data",
  "policy-test-results.json"
);
const HR_EVAL_RESULTS_PATH = path.join(
  process.cwd(),
  "tests",
  "hr-eval-results.json"
);

function parseArgs(argv) {
  const options = {
    fast: false,
    withPdf: false,
    offline: false,
    keepGoing: false,
    minAccuracy: DEFAULT_MIN_ACCURACY,
    help: false,
  };

  for (const arg of argv) {
    if (arg === "--fast") {
      options.fast = true;
    } else if (arg === "--with-pdf") {
      options.withPdf = true;
    } else if (arg === "--offline") {
      options.offline = true;
    } else if (arg === "--keep-going") {
      options.keepGoing = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg.startsWith("--min-accuracy=")) {
      const raw = Number(arg.split("=")[1]);
      if (!Number.isFinite(raw) || raw < 0 || raw > 100) {
        throw new Error(
          `Invalid --min-accuracy value "${arg}". Expected a number between 0 and 100.`
        );
      }
      options.minAccuracy = raw;
    } else {
      throw new Error(`Unknown flag "${arg}". Run with --help for usage.`);
    }
  }

  return options;
}

function printHelp() {
  console.log(`
Agile Quality Gate Runner — HR Policy RAG Chatbot (Rohit AI)

Usage:
  node scripts/verify-all.js [options]

Modes:
  (default)            Full Sprint Definition-of-Done gate:
                       guardrails + abbreviations + out-of-scope + metadata-filter
                       + 11-case live suite + 31-case live eval (>= 95%) + next build
  --fast               Inner-loop Agile check (4 core verification scripts, no LLM chat)
  --with-pdf           Full gate + export formatted HR sign-off PDF (tests/hr-eval-dataset.pdf)
  --offline            Zero-API sanity check (artifact integrity + guardrails + next build)

Options:
  --min-accuracy=<n>   Minimum required 31-case live eval accuracy % (default: 95)
  --keep-going         Continue running remaining stages after a failure
  -h, --help           Show this help message
`);
}

function verifyOfflineArtifacts() {
  const requiredFiles = [
    {
      rel: "data/vector-store.json",
      validate: (parsed) => {
        const chunks = Array.isArray(parsed) ? parsed : parsed?.chunks;
        if (!Array.isArray(chunks) || chunks.length < 30) {
          throw new Error(`Expected >= 30 chunks, got ${chunks?.length ?? 0}`);
        }
        return `${chunks.length} chunks`;
      },
    },
    {
      rel: "data/intent-model.json",
      validate: (parsed) => {
        if (!parsed || typeof parsed !== "object" || !parsed.classifier) {
          throw new Error("Missing serialized classifier payload");
        }
        return "serialized BayesClassifier OK";
      },
    },
    {
      rel: "data/abbreviations.json",
      validate: (parsed) => {
        const mw = Object.keys(parsed?.multiWord || {}).length;
        const sw = Object.keys(parsed?.singleWord || {}).length;
        if (mw + sw < 100) {
          throw new Error(`Expected >= 100 abbreviations, got ${mw + sw}`);
        }
        return `${mw + sw} entries (${mw} multi + ${sw} single)`;
      },
    },
  ];

  const details = [];
  for (const item of requiredFiles) {
    const abs = path.join(process.cwd(), item.rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing required artifact: ${item.rel}`);
    }
    const parsed = JSON.parse(fs.readFileSync(abs, "utf-8"));
    details.push(`${path.basename(item.rel)}: ${item.validate(parsed)}`);
  }
  console.log("Artifact Integrity Check:", details.join(" | "));
  return details.join("; ");
}

function runCommandStep(step) {
  const startedAt = performance.now();
  console.log(`\n${"=".repeat(74)}`);
  console.log(`[GATE] ${step.label}`);
  console.log(`${"=".repeat(74)}`);

  if (step.fn) {
    try {
      const note = step.fn();
      return {
        id: step.id,
        label: step.label,
        status: "PASS",
        durationSec: (performance.now() - startedAt) / 1000,
        note: note || "OK",
      };
    } catch (err) {
      console.error(`ERROR in ${step.label}:`, err.message || err);
      return {
        id: step.id,
        label: step.label,
        status: "FAIL",
        durationSec: (performance.now() - startedAt) / 1000,
        note: err.message || "Failed",
      };
    }
  }

  const res = spawnSync(step.cmd, step.args, {
    stdio: "inherit",
    shell: Boolean(step.shell),
    env: process.env,
  });

  const durationSec = (performance.now() - startedAt) / 1000;

  if (res.error) {
    console.error(`Failed to launch "${step.cmd}":`, res.error.message);
    return {
      id: step.id,
      label: step.label,
      status: "FAIL",
      durationSec,
      note: res.error.message,
    };
  }

  if (res.status !== 0) {
    return {
      id: step.id,
      label: step.label,
      status: "FAIL",
      durationSec,
      note: `Exited with code ${res.status}`,
    };
  }

  if (step.postCheck) {
    try {
      const note = step.postCheck();
      return {
        id: step.id,
        label: step.label,
        status: "PASS",
        durationSec,
        note,
      };
    } catch (err) {
      console.error(`GATE CHECK FAILED (${step.label}): ${err.message}`);
      return {
        id: step.id,
        label: step.label,
        status: "FAIL",
        durationSec,
        note: err.message,
      };
    }
  }

  return {
    id: step.id,
    label: step.label,
    status: "PASS",
    durationSec,
    note: "OK",
  };
}

function buildSteps(options) {
  const nodeBin = process.execPath;

  if (options.offline) {
    return [
      {
        id: "artifacts",
        label: "Offline Data Artifact Integrity",
        fn: verifyOfflineArtifacts,
      },
      {
        id: "guardrails",
        label: "Guardrails & PII Redaction",
        cmd: nodeBin,
        args: ["scripts/test-guardrails.js"],
      },
      {
        id: "next-build",
        label: "Next.js Production Build",
        cmd: "npm",
        args: ["run", "build"],
        shell: process.platform === "win32",
      },
    ];
  }

  const fastSteps = [
    {
      id: "guardrails",
      label: "Guardrails & PII Redaction",
      cmd: nodeBin,
      args: ["scripts/test-guardrails.js"],
    },
    {
      id: "abbreviations",
      label: "Abbreviations & Idempotency",
      cmd: nodeBin,
      args: ["scripts/verify-abbreviations.js"],
    },
    {
      id: "out-of-scope",
      label: "Out-of-Scope & 0/29 HR FP",
      cmd: nodeBin,
      args: ["scripts/verify-out-of-scope.js"],
    },
    {
      id: "metadata-filter",
      label: "Metadata Schema & Tables",
      cmd: nodeBin,
      args: ["scripts/verify-metadata-filter.js"],
    },
  ];

  if (options.fast) {
    return fastSteps;
  }

  const fullSteps = [
    ...fastSteps,
    {
      id: "policy-suite",
      label: "11-Case Live Policy Suite",
      cmd: nodeBin,
      args: ["scripts/run-policy-test-suite.js"],
      postCheck: () => {
        if (!fs.existsSync(POLICY_RESULTS_PATH)) return "Completed";
        const report = JSON.parse(
          fs.readFileSync(POLICY_RESULTS_PATH, "utf-8")
        );
        if (report.failed > 0) {
          throw new Error(
            `${report.passed}/${report.totalCases} passed (${report.failed} failed)`
          );
        }
        return `${report.passed}/${report.totalCases} (${report.passRate})`;
      },
    },
    {
      id: "hr-eval",
      label: `31-Case Live HR Eval (>= ${options.minAccuracy}%)`,
      cmd: nodeBin,
      args: ["scripts/run-hr-eval.js"],
      postCheck: () => {
        if (!fs.existsSync(HR_EVAL_RESULTS_PATH)) {
          throw new Error("Missing tests/hr-eval-results.json after eval run");
        }
        const report = JSON.parse(
          fs.readFileSync(HR_EVAL_RESULTS_PATH, "utf-8")
        );
        const accuracy = Number(report.meanAccuracyPct);
        if (!Number.isFinite(accuracy)) {
          throw new Error("Invalid meanAccuracyPct in tests/hr-eval-results.json");
        }
        if (accuracy < options.minAccuracy) {
          throw new Error(
            `Accuracy ${accuracy.toFixed(1)}% is below required gate ${options.minAccuracy.toFixed(1)}%`
          );
        }
        return `${accuracy.toFixed(1)}% >= ${options.minAccuracy.toFixed(1)}% (${report.perfectScoreCount}/${report.totalCases} @ 100%)`;
      },
    },
    {
      id: "next-build",
      label: "Next.js Production Build",
      cmd: "npm",
      args: ["run", "build"],
      shell: process.platform === "win32",
    },
  ];

  if (options.withPdf) {
    fullSteps.push({
      id: "export-pdf",
      label: "Export HR Sign-Off Eval PDF",
      cmd: nodeBin,
      args: ["scripts/export-eval-pdf.js"],
    });
  }

  return fullSteps;
}

function printScorecard(modeLabel, results, totalDurationSec) {
  const passedCount = results.filter((r) => r.status === "PASS").length;
  const failedCount = results.filter((r) => r.status === "FAIL").length;
  const skippedCount = results.filter((r) => r.status === "SKIP").length;

  console.log(`\n${"=".repeat(84)}`);
  console.log(`AGILE QUALITY GATE SCORECARD — ${modeLabel}`);
  console.log(`${"=".repeat(84)}`);
  console.log(
    `${"STAGE".padEnd(36)} ${"STATUS".padEnd(8)} ${"TIME".padEnd(8)} DETAILS`
  );
  console.log(`${"-".repeat(84)}`);

  for (const r of results) {
    const timeStr =
      r.status === "SKIP" ? "—" : `${r.durationSec.toFixed(1)}s`;
    console.log(
      `${r.label.slice(0, 35).padEnd(36)} ${r.status.padEnd(8)} ${timeStr.padEnd(8)} ${r.note}`
    );
  }

  console.log(`${"-".repeat(84)}`);
  console.log(
    `RESULT: ${failedCount === 0 ? "PASS" : "FAIL"} | Passed: ${passedCount} | Failed: ${failedCount} | Skipped: ${skippedCount} | Total: ${totalDurationSec.toFixed(1)}s`
  );
  console.log(`${"=".repeat(84)}\n`);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    process.exit(0);
  }

  const modeLabel = options.offline
    ? "OFFLINE SANITY"
    : options.fast
      ? "FAST INNER-LOOP"
      : options.withPdf
        ? "FULL RELEASE + HR PDF"
        : "FULL SPRINT GATE";

  if (!options.offline && !process.env.GEMINI_API_KEY) {
    console.error(
      "ERROR: GEMINI_API_KEY is missing from environment / .env.local.\n" +
        "Set GEMINI_API_KEY to run live embedding/LLM checks, or run with --offline for zero-API checks."
    );
    process.exit(1);
  }

  const steps = buildSteps(options);
  const results = [];
  const suiteStart = performance.now();
  let aborted = false;

  for (const step of steps) {
    if (aborted) {
      results.push({
        id: step.id,
        label: step.label,
        status: "SKIP",
        durationSec: 0,
        note: "Skipped after earlier failure (use --keep-going to run all)",
      });
      continue;
    }

    const res = runCommandStep(step);
    results.push(res);

    if (res.status === "FAIL" && !options.keepGoing) {
      aborted = true;
    }
  }

  const totalDurationSec = (performance.now() - suiteStart) / 1000;
  printScorecard(modeLabel, results, totalDurationSec);

  const anyFailed = results.some((r) => r.status === "FAIL");
  process.exit(anyFailed ? 1 : 0);
}

try {
  main();
} catch (err) {
  console.error("Quality gate error:", err.message || err);
  process.exit(1);
}
