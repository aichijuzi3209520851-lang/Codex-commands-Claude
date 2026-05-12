import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();
const CONFIG_PATH = path.join(ROOT, "config", "supervisor.config.json");
const PROMPT_TEMPLATE_PATH = path.join(ROOT, "prompts", "delegate-template.txt");
const REPORTS_DIR = path.join(ROOT, "reports");

function nowStamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function parseCliArgs() {
  const raw = process.argv.slice(2);
  let projectOverride = null;
  let maxIterationsOverride = null;
  let showHelp = false;
  const taskParts = [];

  for (let i = 0; i < raw.length; i += 1) {
    const token = raw[i];
    if (token === "--help" || token === "-h") {
      showHelp = true;
      continue;
    }
    if (token === "--project" || token === "-P") {
      projectOverride = raw[i + 1] || null;
      i += 1;
      continue;
    }
    if (token === "--max-iterations" || token === "-N") {
      const n = Number(raw[i + 1]);
      if (Number.isFinite(n) && n > 0) {
        maxIterationsOverride = Math.floor(n);
      }
      i += 1;
      continue;
    }
    taskParts.push(token);
  }

  return {
    projectOverride,
    maxIterationsOverride,
    showHelp,
    task: taskParts.join(" ").trim(),
  };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    encoding: "utf8",
    ...options,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error ? String(result.error) : "",
  };
}
function runTool(toolName, args, options = {}) {
  if (process.platform !== "win32") {
    return run(toolName, args, options);
  }
  const helperPath = path.join(ROOT, "bin", "invoke-tool.ps1");
  const b64 = Buffer.from(JSON.stringify(args), "utf8").toString("base64");
  return run(
    "powershell",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", helperPath, toolName, b64],
    options,
  );
}

function runGit(projectPath, gitArgs) {
  return run("git", gitArgs, { cwd: projectPath });
}

function requireCleanOrDirtyGitRepo(projectPath) {
  const probe = runGit(projectPath, ["rev-parse", "--is-inside-work-tree"]);
  if (probe.status !== 0 || !probe.stdout.includes("true")) {
    throw new Error(`Not a git repo: ${projectPath}`);
  }
}

function changedFiles(projectPath) {
  const r = runGit(projectPath, ["status", "--short"]);
  if (r.status !== 0) return [];
  return r.stdout
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*[MADRCU\?]{1,2}\s+(.+)$/)?.[1]?.trim() || "")
    .filter(Boolean);
}

function buildClaudeArgs(config, prompt) {
  const args = ["-p", "--output-format", config.claude.outputFormat || "json"];
  if (config.claude.permissionMode) {
    args.push("--permission-mode", config.claude.permissionMode);
  }
  if (config.claude.model) {
    args.push("--model", config.claude.model);
  }
  args.push(prompt);
  if (Array.isArray(config.claude.extraArgs)) {
    args.push(...config.claude.extraArgs);
  }
  return args;
}

function parseClaudeResult(raw) {
  const text = (raw || "").trim();
  if (!text) return { ok: false, message: "Empty Claude output", raw };
  try {
    const line = text
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .find((s) => s.startsWith("{") && s.endsWith("}"));
    if (!line) {
      return { ok: false, message: "Claude output has no JSON object line", raw: text };
    }
    const obj = JSON.parse(line);
    return {
      ok: !obj.is_error,
      result: obj.result || "",
      modelUsage: obj.modelUsage || {},
      totalCostUsd: obj.total_cost_usd ?? null,
      raw: line,
    };
  } catch {
    return { ok: false, message: "Claude output not valid JSON", raw: text };
  }
}

function buildCodexReviewArgs(config, projectPath, reportPath) {
  const args = ["-C", projectPath, "exec", "review"];
  if (config.codex.reviewMode === "uncommitted") {
    args.push("--uncommitted");
  }
  if (config.codex.model) {
    args.push("--model", config.codex.model);
  }
  if (config.codex.jsonReviewOutput) {
    args.push("--json");
  }
  args.push("-o", reportPath);
  if (Array.isArray(config.codex.extraArgs)) {
    args.push(...config.codex.extraArgs);
  }
  return args;
}

function summarizeReview(lastMessage) {
  const text = (lastMessage || "").trim();
  if (!text) return { findingsCount: 999, severeHit: false };
  const lowered = text.toLowerCase();
  if (
    lowered.includes("no blocking issues found") ||
    lowered.includes("patch is correct") ||
    lowered.includes("no actionable correctness issue") ||
    lowered.includes("no discrete correctness issue") ||
    lowered.includes("no identifiable functional bug")
  ) {
    return { findingsCount: 0, severeHit: false };
  }
  const match = text.match(/\[p[0-3]\]/gi);
  if (match && match.length > 0) {
    return { findingsCount: match.length, severeHit: lowered.includes("critical") };
  }
  const countMatch = lowered.match(/\b(\d+)\s+(?:issue|issues|finding|findings)\b/);
  if (countMatch) {
    return { findingsCount: Number(countMatch[1]), severeHit: lowered.includes("critical") };
  }
  const findingsCount = 1;
  return { findingsCount, severeHit: lowered.includes("critical") };
}

function qualityPass(config, reviewText) {
  const gate = config.qualityGate || {};
  const maxFindings = gate.maxFindingsToPass ?? 0;
  const failWords = (gate.failOnKeywords || []).map((x) => x.toLowerCase());
  const summary = summarizeReview(reviewText);
  const lowered = (reviewText || "").toLowerCase();
  const hitKeyword = failWords.some((kw) => lowered.includes(kw));
  const pass = summary.findingsCount <= maxFindings && !summary.severeHit && !hitKeyword;
  return { pass, summary, hitKeyword };
}

function loadTaskArg() {
  const parsed = parseCliArgs();
  const cliTask = parsed.task;
  if (cliTask) return cliTask;
  const envTask = process.env.SUPERVISOR_TASK?.trim();
  if (envTask) return envTask;
  throw new Error("Missing task. Pass task text as CLI args or SUPERVISOR_TASK env.");
}

function makeDelegatePrompt(task, templatePath) {
  const template = fs.readFileSync(templatePath, "utf8");
  return template.replace("{{TASK}}", task);
}

function appendLog(lines, text) {
  lines.push(text);
}

function cleanClaudeEnv(envObj) {
  const out = {};
  for (const [k, v] of Object.entries(envObj || {})) {
    if (v == null) continue;
    const s = String(v).trim();
    if (!s) continue;
    if (s.includes("REPLACE_WITH_") || s.includes("YOUR_DEEPSEEK_KEY")) continue;
    out[k] = s;
  }
  return out;
}

function runQualityCommands(config, projectPath, lines) {
  for (const [name, cmd] of Object.entries(config.commands || {})) {
    if (!cmd || !cmd.trim()) continue;
    appendLog(lines, `\n# ${name}\n$ ${cmd}`);
    const r = run("powershell", ["-NoProfile", "-Command", cmd], { cwd: projectPath });
    appendLog(lines, r.stdout.trim());
    if (r.stderr.trim()) appendLog(lines, `STDERR:\n${r.stderr.trim()}`);
    appendLog(lines, `exit=${r.status}`);
  }
}

function main() {
  const cli = parseCliArgs();
  if (cli.showHelp) {
    console.log("Usage: node ./bin/supervisor.mjs [--project <path>] [--max-iterations <n>] <task>");
    console.log("Or set SUPERVISOR_TASK environment variable.");
    process.exit(0);
  }
  const task = loadTaskArg();
  const config = readJson(CONFIG_PATH);
  const projectPath = path.resolve(ROOT, cli.projectOverride || config.projectPath || ".");
  requireCleanOrDirtyGitRepo(projectPath);
  fs.mkdirSync(REPORTS_DIR, { recursive: true });

  const stamp = nowStamp();
  const loopLogPath = path.join(REPORTS_DIR, `${stamp}-loop.md`);
  const lines = [];
  appendLog(lines, `# Codex-Claude Supervisor Loop`);
  appendLog(lines, `Task: ${task}`);
  appendLog(lines, `Project: ${projectPath}`);
  appendLog(lines, `Started: ${new Date().toISOString()}`);

  let pass = false;
  let lastReviewText = "";
  let lastClaudeResult = "";

  const maxIterations = cli.maxIterationsOverride || config.maxIterations || 3;
  for (let i = 1; i <= maxIterations; i += 1) {
    appendLog(lines, `\n## Iteration ${i}`);
    const prompt = makeDelegatePrompt(task, PROMPT_TEMPLATE_PATH);
    const claudeArgs = buildClaudeArgs(config, prompt);
    const claudeEnv = { ...process.env, ...cleanClaudeEnv(config.claude.env || {}) };
    appendLog(lines, `Run Claude: ${config.claude.bin} ${claudeArgs.join(" ")}`);
    const claudeRun = runTool(config.claude.bin, claudeArgs, { cwd: projectPath, env: claudeEnv });
    if (claudeRun.stderr.trim()) {
      appendLog(lines, `Claude STDERR:\n${claudeRun.stderr.trim()}`);
    }

    const parsed = parseClaudeResult(claudeRun.stdout);
    if (!parsed.ok) {
      appendLog(lines, `Claude parse error: ${parsed.message || "unknown"}`);
      appendLog(lines, `Raw:\n${claudeRun.stdout}`);
      continue;
    }
    lastClaudeResult = parsed.result || "";
    appendLog(lines, `Claude result:\n${lastClaudeResult}`);
    if (parsed.totalCostUsd != null) {
      appendLog(lines, `Claude cost USD: ${parsed.totalCostUsd}`);
    }

    runQualityCommands(config, projectPath, lines);

    const reviewPath = path.join(REPORTS_DIR, `${stamp}-iter${i}-codex-review.txt`);
    const codexArgs = buildCodexReviewArgs(config, projectPath, reviewPath);
    appendLog(lines, `Run Codex review: ${config.codex.bin} ${codexArgs.join(" ")}`);
    const codexRun = runTool(config.codex.bin, codexArgs, { cwd: ROOT });
    if (codexRun.stderr.trim()) appendLog(lines, `Codex STDERR:\n${codexRun.stderr.trim()}`);
    if (codexRun.stdout.trim()) appendLog(lines, `Codex STDOUT:\n${codexRun.stdout.trim()}`);

    if (fs.existsSync(reviewPath)) {
      lastReviewText = fs.readFileSync(reviewPath, "utf8");
    } else {
      lastReviewText = codexRun.stdout || codexRun.stderr || "";
    }
    appendLog(lines, `Review output:\n${lastReviewText}`);

    const gate = qualityPass(config, lastReviewText);
    appendLog(
      lines,
      `Quality gate: pass=${gate.pass}, findings=${gate.summary.findingsCount}, severe=${gate.summary.severeHit}, keywordHit=${gate.hitKeyword}`,
    );

    const changed = changedFiles(projectPath);
    appendLog(lines, `Changed files now: ${changed.length ? changed.join(", ") : "(none)"}`);

    if (gate.pass) {
      pass = true;
      break;
    }
  }

  appendLog(lines, `\n## Final`);
  appendLog(lines, `Pass: ${pass}`);
  appendLog(lines, `Completed: ${new Date().toISOString()}`);
  if (lastClaudeResult) appendLog(lines, `Last Claude summary:\n${lastClaudeResult}`);
  if (lastReviewText) appendLog(lines, `Last Codex review:\n${lastReviewText}`);

  writeText(loopLogPath, `${lines.join("\n")}\n`);
  console.log(`Loop report: ${loopLogPath}`);
  console.log(`Result: ${pass ? "PASS" : "FAIL"}`);
  process.exit(pass ? 0 : 2);
}

main();
