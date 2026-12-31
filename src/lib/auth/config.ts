import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { redis } from "@/lib/redis";
import { env } from "@/lib/env";
import { TRUSTED_CLIENT_IP_HEADER } from "@/lib/security/request-metadata";

/**
 * Better Auth — Google OAuth ONLY (no email/password).
 * Sessions disimpan di Redis (secondaryStorage).
 */
function createAuth() {
  const secureAuthOrigin =
    env.NODE_ENV === "production" ||
    new URL(env.BETTER_AUTH_URL).protocol === "https:";
  return betterAuth({
    appName: "Ngaturi",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,

    database: drizzleAdapter(db, {
      provider: "pg",
      usePlural: true,
      schema,
    }),

    secondaryStorage: {
      get: (key) => redis.get(key),
      set: (key, value, ttl) => redis.set(key, value, ttl),
      delete: (key) => redis.delete(key),
      getAndDelete: (key) => redis.getAndDelete(key),
      increment: (key, ttl) => redis.incrementWithTtl(key, ttl),
    },

    emailAndPassword: { enabled: false },

    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        // minta refresh_token dari Google (disimpan di tabel accounts) supaya
        // access token Google bisa di-refresh tanpa login ulang
        accessType: "offline",
        prompt: "select_account consent",
      },
    },

    user: {
      additionalFields: {
        role: { type: "string", input: false, defaultValue: "user" },
        status: { type: "string", input: false, defaultValue: "active" },
      },
    },

    session: {
      expiresIn: 60 * 60 * 24 * 60, // 60 hari
      updateAge: 60 * 60 * 24, // rolling: tiap kunjungan >1 hari, sesi diperpanjang lagi
      // Redis satu-satunya sumber sesi. Cache cookie membuat salinan cookie
      // tetap berlaku sampai 5 menit setelah logout.
      cookieCache: { enabled: false },
    },

    rateLimit: {
      enabled: secureAuthOrigin,
      storage: "secondary-storage",
      // Without a trusted client IP, Better Auth counts everyone in one bucket
      // per path, so a few requests would block sign-in for all users.
      customRules: {
        "/**": (request, rule) =>
          request.headers.has(TRUSTED_CLIENT_IP_HEADER) ? rule : false,
      },
    },

    advanced: {
      useSecureCookies: secureAuthOrigin,
      // OAuth/callback URLs come from the canonical static baseURL. Do not let
      // client-controlled forwarded headers redefine the authentication origin.
      trustedProxyHeaders: false,
      ipAddress: {
        ipAddressHeaders: [TRUSTED_CLIENT_IP_HEADER],
      },
      defaultCookieAttributes: {
        sameSite: "lax",
        path: "/",
      },
    },

    trustedOrigins: [new URL(env.BETTER_AUTH_URL).origin],

    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            // Pastikan tiap user punya row user_profiles.
            await db
              .insert(schema.userProfiles)
              .values({ userId: user.id })
              .onConflictDoNothing();
          },
        },
      },
    },

    plugins: [nextCookies()],
  });
}

let instance: ReturnType<typeof createAuth> | undefined;
function getAuth(): ReturnType<typeof createAuth> {
  instance ??= createAuth();
  return instance;
}

// Page collection imports auth helpers but has no request or credentials.
export const auth = new Proxy({} as ReturnType<typeof createAuth>, {
  get(_target, property) {
    const current = getAuth();
    return Reflect.get(current, property, current);
  },
});

export type Session = ReturnType<typeof createAuth>["$Infer"]["Session"];
