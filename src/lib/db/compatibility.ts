import { is, sql } from "drizzle-orm";
import { getTableConfig, isPgEnum, PgTable } from "drizzle-orm/pg-core";
import type { Database } from "./index";
import * as schema from "./schema";

/** Every `table.column` and `enum.value` this build of the app relies on. */
function requiredObjects(): string[] {
  return Object.values(schema).flatMap((entry) => {
    if (is(entry, PgTable)) {
      const { name, columns } = getTableConfig(entry);
      return columns.map((column) => `${name}.${column.name}`);
    }
    if (isPgEnum(entry))
      return entry.enumValues.map((value) => `${entry.enumName}.${value}`);
    return [];
  });
}

/**
 * Lists what the connected database lacks for this build. Extra objects are
 * fine, so an older app stays ready on an expanded schema (rollback), while a
 * newer app is not ready until its migration has been applied.
 */
export async function missingSchemaObjects(
  database: Pick<Database, "execute">,
): Promise<string[]> {
  const present = new Set(
    [
      ...(await database.execute<{ name: string }>(sql`
        select table_name || '.' || column_name as name
        from information_schema.columns where table_schema = 'public'
        union all
        select t.typname || '.' || e.enumlabel
        from pg_catalog.pg_enum e
        join pg_catalog.pg_type t on t.oid = e.enumtypid
        join pg_catalog.pg_namespace n on n.oid = t.typnamespace
        where n.nspname = 'public'
      `)),
    ].map((row) => row.name),
  );
  return requiredObjects().filter((name) => !present.has(name));
}
