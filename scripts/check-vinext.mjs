import { rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runPackageBin } from "./run-package-bin.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ignoredInput = join(root, ".agent-input");
const parkedInput = join(dirname(root), ".ngaturi-agent-input-vinext-check");
let parked = false;

try {
  try {
    await rename(ignoredInput, parkedInput);
    parked = true;
  } catch (error) {
    if (!(error && typeof error === "object" && error.code === "ENOENT")) {
      throw error;
    }
  }

  process.exitCode = await runPackageBin(root, "vinext", ["check"]);
} finally {
  if (parked) await rename(parkedInput, ignoredInput);
}
