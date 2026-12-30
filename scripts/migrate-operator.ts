/** Separate operator job. Never import from application startup. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import postgres from "postgres";
import { sql, type SQL } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { readMigrationFiles } from "drizzle-orm/migrator";

/** Our own failures. Messages are fixed text, so they are safe to print. */
class OperatorError extends Error {}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new OperatorError(message);
}

type Queryable = Pick<PostgresJsDatabase, "execute">;
type ExpectedSchema = {
  tables: Record<string, string[]>;
  enums: Record<string, string[]>;
  /** Columns kept in the database on purpose although the model dropped them. */
  retainedColumns: Record<string, string[]>;
};

const FLAGS = ["--apply", "--require-empty", "--fingerprint"];
const LOCK = sql`hashtext('ngaturi-operator-migration')`;

/**
 * Any PostgreSQL provider is accepted. What protects the target is the explicit
 * fingerprint plus verified TLS, not the provider's domain name.
 */
function parseTarget(raw: string | undefined, servername: string | undefined) {
  let url: URL;
  try {
    url = new URL(raw ?? "");
  } catch {
    throw new OperatorError("Valid DATABASE_URL is required");
  }
  check(
    url.protocol === "postgres:" || url.protocol === "postgresql:",
    "PostgreSQL DATABASE_URL is required",
  );
  const host = url.hostname.toLowerCase();
  check(/^[a-z0-9.-]+$/.test(host), "Exactly one database host is required");
  let database: string, username: string, password: string;
  try {
    database = decodeURIComponent(url.pathname.slice(1));
    username = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch {
    throw new OperatorError("Valid DATABASE_URL is required");
  }
  // The driver would otherwise fall back to PG* variables or the OS user.
  check(database, "DATABASE_URL must name the database");
  check(username && password, "DATABASE_URL must contain user and password");
  const neon = host.endsWith(".neon.tech");
  check(!(neon && host.includes("-pooler.")), "Direct endpoint required");
  const port = Number(url.port || 5432);
  check(
    !isIP(host) || servername,
    "An IP address target requires DATABASE_TLS_SERVERNAME",
  );
  return {
    host,
    port,
    database,
    username,
    password,
    servername,
    provider: neon ? "neon" : "postgresql",
    // Default-port fingerprints are unchanged from earlier operator versions.
    fingerprint: createHash("sha256")
      .update(host + (port === 5432 ? "" : `:${port}`) + url.pathname)
      .digest("hex"),
  };
}

async function rows<T>(db: Queryable, query: SQL): Promise<T[]> {
  return [...(await db.execute(query))] as T[];
}

const listTables = (db: Queryable) =>
  rows<{ name: string }>(
    db,
    sql`select schemaname || '.' || tablename as name from pg_catalog.pg_tables
        where schemaname not like 'pg_%' and schemaname <> 'information_schema'`,
  );

const readJournal = (db: Queryable) =>
  rows<{ hash: string; created_at: string }>(
    db,
    sql`select hash, created_at from drizzle.__drizzle_migrations order by created_at, id`,
  );

function checkJournal(
  records: { hash: string; created_at: string }[],
  migrations: ReturnType<typeof readMigrationFiles>,
) {
  check(
    records.length <= migrations.length,
    "Database is ahead of this migration bundle",
  );
  for (const [index, record] of records.entries()) {
    check(
      record.hash === migrations[index].hash,
      "Migration history differs from committed artifacts",
    );
    check(
      Number(record.created_at) === migrations[index].folderMillis,
      "Migration ordering differs",
    );
  }
}

/** Names come from committed schema/catalog identifiers, never from row data. */
function checkSameSet(actual: string[], expected: string[], what: string) {
  const a = new Set(actual);
  const e = new Set(expected);
  const missing = [...e].filter((name) => !a.has(name));
  const unexpected = [...a].filter((name) => !e.has(name));
  check(
    !missing.length && !unexpected.length,
    `${what} differ from committed schema (missing: ${missing.join(", ") || "-"}; unexpected: ${unexpected.join(", ") || "-"})`,
  );
}

/**
 * Drizzle's own migrate() opens its transaction itself, so verification could
 * only run after the commit. This runs the same files in the caller's
 * transaction and writes the same journal format.
 */
async function applyPending(
  tx: Queryable,
  pending: ReturnType<typeof readMigrationFiles>,
) {
  await tx.execute(sql`create schema if not exists drizzle`);
  await tx.execute(
    sql`create table if not exists drizzle.__drizzle_migrations (
          id serial primary key, hash text not null, created_at bigint)`,
  );
  for (const migration of pending) {
    for (const statement of migration.sql) await tx.execute(sql.raw(statement));
    await tx.execute(
      sql`insert into drizzle.__drizzle_migrations (hash, created_at)
          values (${migration.hash}, ${migration.folderMillis})`,
    );
  }
}

const flatten = (groups: Record<string, string[]>) =>
  Object.entries(groups).flatMap(([group, names]) =>
    names.map((name) => `${group}.${name}`),
  );

async function verifySchema(db: Queryable, expected: ExpectedSchema) {
  checkSameSet(
    (await listTables(db)).map((t) => t.name),
    [
      ...Object.keys(expected.tables).map((t) => `public.${t}`),
      "drizzle.__drizzle_migrations",
    ],
    "Tables",
  );
  const columns = await rows<{ name: string }>(
    db,
    sql`select table_name || '.' || column_name as name
        from information_schema.columns where table_schema = 'public'`,
  );
  checkSameSet(
    columns.map((c) => c.name),
    [...flatten(expected.tables), ...flatten(expected.retainedColumns)],
    "Columns",
  );
  const labels = await rows<{ name: string }>(
    db,
    sql`select t.typname || '.' || e.enumlabel as name
        from pg_catalog.pg_enum e
        join pg_catalog.pg_type t on t.oid = e.enumtypid
        join pg_catalog.pg_namespace n on n.oid = t.typnamespace
        where n.nspname = 'public'`,
  );
  checkSameSet(
    labels.map((l) => l.name),
    flatten(expected.enums),
    "Enum values",
  );
}

const log = (entry: Record<string, unknown>) =>
  console.log(JSON.stringify(entry));

let phase = "configuration";
let client: ReturnType<typeof postgres> | undefined;
let locked = false;
try {
  const args = process.argv.slice(2);
  check(
    args.every((arg) => FLAGS.includes(arg)),
    "Unknown migration argument",
  );
  const target = parseTarget(
    process.env.DATABASE_URL,
    process.env.DATABASE_TLS_SERVERNAME?.trim() || undefined,
  );
  if (args.includes("--fingerprint")) {
    // Offline: identifies the configured target without opening a connection.
    check(args.length === 1, "--fingerprint cannot be combined");
    log({ provider: target.provider, targetFingerprint: target.fingerprint });
  } else {
    const apply = args.includes("--apply");
    if (apply)
      check(
        process.env.MIGRATION_TARGET_SHA256 === target.fingerprint,
        "Explicit target confirmation required: MIGRATION_TARGET_SHA256 does not match this target",
      );
    const folder = process.env.MIGRATIONS_DIR ?? "/migration/sql";
    const migrations = readMigrationFiles({ migrationsFolder: folder });
    const expected = JSON.parse(
      readFileSync(`${folder}/expected-schema.json`, "utf8"),
    ) as ExpectedSchema;

    phase = "connect";
    // Explicit fields, not the URL: query parameters such as sslmode=disable
    // must not be able to change TLS or session behaviour.
    client = postgres({
      host: target.host,
      port: target.port,
      database: target.database,
      username: target.username,
      password: target.password,
      max: 1,
      ssl: {
        rejectUnauthorized: true,
        // Changes which name the certificate must match, never whether it is
        // verified. Trust for a private CA comes from NODE_EXTRA_CA_CERTS.
        ...(target.servername ? { servername: target.servername } : {}),
      },
      sslnegotiation: null,
      connect_timeout: 10,
      // The advisory lock belongs to the session, so never recycle it.
      idle_timeout: 0,
      max_lifetime: null,
      connection: {
        TimeZone: "UTC",
        application_name: "ngaturi-operator-migration",
        statement_timeout: 120000,
      },
      onnotice: () => {},
    } as postgres.Options<Record<string, never>>);
    const db = drizzle(client);
    // Fail instead of queueing live traffic behind a blocked ALTER TABLE.
    await db.execute(sql`set lock_timeout = '10s'`);
    log({
      tls: "verified",
      provider: target.provider,
      targetFingerprint: target.fingerprint,
    });

    phase = "inspect";
    await db.execute(sql`select pg_advisory_lock(${LOCK})`);
    locked = true;
    const [server] = await rows<{ database: string; version: number }>(
      db,
      sql`select current_database() as database,
          current_setting('server_version_num')::integer as version`,
    );
    check(
      server.database === target.database,
      "Connected database differs from DATABASE_URL",
    );
    // Older servers cannot run ALTER TYPE ... ADD VALUE in a transaction.
    check(server.version >= 120000, "PostgreSQL 12 or newer is required");

    const tables = await listTables(db);
    const hasJournal = tables.some(
      (t) => t.name === "drizzle.__drizzle_migrations",
    );
    const records = hasJournal ? await readJournal(db) : [];
    checkJournal(records, migrations);
    check(
      hasJournal || !tables.length,
      "Unmanaged nonempty schema; operator review required",
    );
    if (args.includes("--require-empty"))
      check(!tables.length, "Initial provisioning requires an empty database");
    const pending = migrations.length - records.length;
    log({
      existingTables: tables.length,
      applied: records.length,
      pending,
      mode: apply ? "apply" : "inspect",
    });

    if (apply) {
      phase = "apply";
      // One transaction for SQL, journal and verification: any failure rolls
      // everything back, so FAIL never leaves a half-applied database.
      await db.transaction(async (tx) => {
        const [lock] = await rows<{ held: boolean }>(
          tx,
          sql`select exists (select 1 from pg_catalog.pg_locks
              where locktype = 'advisory' and granted
                and pid = pg_backend_pid()) as held`,
        );
        // A transaction pooler can move us to a session without the lock.
        check(lock.held, "Direct endpoint required: advisory lock was lost");
        await applyPending(tx, migrations.slice(records.length));
        const journal = await readJournal(tx);
        check(
          journal.length === migrations.length,
          "Migration journal is incomplete",
        );
        checkJournal(journal, migrations);
        await verifySchema(tx, expected);
        phase = "commit";
      });
      phase = "done";
      log({
        result: "PASS",
        journal: migrations.length,
        applicationTables: Object.keys(expected.tables).length,
        schema: "verified",
      });
    } else if (!pending) {
      await verifySchema(db, expected);
      log({ result: "PASS", schema: "verified" });
    }
  }
} catch (error) {
  // Provider errors can contain credentials or SQL inputs. Never print them:
  // only our own fixed messages and the provider's error code.
  const cause = (error as Error).cause as { code?: string } | undefined;
  console.error(
    JSON.stringify({
      result: "FAIL",
      phase,
      ...(error instanceof OperatorError
        ? { reason: error.message }
        : {
            code:
              (error as { code?: string }).code ??
              cause?.code ??
              (error as Error).name,
          }),
    }),
  );
  process.exitCode = 1;
} finally {
  if (locked)
    await client!`select pg_advisory_unlock(hashtext('ngaturi-operator-migration'))`.catch(
      () => {},
    );
  await client?.end({ timeout: 2 });
}
