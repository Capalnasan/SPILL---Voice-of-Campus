import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";

const target = new URL("../.env.local", import.meta.url);
const example = await readFile(new URL("../../../.env.example", import.meta.url), "utf8");
const secret = randomBytes(32).toString("base64url");
try {
  await writeFile(target, example.replace(/^BETTER_AUTH_SECRET=$/m, `BETTER_AUTH_SECRET=${secret}`), { flag: "wx" });
  console.log("Created the local Spill configuration.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log("Using the existing local Spill configuration.");
}

const local = parseEnv(await readFile(target, "utf8"));
const port = Number(process.env.SPILL_OLLAMA_PORT || local.SPILL_OLLAMA_PORT || 11434);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Set SPILL_OLLAMA_PORT to a valid port.");
const address = `127.0.0.1:${port}`;
const isOllamaReady = () => fetch(`http://${address}/api/tags`, {
  signal: AbortSignal.timeout(1000), redirect: "error",
}).then((response) => response.ok).catch(() => false);

if (!(await isOllamaReady())) {
  const windowsExecutable = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe");
  const executable = process.platform === "win32" && windowsExecutable && existsSync(windowsExecutable)
    ? windowsExecutable
    : "ollama";
  const cpuOnly = (process.env.SPILL_OLLAMA_CPU_ONLY ?? local.SPILL_OLLAMA_CPU_ONLY) === "1";
  const server = spawn(executable, ["serve"], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    env: { ...process.env, OLLAMA_HOST: address, OLLAMA_NO_CLOUD: "1",
      ...(cpuOnly && { CUDA_VISIBLE_DEVICES: "-1", GGML_VK_VISIBLE_DEVICES: "-1", OLLAMA_VULKAN: "0" }) },
  });
  let failed = false;
  server.once("error", () => { failed = true; });
  server.unref();
  for (let attempt = 0; attempt < 20 && !failed; attempt++) {
    if (await isOllamaReady()) break;
    if (server.exitCode !== null) break;
    await delay(250);
  }
  if (!(await isOllamaReady())) console.warn("Ollama is unavailable. See the README for local moderation setup.");
}
