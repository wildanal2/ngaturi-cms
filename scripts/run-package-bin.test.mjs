import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { runPackageBin } from "./run-package-bin.mjs";

let temporary;
let root;

before(async () => {
  temporary = await mkdtemp(join(tmpdir(), "ngaturi-bin-"));
  root = join(temporary, "path with spaces & symbols");
  const add = async (name, manifest, source) => {
    const directory = join(root, "node_modules", name);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "package.json"), JSON.stringify(manifest));
    if (source) await writeFile(join(directory, "cli.cjs"), source);
  };
  await add(
    "tool",
    { bin: { tool: "cli.cjs" } },
    `const [file, code] = process.argv.slice(2);
     require("node:fs").writeFileSync(file, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
     process.exit(Number(code));`,
  );
  await add("single", { bin: "cli.cjs" }, "process.exit(0)");
  await add(
    "killed",
    { bin: "cli.cjs" },
    'process.kill(process.pid, "SIGKILL")',
  );
  await add("library", {});
});

after(() => rm(temporary, { recursive: true, force: true }));

test("passes arguments literally and runs in the project root", async () => {
  const output = join(root, "out.json");
  const args = [
    output,
    "0",
    "a b",
    '"quoted"',
    "& echo injected",
    "$(id)",
    "%PATH%",
  ];
  assert.equal(await runPackageBin(root, "tool", args), 0);
  const seen = JSON.parse(await readFile(output, "utf8"));
  assert.deepEqual(seen.args, args);
  assert.equal(seen.cwd, root);
});

test("propagates failing exit codes and signals", async () => {
  const output = join(root, "out.json");
  assert.equal(await runPackageBin(root, "tool", [output, "7"]), 7);
  assert.notEqual(await runPackageBin(root, "killed", []), 0);
});

test("supports a string bin field", async () => {
  assert.equal(await runPackageBin(root, "single", []), 0);
});

test("rejects when the package or its executable is missing", async () => {
  await assert.rejects(runPackageBin(root, "absent", []), { code: "ENOENT" });
  await assert.rejects(
    runPackageBin(root, "library", []),
    /no "library" executable/,
  );
});
