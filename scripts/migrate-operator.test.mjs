// Runs the real operator bundle against a disposable TLS PostgreSQL container.
// Requires Docker, openssl and a committed tree (the bundle reads SQL from HEAD).
// Never reads .env files and never connects to a non-loopback host.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

const IMAGE = process.env.MIGRATION_TEST_IMAGE ?? "postgres:16-alpine";
const PASSWORD = `pw-${randomUUID()}`;
const SERVERNAME = "localhost.localdomain";
const work = mkdtempSync(join(tmpdir(), "ngaturi-migration-test-"));
const bundle = join(work, "bundle");
const sqlDir = join(bundle, "sql");
const containers = [];
let port;
let plainPort;
let journal;

const run = (file, args) =>
  execFileSync(file, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const docker = (...args) => run("docker", args);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value));

function certificate(name) {
  const dir = join(work, name);
  mkdirSync(dir);
  writeFileSync(
    join(dir, "openssl.cnf"),
    `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=${SERVERNAME}\n[v3]\nsubjectAltName=DNS:${SERVERNAME}\nbasicConstraints=critical,CA:TRUE\n`,
  );
  run("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "2",
    "-config",
    join(dir, "openssl.cnf"),
    "-keyout",
    join(dir, "server.key"),
    "-out",
    join(dir, "server.crt"),
  ]);
  return dir;
}

async function startPostgres(tlsDir) {
  const name = `ngaturi-migration-test-${randomUUID().slice(0, 12)}`;
  const ssl = tlsDir
    ? "chown postgres /tls/server.key && chmod 600 /tls/server.key && exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tls/server.crt -c ssl_key_file=/tls/server.key"
    : "exec docker-entrypoint.sh postgres";
  docker(
    "create",
    "--name",
    name,
    "--label",
    "ngaturi.migration-test=true",
    "-e",
    `POSTGRES_PASSWORD=${PASSWORD}`,
    "-p",
    "127.0.0.1::5432",
    "--tmpfs",
    "/var/lib/postgresql/data:rw",
    "--entrypoint",
    "sh",
    IMAGE,
    "-c",
    ssl,
  );
  containers.push(name);
  if (tlsDir) docker("cp", tlsDir, `${name}:/tls`);
  docker("start", name);
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      // TCP only: the image's init phase listens on the socket, not on TCP.
      docker("exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres");
      return Number(/:(\d+)$/.exec(docker("port", name, "5432/tcp"))[1]);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error("Disposable PostgreSQL did not become ready");
}

const connect = (database) =>
  postgres({
    host: "127.0.0.1",
    port,
    database,
    username: "postgres",
    password: PASSWORD,
    max: 1,
    ssl: {
      ca: readFileSync(join(work, "tls/server.crt")),
      servername: SERVERNAME,
    },
    onnotice: () => {},
  });

async function withDb(database, work) {
  const client = connect(database);
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function createDatabase() {
  const name = `t_${randomUUID().replaceAll("-", "")}`;
  await withDb("postgres", (c) => c.unsafe(`create database ${name}`));
  return name;
}

const urlFor = (database, onPort = port) =>
  `postgresql://postgres:${PASSWORD}@127.0.0.1:${onPort}/${database}`;

/** Runs the operator exactly as the job does; asserts output has no secrets. */
async function operator(args, env = {}) {
  const child = spawn(
    process.execPath,
    [join(bundle, "migrate.mjs"), ...args],
    {
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        MIGRATIONS_DIR: sqlDir,
        NODE_EXTRA_CA_CERTS: join(work, "tls/server.crt"),
        DATABASE_TLS_SERVERNAME: SERVERNAME,
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const code = await new Promise((resolve) => child.once("close", resolve));
  assert(!output.includes(PASSWORD), "Operator output leaked the password");
  assert(!output.includes("postgresql://"), "Operator output leaked the URL");
  const lines = output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
  return { code, output, result: Object.assign({}, ...lines) };
}

async function applyTo(database, args = [], env = {}) {
  const url = urlFor(database);
  return operator(["--apply", ...args], {
    DATABASE_URL: url,
    MIGRATION_TARGET_SHA256: sha256(`127.0.0.1:${port}/${database}`),
    ...env,
  });
}

/** Copy of the bundle SQL that a test may truncate or damage. */
function sqlCopy(change) {
  const dir = mkdtempSync(join(work, "sql-"));
  cpSync(sqlDir, dir, { recursive: true });
  const files = {
    journal: readJson(join(dir, "meta/_journal.json")),
    schema: readJson(join(dir, "expected-schema.json")),
  };
  change(files, dir);
  writeJson(join(dir, "meta/_journal.json"), files.journal);
  writeJson(join(dir, "expected-schema.json"), files.schema);
  return dir;
}

/** The schema that v1.2.2 runs on: everything before 0010. */
const v122Sql = () =>
  sqlCopy(({ journal, schema }) => {
    journal.entries = journal.entries.filter((e) => e.idx < 10);
    schema.tables.invitations = schema.tables.invitations.filter(
      (c) => c !== "subdomain_activated_at",
    );
    schema.enums.purchase_kind = schema.enums.purchase_kind.filter(
      (v) => v !== "invitation_subdomain",
    );
  });

const appliedCount = (database) =>
  withDb(database, async (c) => {
    const [{ exists }] =
      await c`select to_regclass('drizzle.__drizzle_migrations') is not null as exists`;
    if (!exists) return 0;
    const [{ count }] =
      await c`select count(*)::integer as count from drizzle.__drizzle_migrations`;
    return count;
  });

before(async () => {
  run(process.execPath, ["scripts/build-migration-bundle.mjs", bundle]);
  journal = readJson(join(sqlDir, "meta/_journal.json"));
  certificate("other");
  port = await startPostgres(certificate("tls"));
  plainPort = await startPostgres();
});

after(() => {
  for (const name of containers) docker("rm", "-f", name);
  rmSync(work, { recursive: true, force: true });
});

test("identifies Neon and self-hosted targets offline", async () => {
  const fingerprint = (url, env) =>
    operator(["--fingerprint"], { DATABASE_URL: url, ...env });
  const neon = await fingerprint(
    `postgresql://u:${PASSWORD}@ep-test-1.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`,
    { DATABASE_TLS_SERVERNAME: "" },
  );
  assert.equal(neon.code, 0);
  // Same value as earlier operator versions: sha256(hostname + pathname).
  assert.deepEqual(neon.result, {
    provider: "neon",
    targetFingerprint: sha256("ep-test-1.ap-southeast-1.aws.neon.tech/neondb"),
  });
  const hosted = `postgresql://u:${PASSWORD}@db.example.com:5432/ngaturi_cms`;
  const expected = sha256("db.example.com/ngaturi_cms");
  for (const url of [hosted, hosted.replace(":5432", "")]) {
    const { result } = await fingerprint(url);
    assert.deepEqual(result, {
      provider: "postgresql",
      targetFingerprint: expected,
    });
  }
  const other = await fingerprint(hosted.replace(":5432", ":5433"));
  assert.notEqual(other.result.targetFingerprint, expected);
});

test("rejects invalid targets before connecting", async () => {
  const cases = [
    ["", /Valid DATABASE_URL/],
    [`https://u:${PASSWORD}@db.example.com/app`, /PostgreSQL DATABASE_URL/],
    [`postgresql://u:${PASSWORD}@db.example.com`, /name the database/],
    [`postgresql://u:${PASSWORD}@db.example.com/`, /name the database/],
    ["postgresql://db.example.com/app", /user and password/],
    ["postgresql://u@db.example.com/app", /user and password/],
    [`postgresql://u:${PASSWORD}@a.example,b.example/app`, /one database host/],
    [
      `postgresql://u:${PASSWORD}@ep-a-pooler.x.neon.tech/app`,
      /Direct endpoint/,
    ],
    [
      `postgresql://u:${PASSWORD}@EP-A-POOLER.x.NEON.tech/app`,
      /Direct endpoint/,
    ],
  ];
  for (const [url, reason] of cases) {
    const { code, result } = await operator([], { DATABASE_URL: url });
    assert.equal(code, 1, url);
    assert.equal(result.phase, "configuration", url);
    assert.match(result.reason, reason);
  }
  const ip = await operator([], {
    DATABASE_URL: urlFor("postgres"),
    DATABASE_TLS_SERVERNAME: " ",
  });
  assert.match(ip.result.reason, /DATABASE_TLS_SERVERNAME/);
  const flag = await operator(["--force"], {
    DATABASE_URL: urlFor("postgres"),
  });
  assert.match(flag.result.reason, /Unknown migration argument/);
});

test("refuses to apply without the exact target fingerprint", async () => {
  const database = await createDatabase();
  const other = await createDatabase();
  for (const confirmation of [
    undefined,
    "",
    "0".repeat(64),
    sha256(`127.0.0.1:${port}/${other}`),
    sha256(`127.0.0.1/${database}`), // right name, wrong port
  ]) {
    const { code, result } = await applyTo(database, [], {
      MIGRATION_TARGET_SHA256: confirmation,
    });
    assert.equal(code, 1);
    assert.equal(result.phase, "configuration");
    assert.match(result.reason, /target confirmation required/);
  }
  assert.equal(await appliedCount(database), 0);
});

test("never accepts unverified TLS or plaintext", async () => {
  const database = await createDatabase();
  const cases = [
    [{ NODE_EXTRA_CA_CERTS: "" }, "DEPTH_ZERO_SELF_SIGNED_CERT"],
    [
      { NODE_EXTRA_CA_CERTS: join(work, "other/server.crt") },
      "DEPTH_ZERO_SELF_SIGNED_CERT",
    ],
    [
      { DATABASE_TLS_SERVERNAME: "db.example.com" },
      "ERR_TLS_CERT_ALTNAME_INVALID",
    ],
    [
      { NODE_EXTRA_CA_CERTS: "", NODE_TLS_REJECT_UNAUTHORIZED: "0" },
      "DEPTH_ZERO_SELF_SIGNED_CERT",
    ],
    [
      { NODE_EXTRA_CA_CERTS: "", PGSSL: "prefer", PGSSLMODE: "disable" },
      "DEPTH_ZERO_SELF_SIGNED_CERT",
    ],
    [
      {
        NODE_EXTRA_CA_CERTS: "",
        DATABASE_URL: `${urlFor(database)}?sslmode=disable&ssl=false`,
      },
      "DEPTH_ZERO_SELF_SIGNED_CERT",
    ],
  ];
  for (const [env, expected] of cases) {
    const { code, result, output } = await applyTo(database, [], env);
    assert.equal(code, 1);
    assert.equal(result.phase, "connect");
    assert.equal(result.code, expected);
    assert(!output.includes('"tls":"verified"'));
  }
  const plain = await operator([], {
    DATABASE_URL: `${urlFor("postgres", plainPort)}?sslmode=disable`,
  });
  assert.equal(plain.code, 1);
  assert.equal(plain.result.phase, "connect");
  assert.equal(await appliedCount(database), 0);
});

test("provisions an empty database and is idempotent", async () => {
  const database = await createDatabase();
  const inspect = await operator([], { DATABASE_URL: urlFor(database) });
  assert.equal(inspect.code, 0, inspect.output);
  assert.equal(inspect.result.pending, journal.entries.length);
  assert.equal(await appliedCount(database), 0, "inspect must not write");

  const first = await applyTo(database, ["--require-empty"]);
  assert.equal(first.code, 0, first.output);
  assert.equal(first.result.result, "PASS");
  assert.equal(await appliedCount(database), journal.entries.length);

  const again = await applyTo(database);
  assert.equal(again.code, 0, again.output);
  assert.equal(again.result.pending, 0);
  assert.equal(await appliedCount(database), journal.entries.length);

  const verify = await operator([], { DATABASE_URL: urlFor(database) });
  assert.equal(verify.result.schema, "verified");
  const notEmpty = await applyTo(database, ["--require-empty"]);
  assert.match(notEmpty.result.reason, /requires an empty database/);
});

test("upgrades a populated v1.2.2 database without touching its data", async () => {
  const database = await createDatabase();
  // Existing databases carry a journal written by Drizzle itself.
  await withDb(database, (c) =>
    migrate(drizzle(c), { migrationsFolder: v122Sql() }),
  );
  assert.equal(await appliedCount(database), 10);

  const snapshot = (c) => c`
    select
      (select jsonb_agg(to_jsonb(u) order by id) from users u) as users,
      (select jsonb_agg(to_jsonb(a) order by id) from accounts a) as accounts,
      (select jsonb_agg(to_jsonb(i) - 'subdomain_activated_at' order by id) from invitations i) as invitations,
      (select jsonb_agg(to_jsonb(p) order by id) from payments p) as payments,
      (select jsonb_agg(to_jsonb(q) order by q.user_id) from user_profiles q) as profiles`;
  const beforeData = await withDb(database, async (c) => {
    await c`insert into users (id, name, email) values ('u1', 'A', 'a@example.invalid'), ('u2', 'B', 'b@example.invalid')`;
    await c`insert into accounts (id, account_id, provider_id, user_id, issuer) values ('a1', 'g1', 'google', 'u1', 'https://accounts.google.com'), ('a2', 'g2', 'google', 'u2', null)`;
    await c`insert into user_profiles (user_id, invitation_quota_bonus) values ('u1', 3)`;
    const [paid] =
      await c`insert into invitations (user_id, slug, is_paid, paid_at, status) values ('u1', 'paid-one', true, now(), 'published') returning id`;
    await c`insert into invitations (user_id, slug) values ('u2', 'free-one')`;
    await c`insert into payments (user_id, invitation_id, provider, provider_order_id, amount, currency, status, kind, plan_tier) values
      ('u1', ${paid.id}, 'sumopod', 'NG-1', '49000.00', 'IDR', 'paid', 'invitation_unlock', 'basic'),
      ('u1', ${paid.id}, 'doku', 'NG-2', '49000.00', 'IDR', 'pending', 'invitation_unlock', 'premium')`;
    return snapshot(c);
  });

  const inspect = await operator([], { DATABASE_URL: urlFor(database) });
  assert.equal(inspect.result.applied, 10);
  assert.equal(inspect.result.pending, 1);

  const upgraded = await applyTo(database);
  assert.equal(upgraded.code, 0, upgraded.output);
  await withDb(database, async (c) => {
    // Drizzle must agree that nothing is pending in the operator's journal.
    await migrate(drizzle(c), { migrationsFolder: sqlDir });
    assert.equal(await appliedCount(database), journal.entries.length);
    assert.deepEqual([...(await snapshot(c))], [...beforeData]);
    const [column] =
      await c`select data_type, is_nullable, column_default from information_schema.columns where table_name = 'invitations' and column_name = 'subdomain_activated_at'`;
    assert.deepEqual(
      { ...column },
      {
        data_type: "timestamp without time zone",
        is_nullable: "YES",
        column_default: null,
      },
    );
    const [{ activated }] =
      await c`select count(subdomain_activated_at)::integer as activated from invitations`;
    assert.equal(activated, 0, "0010 must not grant the add-on");
    // Writes shaped like v1.2.2, which does not know the new column.
    await c`insert into invitations (user_id, slug) values ('u2', 'after-rollback')`;
    await c`insert into accounts (id, account_id, provider_id, user_id) values ('a3', 'g3', 'google', 'u2')`;
  });
});

test("0010 is strictly additive", () => {
  const statements = readFileSync(
    join(sqlDir, "0010_invitation_subdomain_addon.sql"),
    "utf8",
  )
    .replace(/^--.*$/gm, "")
    .split("--> statement-breakpoint")
    .map((s) => s.trim());
  assert.deepEqual(statements, [
    `ALTER TYPE "public"."purchase_kind" ADD VALUE IF NOT EXISTS 'invitation_subdomain';`,
    `ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "subdomain_activated_at" timestamp;`,
  ]);
});

test("rejects a journal that does not match the bundle", async () => {
  const database = await createDatabase();
  const base = await applyTo(database, [], { MIGRATIONS_DIR: v122Sql() });
  assert.equal(base.code, 0, base.output);
  const newest = "(select max(id) from drizzle.__drizzle_migrations)";
  const attempt = async (reason) => {
    for (const result of [
      await operator([], { DATABASE_URL: urlFor(database) }),
      await applyTo(database),
    ]) {
      assert.equal(result.code, 1);
      assert.equal(result.result.phase, "inspect");
      assert.match(result.result.reason, reason);
    }
  };
  await withDb(database, async (c) => {
    const [{ hash }] = await c.unsafe(
      `select hash from drizzle.__drizzle_migrations where id = ${newest}`,
    );
    await c.unsafe(
      `update drizzle.__drizzle_migrations set hash = 'tampered' where id = ${newest}`,
    );
    await attempt(/history differs/);
    await c.unsafe(
      `update drizzle.__drizzle_migrations set hash = '${hash}', created_at = created_at + 1 where id = ${newest}`,
    );
    await attempt(/ordering differs/);
    await c.unsafe(
      `insert into drizzle.__drizzle_migrations (hash, created_at) select 'future', 9000000000000 + n from generate_series(1, 5) n`,
    );
    await attempt(/ahead of this migration bundle/);
  });
});

test("refuses an unmanaged database", async () => {
  const database = await createDatabase();
  await withDb(database, (c) => c`create table legacy (id integer)`);
  const { code, result } = await applyTo(database);
  assert.equal(code, 1);
  assert.match(result.reason, /Unmanaged nonempty schema/);
});

test("rolls back completely when SQL or verification fails", async () => {
  const database = await createDatabase();
  const base = await applyTo(database, [], { MIGRATIONS_DIR: v122Sql() });
  assert.equal(base.code, 0, base.output);
  const unchanged = async () => {
    assert.equal(await appliedCount(database), 10);
    await withDb(database, async (c) => {
      const [{ count }] =
        await c`select count(*)::integer as count from information_schema.columns where column_name = 'subdomain_activated_at'`;
      assert.equal(count, 0);
    });
  };

  const brokenSql = sqlCopy(({ journal }, dir) => {
    journal.entries.push({
      ...journal.entries.at(-1),
      idx: 11,
      when: journal.entries.at(-1).when + 1,
      tag: "0011_broken",
    });
    writeFileSync(
      join(dir, "0011_broken.sql"),
      `ALTER TABLE "missing_table" ADD COLUMN "x" text;`,
    );
  });
  const failed = await applyTo(database, [], { MIGRATIONS_DIR: brokenSql });
  assert.equal(failed.code, 1);
  assert.equal(failed.result.phase, "apply");
  assert.equal(failed.result.code, "42P01");
  await unchanged();

  // The defect this replaces: 0010 was committed, then reported as FAIL
  // because the snapshot no longer lists the retained accounts.issuer.
  const noRetained = sqlCopy(({ schema }) => {
    schema.retainedColumns = {};
  });
  const drift = await applyTo(database, [], { MIGRATIONS_DIR: noRetained });
  assert.equal(drift.code, 1);
  assert.match(drift.result.reason, /unexpected: accounts\.issuer/);
  await unchanged();

  const recovered = await applyTo(database);
  assert.equal(recovered.code, 0, recovered.output);
});

test("fails fast instead of waiting behind another operator or a table lock", async () => {
  const database = await createDatabase();
  const base = await applyTo(database, [], { MIGRATIONS_DIR: v122Sql() });
  assert.equal(base.code, 0, base.output);
  await withDb(database, async (c) => {
    await c`select pg_advisory_lock(hashtext('ngaturi-operator-migration'))`;
    const second = await applyTo(database);
    assert.equal(second.code, 1);
    assert.equal(second.result.code, "55P03");
    await c`select pg_advisory_unlock_all()`;
    await c.begin(async (tx) => {
      await tx`lock table invitations in access share mode`;
      const blocked = await applyTo(database);
      assert.equal(blocked.code, 1);
      assert.equal(blocked.result.phase, "apply");
      assert.equal(blocked.result.code, "55P03");
    });
  });
  assert.equal(await appliedCount(database), 10);
});
