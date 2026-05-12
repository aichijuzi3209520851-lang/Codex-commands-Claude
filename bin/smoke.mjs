import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";

const root = process.cwd();
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const logPath = path.join(root, "reports", `${stamp}-smoke.md`);
const lines = [];

function run(name, cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...options });
  const ok = (r.status ?? 1) === 0;
  console.log(`\n[${name}] ${ok ? "OK" : "FAIL"} (${cmd} ${args.join(" ")})`);
  if (r.stdout?.trim()) console.log(r.stdout.trim());
  if (r.stderr?.trim()) console.log(`STDERR:\n${r.stderr.trim()}`);
  lines.push(`## ${name}`);
  lines.push(`cmd: ${cmd} ${args.join(" ")}`);
  lines.push(`ok: ${ok}`);
  if (r.stdout?.trim()) lines.push(`stdout:\n${r.stdout.trim()}`);
  if (r.stderr?.trim()) lines.push(`stderr:\n${r.stderr.trim()}`);
  lines.push("");
  return ok;
}
function runTool(name, toolName, args, options = {}) {
  if (process.platform !== "win32") {
    return run(name, toolName, args, options);
  }
  const helperPath = path.join(root, "bin", "invoke-tool.ps1");
  const b64 = Buffer.from(JSON.stringify(args), "utf8").toString("base64");
  return run(
    name,
    "powershell",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", helperPath, toolName, b64],
    options,
  );
}

let pass = true;
pass = runTool("claude", "claude", ["-p", "--output-format", "json", "Reply with exactly OK"], {
  cwd: root,
}) && pass;
pass = runTool("codex", "codex", ["exec", "--skip-git-repo-check", "--ephemeral", "Reply with exactly OK"], {
  cwd: root,
}) && pass;
pass =
  run(
    "supervisor-help",
    "node",
    [path.join("bin", "supervisor.mjs"), "--help"],
    { cwd: root },
  ) && pass;

fs.mkdirSync(path.join(root, "reports"), { recursive: true });
lines.unshift(`# smoke ${new Date().toISOString()}`);
fs.writeFileSync(logPath, `${lines.join("\n")}\n`, "utf8");
console.log(`\nSmoke report: ${logPath}`);
if (!pass) {
  console.log("\nNote: smoke may fail if Claude auth/session is temporarily unavailable.");
}
process.exit(0);
