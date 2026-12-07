import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { pathToFileURL } from "url";

const DATASET_PATH = path.join(process.cwd(), "tests", "hr-eval-dataset.json");
const RESULTS_PATH = path.join(process.cwd(), "tests", "hr-eval-results.json");
const PDF_OUTPUT_PATH = path.join(process.cwd(), "tests", "hr-eval-dataset.pdf");

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Formats markdown-like chatbot answers (**bold**, *italics*, bullet points, line breaks)
 * into clean HTML for crisp PDF rendering.
 */
function formatAnswerHtml(rawText) {
  const escaped = escapeHtml(rawText || "");
  const lines = escaped.split(/\r?\n/);
  const htmlParts = [];
  let inList = false;

  const formatInline = (line) =>
    line
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.+?)\*/g, "<em>$1</em>");

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (inList) {
        htmlParts.push("</ul>");
        inList = false;
      }
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      if (!inList) {
        htmlParts.push('<ul class="ans-list">');
        inList = true;
      }
      const itemText = trimmed.replace(/^[-*•]\s+/, "");
      htmlParts.push(`<li>${formatInline(itemText)}</li>`);
    } else {
      if (inList) {
        htmlParts.push("</ul>");
        inList = false;
      }
      htmlParts.push(`<p class="ans-p">${formatInline(trimmed)}</p>`);
    }
  }

  if (inList) {
    htmlParts.push("</ul>");
  }

  return htmlParts.join("");
}

function getPolicyBadgeClass(policySource) {
  const s = String(policySource || "").toLowerCase();
  if (s.includes("general")) return "badge-general";
  if (s.includes("late")) return "badge-late";
  if (s.includes("exit")) return "badge-exit";
  if (s.includes("disciplinary")) return "badge-disc";
  if (s.includes("posh")) return "badge-posh";
  return "badge-general";
}

function getAccuracyClass(pct) {
  if (pct >= 90) return "acc-high";
  if (pct >= 75) return "acc-mid";
  return "acc-low";
}

function resolveBrowserExecutable() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    "Could not find Chrome or Edge executable for headless PDF generation."
  );
}

function buildHtml(evalReport) {
  const results = evalReport.results || [];
  const generatedDate = new Date().toISOString().slice(0, 10);

  const policyPills = Object.entries(evalReport.policyBreakdown || {})
    .map(
      ([policy, info]) =>
        `<span class="summary-pill ${getPolicyBadgeClass(policy)}"><strong>${escapeHtml(policy)}</strong>: ${info.count} cases · ${info.avgAccuracyPct}% avg</span>`
    )
    .join("");

  const rowsHtml = results
    .map((r) => {
      const topChunk = r.topChunks?.[0];
      const topChunkMeta = topChunk
        ? `${escapeHtml(topChunk.id)} (${Math.round(topChunk.score * 100)}%)`
        : "No chunk";
      const factSummary = `${r.matched_keywords?.length ?? 0}/${r.expected_keywords?.length ?? 0} facts`;

      return `
        <tr>
          <td class="col-id">#${r.id}</td>
          <td class="col-qtype">
            <span class="qtype-pill">${escapeHtml(r.query_type)}</span>
          </td>
          <td class="col-source">
            <span class="badge ${getPolicyBadgeClass(r.policy_source)}">${escapeHtml(r.policy_source)}</span>
            <div class="chunk-meta">Top: ${topChunkMeta}</div>
          </td>
          <td class="col-question">${escapeHtml(r.question)}</td>
          <td class="col-answer">${formatAnswerHtml(r.answer)}</td>
          <td class="col-acc">
            <div class="acc-badge ${getAccuracyClass(r.accuracyPct)}">${r.accuracyPct.toFixed(0)}%</div>
            <div class="acc-sub">${factSummary}</div>
            <div class="acc-sub">${r.retrievalMatched ? "RAG Hit" : "RAG Miss"}</div>
          </td>
        </tr>
      `;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>HR Policy RAG Chatbot — Live Evaluation Report</title>
<style>
  @page {
    size: A4 landscape;
    margin: 12mm 10mm 12mm 10mm;
  }
  * {
    box-sizing: border-box;
  }
  body {
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    color: #0f172a;
    background: #ffffff;
    margin: 0;
    padding: 0;
    font-size: 8.6pt;
    line-height: 1.38;
  }
  .header {
    border-bottom: 2.5px solid #0f1b3d;
    padding-bottom: 9px;
    margin-bottom: 10px;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 14px;
  }
  .title-block h1 {
    margin: 0 0 3px 0;
    font-size: 15.5pt;
    color: #0f1b3d;
    letter-spacing: -0.02em;
  }
  .title-block p {
    margin: 0;
    font-size: 8.3pt;
    color: #475569;
  }
  .meta-block {
    text-align: right;
    font-size: 8pt;
    color: #334155;
    white-space: nowrap;
  }
  .meta-block strong {
    color: #0f1b3d;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
    margin-bottom: 9px;
  }
  .kpi-card {
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 6px 10px;
  }
  .kpi-label {
    font-size: 7.2pt;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #64748b;
    font-weight: 600;
  }
  .kpi-value {
    font-size: 13pt;
    font-weight: 700;
    color: #0f1b3d;
    margin-top: 2px;
  }
  .kpi-value.kpi-green {
    color: #15803d;
  }
  .summary-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
  }
  .summary-pill {
    display: inline-block;
    padding: 2.5px 8px;
    border-radius: 999px;
    font-size: 7.4pt;
    border: 1px solid transparent;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  thead {
    display: table-header-group;
  }
  tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  th {
    background: #0f1b3d;
    color: #ffffff;
    text-align: left;
    font-size: 7.6pt;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 6px 7px;
    border: 1px solid #0f1b3d;
  }
  td {
    padding: 6px 7px;
    border: 1px solid #cbd5e1;
    vertical-align: top;
    word-wrap: break-word;
    overflow-wrap: break-word;
  }
  tbody tr:nth-child(even) {
    background: #f8fafc;
  }
  .col-id {
    width: 4%;
    font-weight: 700;
    color: #334155;
    text-align: center;
  }
  .col-qtype {
    width: 11%;
  }
  .col-source {
    width: 15%;
  }
  .col-question {
    width: 22%;
    font-weight: 500;
    color: #0f172a;
  }
  .col-answer {
    width: 39%;
    color: #1e293b;
  }
  .col-acc {
    width: 9%;
    text-align: center;
  }
  .qtype-pill {
    display: inline-block;
    background: #f1f5f9;
    color: #334155;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    padding: 2px 5px;
    font-size: 7.1pt;
    font-weight: 600;
  }
  .badge {
    display: inline-block;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 7.1pt;
    font-weight: 600;
    margin-bottom: 3px;
  }
  .badge-general {
    background: #dbeafe;
    color: #1e40af;
    border-color: #bfdbfe;
  }
  .badge-late {
    background: #fef3c7;
    color: #92400e;
    border-color: #fde68a;
  }
  .badge-exit {
    background: #ede9fe;
    color: #5b21b6;
    border-color: #ddd6fe;
  }
  .badge-disc {
    background: #fee2e2;
    color: #991b1b;
    border-color: #fecaca;
  }
  .badge-posh {
    background: #dcfce7;
    color: #166534;
    border-color: #bbf7d0;
  }
  .chunk-meta {
    font-size: 6.9pt;
    color: #64748b;
    font-family: Consolas, "Courier New", monospace;
  }
  .ans-p {
    margin: 0 0 3.5px 0;
  }
  .ans-p:last-child {
    margin-bottom: 0;
  }
  .ans-list {
    margin: 2px 0 4px 0;
    padding-left: 14px;
  }
  .ans-list li {
    margin-bottom: 2px;
  }
  .acc-badge {
    display: inline-block;
    font-size: 9.5pt;
    font-weight: 700;
    padding: 3px 7px;
    border-radius: 999px;
    margin-bottom: 3px;
  }
  .acc-high {
    background: #dcfce7;
    color: #15803d;
    border: 1px solid #86efac;
  }
  .acc-mid {
    background: #fef3c7;
    color: #b45309;
    border: 1px solid #fcd34d;
  }
  .acc-low {
    background: #fee2e2;
    color: #b91c1c;
    border: 1px solid #fca5a5;
  }
  .acc-sub {
    font-size: 6.8pt;
    color: #64748b;
    line-height: 1.25;
  }
  .footer {
    margin-top: 10px;
    padding-top: 6px;
    border-top: 1px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    font-size: 7.2pt;
    color: #64748b;
  }
</style>
</head>
<body>
  <div class="header">
    <div class="title-block">
      <h1>HR Policy RAG Chatbot — Ground-Truth Evaluation Report</h1>
      <p><strong>Archemist Business Consultancy Pvt. Ltd.</strong> &amp; <strong>Sarvatva EPC &amp; Turnkey Delivery</strong> · Effective 1st December 2026 · Model: <strong>${escapeHtml(evalReport.model)}</strong></p>
    </div>
    <div class="meta-block">
      <div><strong>Evaluated Cases:</strong> ${evalReport.totalCases} (Core 20 + Extended 11)</div>
      <div><strong>Exported:</strong> ${generatedDate} · <strong>Index:</strong> 54 Chunks (768-dim)</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card">
      <div class="kpi-label">Overall Mean Accuracy</div>
      <div class="kpi-value kpi-green">${evalReport.meanAccuracyPct}%</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Top-3 Policy Retrieval</div>
      <div class="kpi-value">${escapeHtml(evalReport.retrievalHitRate)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Intent Routing Accuracy</div>
      <div class="kpi-value">${escapeHtml(evalReport.intentAccuracyRate)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">100% Perfect Answers</div>
      <div class="kpi-value">${evalReport.perfectScoreCount}/${evalReport.totalCases}</div>
    </div>
  </div>

  <div class="summary-bar">
    ${policyPills}
  </div>

  <table>
    <thead>
      <tr>
        <th class="col-id">ID</th>
        <th class="col-qtype">Query Type</th>
        <th class="col-source">Source</th>
        <th class="col-question">Question</th>
        <th class="col-answer">Chatbot's Answer</th>
        <th class="col-acc">Accuracy %</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="footer">
    <span>Accuracy Formula: ${escapeHtml(evalReport.scoringFormula)}</span>
    <span>Generated from tests/hr-eval-dataset.json &amp; tests/hr-eval-results.json</span>
  </div>
</body>
</html>`;
}

function main() {
  if (!fs.existsSync(RESULTS_PATH)) {
    throw new Error(
      `Evaluation results not found at ${RESULTS_PATH}. Run "node scripts/run-hr-eval.js" first.`
    );
  }

  const evalReport = JSON.parse(fs.readFileSync(RESULTS_PATH, "utf-8"));
  if (!Array.isArray(evalReport?.results) || evalReport.results.length === 0) {
    throw new Error("tests/hr-eval-results.json contains no evaluation results.");
  }

  const browserPath = resolveBrowserExecutable();
  const tempHtmlPath = path.join(
    os.tmpdir(),
    `hr-eval-report-${Date.now()}.html`
  );

  try {
    fs.writeFileSync(tempHtmlPath, buildHtml(evalReport), "utf-8");
    const fileUrl = pathToFileURL(tempHtmlPath).href;

    execFileSync(
      browserPath,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--print-to-pdf-no-header",
        `--print-to-pdf=${PDF_OUTPUT_PATH}`,
        fileUrl,
      ],
      { stdio: "pipe" }
    );
  } finally {
    if (fs.existsSync(tempHtmlPath)) {
      fs.unlinkSync(tempHtmlPath);
    }
  }

  const stats = fs.statSync(PDF_OUTPUT_PATH);
  console.log(
    `Exported ${evalReport.results.length}-case live evaluation report (Mean Accuracy: ${evalReport.meanAccuracyPct}%) to ${PDF_OUTPUT_PATH} (${(stats.size / 1024).toFixed(1)} KB)`
  );
}

main();
