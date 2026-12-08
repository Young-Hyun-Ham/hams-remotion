import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const cli = join(
  dirname(require.resolve("@remotion/cli/package.json")),
  "remotion-cli.js",
);
const healthUrl = "http://127.0.0.1:8787/api/edits/health";
let api: ChildProcess | undefined;

async function apiReady() {
  try {
    const response = await fetch(healthUrl, {
      signal: AbortSignal.timeout(500),
    });
    return (
      response.ok &&
      ((await response.json()) as { service?: string }).service ===
        "hams-video-edits"
    );
  } catch {
    return false;
  }
}

process.on("exit", () => api?.kill());
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => process.exit(signal === "SIGINT" ? 130 : 143));
}

if (!(await apiReady())) {
  api = spawn(
    process.execPath,
    ["--env-file-if-exists=.env", "server/index.ts"],
    { stdio: "inherit" },
  );
  for (
    let attempt = 0;
    attempt < 40 && api.exitCode === null && !(await apiReady());
    attempt++
  ) {
    await delay(150);
  }
  if (!(await apiReady())) {
    console.error(
      "편집 API를 시작할 수 없습니다. 8787 포트와 기존 API 프로세스를 확인해 주세요.",
    );
    process.exit(1);
  }
}

const studio = spawn(
  process.execPath,
  [
    cli,
    "studio",
    "src/remotion/index.ts",
    "--port=3210",
    ...process.argv.slice(2),
  ],
  { stdio: "inherit" },
);
process.on("exit", () => studio.kill());
studio.once("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
studio.once("exit", (code) => process.exit(code ?? 1));
