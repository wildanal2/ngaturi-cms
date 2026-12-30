// Browser regression checks for sign-out and the responsive dashboard, run
// against a production build that uses disposable local services:
//
//   BASE_URL=https://localhost:4202 PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//   node --env-file=<the app's env file> scripts/verify-dashboard-regressions.mjs
//
// Google is the only sign-in method, so the script signs its own sessions with
// the test BETTER_AUTH_SECRET. It creates one user and removes it afterwards.
// Optional: BROWSERS=webkit,chromium  REPEAT=3  SCREENSHOTS=<directory>
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import Redis from "ioredis";
import postgres from "postgres";

const { DATABASE_URL, REDIS_URL, BETTER_AUTH_SECRET, SCREENSHOTS } =
  process.env;
const base = new URL(process.env.BASE_URL ?? process.env.BETTER_AUTH_URL)
  .origin;
const repeat = Number(process.env.REPEAT ?? 3);
const browsers = (process.env.BROWSERS ?? "chromium,webkit").split(",");
for (const value of [base, DATABASE_URL, REDIS_URL]) {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname)) {
    throw new Error("Refusing to run: every service must be on loopback");
  }
}

const playwright = await import(
  process.env.PLAYWRIGHT_MODULE
    ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
    : "playwright"
);
const sql = postgres(DATABASE_URL, {
  max: 1,
  ssl: { servername: process.env.DATABASE_TLS_SERVERNAME },
});
const redis = new Redis(REDIS_URL);
const userId = `qa-${randomUUID()}`;
const invitationId = randomUUID();
const SESSION_COOKIE = "__Secure-better-auth.session_token";
const LONG_WORD = "PernikahanRadenMasHaryoKusumaningratSuryodiningrat";
const failures = [];
let passed = 0;

async function seed() {
  await sql`insert into users (id, name, email, email_verified, role, status)
    values (${userId}, 'QA Regresi', ${`${userId}@example.invalid`}, true, 'user', 'active')`;
  await sql`insert into invitations (id, slug, user_id, status, is_paid, plan, event_title)
    values (${invitationId}, ${userId}, ${userId}, 'published', true, 'premium', ${LONG_WORD})`;
  // Guests type these freely; a long link must wrap, not widen the page.
  await sql`insert into guestbook_messages (invitation_id, name, message, status)
    values (${invitationId}, ${LONG_WORD}, ${`https://example.invalid/${LONG_WORD}`}, 'pending')`;
  await sql`insert into rsvp_responses (invitation_id, name, status, guest_count, message)
    values (${invitationId}, ${LONG_WORD}, 'attending', 2, ${LONG_WORD})`;
  // 1..14 views per day, oldest first, so every bar must differ in height.
  await sql`insert into invitation_views (invitation_id, visitor_id, viewed_at)
    select ${invitationId}, 'qa-' || d || '-' || n, now() - (d || ' days')::interval
    from generate_series(0, 13) d, generate_series(1, 14 - d) n`;
}

async function createSession() {
  const [user] =
    await sql`select id, name, email, email_verified as "emailVerified",
    image, role, status, created_at as "createdAt", updated_at as "updatedAt"
    from users where id = ${userId}`;
  const token = randomBytes(16).toString("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 3_600_000);
  const session = {
    id: randomUUID(),
    token,
    userId,
    expiresAt,
    createdAt: now,
    updatedAt: now,
  };
  await redis.set(token, JSON.stringify({ session, user }), "EX", 3600);
  await redis.set(
    `active-sessions-${userId}`,
    JSON.stringify([{ token, expiresAt: expiresAt.getTime() }]),
    "EX",
    3600,
  );
  const signature = createHmac("sha256", BETTER_AUTH_SECRET)
    .update(token)
    .digest("base64");
  return { token, value: encodeURIComponent(`${token}.${signature}`) };
}

async function withPage(browser, options, run) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "id-ID",
    ...options,
  });
  try {
    const session = await createSession();
    await context.addCookies([
      {
        name: SESSION_COOKIE,
        value: session.value,
        domain: "localhost",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", ({ message }) => {
      // Safari 18 and older report a prefetch cut off by navigation this way.
      if (!/_rsc=\S+ due to access control checks/.test(message))
        errors.push(message);
    });
    await run({
      page,
      context,
      isAlive: async () => (await redis.exists(session.token)) === 1,
      button: page.getByRole("button", { name: /^Keluar/ }).first(),
    });
    assert.deepEqual(errors, [], "uncaught page errors");
  } finally {
    await context.close();
  }
}

const toLogin = (page) => page.waitForURL(/\/login$/, { timeout: 10_000 });
const isSignOut = (request) => request.url().endsWith("/api/auth/sign-out");

const signOutCases = {
  "right after load, via the /dashboard redirect": async ({
    page,
    button,
    isAlive,
  }) => {
    await page.goto(`${base}/dashboard`);
    await button.click();
    await toLogin(page);
    assert.equal(await isAlive(), false);
  },
  "150 ms after load, when the redirect used to cancel it": async ({
    page,
    button,
    isAlive,
  }) => {
    await page.goto(`${base}/dashboard`);
    await page.waitForTimeout(150);
    await button.click();
    await toLogin(page);
    assert.equal(await isAlive(), false);
  },
  "after hydration has settled": async ({ page, button, isAlive }) => {
    await page.goto(`${base}/invitations`);
    await page.waitForTimeout(1500);
    await button.click();
    await toLogin(page);
    assert.equal(await isAlive(), false);
  },
  "while session-backed requests are in flight": async ({
    page,
    button,
    isAlive,
  }) => {
    await page.route(/_rsc=/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue().catch(() => {});
    });
    await page.goto(`${base}/invitations`);
    await button.click();
    await toLogin(page);
    assert.equal(await isAlive(), false);
  },
  "double click sends one request": async ({ page, button, isAlive }) => {
    let requests = 0;
    page.on("request", (request) => (requests += isSignOut(request) ? 1 : 0));
    await page.goto(`${base}/invitations`);
    await page.waitForTimeout(500);
    await button.evaluate((element) => {
      element.click();
      element.click();
    });
    await toLogin(page);
    assert.equal(requests, 1);
    assert.equal(await isAlive(), false);
  },
  "slow network waits for the server": async ({ page, button, isAlive }) => {
    await page.route("**/api/auth/sign-out", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.continue();
    });
    await page.goto(`${base}/invitations`);
    await page.waitForTimeout(500);
    await button.click();
    await page.waitForTimeout(700);
    assert.match(page.url(), /\/invitations$/);
    assert.equal(await button.isDisabled(), true);
    await toLogin(page);
    assert.equal(await isAlive(), false);
  },
  "server error keeps the user in, says so, and can be retried": async ({
    page,
    button,
    isAlive,
  }) => {
    await page.route(
      "**/api/auth/sign-out",
      (route) => route.fulfill({ status: 500, body: "" }),
      { times: 1 },
    );
    await page.goto(`${base}/invitations`);
    await page.waitForTimeout(500);
    await button.click();
    await page
      .getByRole("alert")
      .filter({ hasText: "Belum berhasil keluar" })
      .waitFor();
    assert.match(page.url(), /\/invitations$/);
    assert.equal(await isAlive(), true);
    await button.click();
    await toLogin(page);
    assert.equal(await isAlive(), false);
  },
  "lost connection is reported": async ({ page, button, isAlive }) => {
    await page.route("**/api/auth/sign-out", (route) => route.abort());
    await page.goto(`${base}/invitations`);
    await page.waitForTimeout(500);
    await button.click();
    await page
      .getByRole("alert")
      .filter({ hasText: "Belum berhasil keluar" })
      .waitFor();
    assert.equal(await isAlive(), true);
  },
  "leaving the page does not cancel it": async ({ page, button, isAlive }) => {
    await page.goto(`${base}/invitations`);
    await page.waitForTimeout(500);
    const sent = page.waitForRequest(isSignOut);
    await button.evaluate((element, url) => {
      element.click();
      setTimeout(() => (window.location.href = url), 0);
    }, `${base}/settings`);
    await sent;
    await page.waitForTimeout(1500);
    assert.equal(await isAlive(), false);
  },
  "reload, Back and protected pages all require signing in": async ({
    page,
    button,
  }) => {
    await page.goto(`${base}/settings`);
    await page.goto(`${base}/invitations`);
    await page.getByRole("link", { name: "Media" }).first().click();
    await page.waitForURL(/\/media$/);
    await button.click();
    await toLogin(page);
    await page.reload();
    assert.match(page.url(), /\/login/);
    for (let i = 0; i < 2; i++) {
      await page.goBack().catch(() => {});
      await page.waitForTimeout(700);
      assert.match(page.url(), /\/login/, "Back must not show signed-in pages");
      assert.equal(
        await page.getByRole("button", { name: /^Keluar/ }).count(),
        0,
      );
    }
    for (const path of [
      "/dashboard",
      "/invitations",
      "/media",
      "/settings",
      `/builder/${invitationId}`,
      "/admin",
    ]) {
      await page.goto(base + path);
      assert.match(page.url(), /\/login/, path);
    }
  },
  "a copy of every cookie is useless afterwards": async ({
    page,
    context,
    button,
  }) => {
    await page.goto(`${base}/invitations`);
    await page.evaluate(() =>
      fetch("/api/auth/get-session").then((r) => r.text()),
    );
    const stolen = await context.cookies();
    await button.click();
    await toLogin(page);
    const left = (await context.cookies()).filter(({ name }) =>
      name.includes("session"),
    );
    assert.deepEqual(left, []);
    await context.addCookies(stolen);
    await page.goto(`${base}/invitations`);
    assert.match(page.url(), /\/login/);
    const replay = await page.evaluate(() =>
      fetch("/api/auth/get-session").then((r) => r.text()),
    );
    assert.equal(replay, "null");
  },
};

const widths = [320, 360, 375, 390, 412, 768, 1024, 1280, 1440];

async function checkLayout({ page }, width, name) {
  for (const path of [
    "/invitations",
    `/invitations/${invitationId}`,
    `/invitations/${invitationId}/guests`,
    "/media",
    "/settings",
  ]) {
    await page.goto(base + path);
    await page.waitForTimeout(300);
    // Compare with the requested width: mobile Chromium grows innerWidth to
    // fit the overflow and would hide it.
    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    assert.ok(
      scrollWidth <= width,
      `${path} is ${scrollWidth - width}px too wide`,
    );
  }
  await page.goto(`${base}/invitations/${invitationId}`);
  // WebKit can report "load" while streamed content is still hidden.
  await page.locator("[data-bar]").last().waitFor();
  const chart = await page.evaluate(() => {
    const box = (element) => element.getBoundingClientRect();
    const bars = [...document.querySelectorAll("[data-bar]")];
    const list = bars[0]?.closest("ol");
    const labels = [...(list?.querySelectorAll("li > span[aria-hidden]") ?? [])]
      .filter((label) => getComputedStyle(label).visibility === "visible")
      .map(box);
    const card = list && box(list.parentElement);
    return {
      heights: bars.map((bar) => box(bar).height),
      labels: labels.length,
      overlaps: labels.filter(
        (label, i) => i && label.left < labels[i - 1].right,
      ).length,
      outside: labels.filter(
        (label) => label.left < card.left || label.right > card.right,
      ).length,
      tooltip: bars.at(-1)?.parentElement.title,
    };
  });
  assert.equal(chart.heights.length, 14);
  chart.heights.forEach((height, i) => {
    const expected = (chart.heights[13] * (i + 1)) / 14;
    assert.ok(
      Math.abs(height - expected) < 1,
      `bar ${i} is ${height}px, expected ${expected}px`,
    );
  });
  assert.ok(chart.heights[13] > 80);
  assert.equal(chart.labels, width < 640 ? 7 : 14);
  assert.equal(chart.overlaps, 0, "labels overlap");
  assert.equal(chart.outside, 0, "labels leave the card");
  assert.match(chart.tooltip, /: 14 kunjungan$/);
  if (SCREENSHOTS) {
    await page
      .getByRole("heading", { name: /Kunjungan/ })
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SCREENSHOTS}/${name}-${width}.png` });
  }
}

async function check(name, run) {
  try {
    await run();
    passed += 1;
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}: ${String(error.message).split("\n")[0]}`);
  }
}

try {
  await seed();
  for (const name of browsers) {
    const browser = await playwright[name].launch();
    for (const [title, run] of Object.entries(signOutCases)) {
      for (let i = 1; i <= repeat; i++) {
        await check(
          `${name} ${browser.version()} sign-out ${title} #${i}`,
          () => withPage(browser, {}, run),
        );
      }
    }
    for (const width of widths) {
      const mobile = width < 640;
      await check(`${name} ${browser.version()} layout ${width}px`, () =>
        withPage(
          browser,
          {
            viewport: { width, height: 900 },
            isMobile: mobile,
            hasTouch: mobile,
          },
          (page) => checkLayout(page, width, name),
        ),
      );
    }
    await browser.close();
  }
} finally {
  await sql`delete from users where id = ${userId}`;
  await redis.del(`active-sessions-${userId}`);
  await sql.end();
  redis.disconnect();
}
console.log(`${passed} passed, ${failures.length} failed`);
process.exitCode = failures.length ? 1 : 0;
