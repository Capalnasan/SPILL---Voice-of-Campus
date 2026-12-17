// Passenger startup file, installed inside the private .spill-runtime directory.
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync } = require("node:fs");
const { join } = require("node:path");

const runtime = "/home/rctcvope/public_html/vladcapa/.spill-runtime";
if (__dirname !== runtime || realpathSync(runtime) !== runtime) {
  throw new Error("Spill runtime is outside the authorized directory.");
}
const database = URL.parse(process.env.DATABASE_URL ?? "");
if (process.env.BETTER_AUTH_URL !== "https://vegasoftware.ro/vladcapa" ||
    database?.protocol !== "mysql:" || database.pathname !== "/rctcvope_spill" ||
    (process.env.BETTER_AUTH_SECRET?.length ?? 0) < 32 ||
    !process.env.RESEND_API_KEY || !process.env.SPILL_EMAIL_FROM) {
  throw new Error("Spill production environment is incomplete.");
}

function isFile(path) {
  return lstatSync(path).isFile();
}

const pointer = join(runtime, "current");
if (!isFile(pointer)) throw new Error("Invalid Spill release pointer.");
const release = readFileSync(pointer, "utf8").trim();
if (!/^[a-f0-9]{64}$/.test(release)) throw new Error("Invalid Spill release ID.");

const archive = join(runtime, `${release}.tar.gz`);
const extracted = join(runtime, release);
if (!existsSync(extracted)) {
  if (!isFile(archive) || createHash("sha256").update(readFileSync(archive)).digest("hex") !== release) {
    throw new Error("Spill release archive failed its integrity check.");
  }
  const stage = mkdtempSync(join(runtime, "extract-"));
  const result = spawnSync("tar", ["--extract", "--gzip", "--no-same-owner", "--no-same-permissions", "--file", archive, "--directory", stage], {
    stdio: "ignore",
    timeout: 60_000,
  });
  if (result.status !== 0) throw new Error("Cannot extract the Spill release.");
  try {
    renameSync(stage, extracted);
  } catch (error) {
    if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
  }
}

const server = join(extracted, "apps/web/server.js");
if (!lstatSync(extracted).isDirectory() || realpathSync(server) !== server || !isFile(server)) {
  throw new Error("Invalid Spill production entry point.");
}
process.env.SPILL_MODE = "live";
process.env.SPILL_MAILPIT = "0";
process.env.SPILL_RELEASE = release;
process.env.HOSTNAME = "127.0.0.1";
require(server);
