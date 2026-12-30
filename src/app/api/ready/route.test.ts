import { afterEach, describe, expect, it, vi } from "vitest";

const checks = vi.hoisted(() => ({ database: vi.fn(), redis: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => ({ execute: checks.database }) }));
vi.mock("@/lib/redis", () => ({ redis: { get: checks.redis } }));

import { is } from "drizzle-orm";
import { getTableConfig, isPgEnum, PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/lib/db/schema";
import { GET } from "./route";

const migrated = Object.values(schema).flatMap((entry) =>
  is(entry, PgTable)
    ? getTableConfig(entry).columns.map((column) => ({
        name: `${getTableConfig(entry).name}.${column.name}`,
      }))
    : isPgEnum(entry)
      ? entry.enumValues.map((value) => ({
          name: `${entry.enumName}.${value}`,
        }))
      : [],
);

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("readiness", () => {
  it("checks PostgreSQL and Redis without writing data", async () => {
    checks.database.mockResolvedValue([
      ...migrated,
      { name: "accounts.issuer" }, // extra legacy columns are fine
    ]);
    checks.redis.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(checks.database).toHaveBeenCalledOnce();
    expect(checks.redis).toHaveBeenCalledWith("health:readiness");
  });

  it.each([
    "invitations.subdomain_activated_at",
    "purchase_kind.invitation_subdomain",
  ])("is not ready while the database lacks %s", async (name) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    checks.database.mockResolvedValue(migrated.filter((r) => r.name !== name));
    checks.redis.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(name);
    expect(logged).toHaveBeenCalledWith(expect.any(String), {
      missing: [name],
    });
  });

  it("returns a generic 503 for provider failure", async () => {
    checks.database.mockRejectedValue(new Error("private connection detail"));
    checks.redis.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private connection detail");
  });

  it("bounds an unanswered provider check", async () => {
    vi.useFakeTimers();
    checks.database.mockReturnValue(new Promise(() => {}));
    checks.redis.mockResolvedValue(null);
    const responsePromise = GET();
    await vi.advanceTimersByTimeAsync(3000);
    expect((await responsePromise).status).toBe(503);
  });
});
