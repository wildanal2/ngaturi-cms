import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { missingSchemaObjects } from "@/lib/db/compatibility";
import { redis } from "@/lib/redis";

export const dynamic = "force-dynamic";

const TIMEOUT_MS = 3000;

async function checkDatabase(): Promise<void> {
  // The deploy controller gates on this route: an app whose migration is still
  // pending must fail here, not on the first real request.
  const missing = await missingSchemaObjects(getDb());
  if (missing.length) {
    console.error("[ready] database schema is behind this build", {
      missing: missing.slice(0, 20),
    });
    throw new Error("Database schema is behind this build");
  }
}

async function checkDependencies(): Promise<void> {
  await Promise.all([checkDatabase(), redis.get("health:readiness")]);
}

export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      checkDependencies(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Readiness timed out")),
          TIMEOUT_MS,
        );
      }),
    ]);
    return NextResponse.json(
      { status: "ready" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}
