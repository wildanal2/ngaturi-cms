import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Runs an installed package's JavaScript CLI with the current Node binary and
 * resolves with its exit code. `node_modules/.bin` entries are shell shims on
 * Windows, which spawn() cannot start without a shell; running the script
 * behind them works the same on every platform and keeps arguments literal.
 */
export async function runPackageBin(root, name, args, options = {}) {
  const packageRoot = join(root, "node_modules", name);
  const manifest = JSON.parse(
    await readFile(join(packageRoot, "package.json"), "utf8"),
  );
  const script =
    typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.[name];
  if (!script) throw new Error(`Package ${name} has no "${name}" executable`);

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [join(packageRoot, script), ...args],
      { cwd: root, stdio: "inherit", ...options },
    );
    child.once("error", reject);
    // A signal leaves no exit code; report it as a failure.
    child.once("exit", (code) => resolve(code ?? 1));
  });
}
