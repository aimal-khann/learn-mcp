import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { Kysely } from "kysely";
import { D1Dialect } from "kysely-d1";

export interface AuthEnv {
  AUTH_DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
}

/**
 * Builds a Better Auth instance bound to the current request's D1 database and base URL.
 * Created per request because Cloudflare Workers pass env bindings to fetch(), not module scope.
 */
export function createAuth(env: AuthEnv, requestOrigin?: string) {
  const baseURL = env.BETTER_AUTH_URL || requestOrigin || "http://127.0.0.1:8787";
  const db = new Kysely({
    dialect: new D1Dialect({ database: env.AUTH_DB }),
  });

  return betterAuth({
    appName: "Stockroom MCP",
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    database: {
      db,
      type: "sqlite",
    },
    emailAndPassword: {
      enabled: true,
    },
    trustedOrigins: [
      baseURL,
      "https://claude.ai",
      "https://chatgpt.com",
      "https://chat.openai.com",
    ],
    plugins: [
      jwt({
        disableSettingJwtHeader: true,
      }),
      organization(),
      mcp({
        resource: `${baseURL}/mcp`,
        loginPage: "/login",
        consentPage: "/consent",
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: [
          "openid",
          "profile",
          "email",
          "offline_access",
        ],
        scopes: ["openid", "profile", "email", "offline_access"],
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            // Create a personal company (tenant) on first sign-in/sign-up with admin role.
            const orgId = `org_${crypto.randomUUID().slice(0, 12)}`;
            const memberId = `mem_${crypto.randomUUID().slice(0, 12)}`;
            const slug = `personal-${user.id.slice(0, 8)}-${crypto.randomUUID().slice(0, 4)}`;
            const now = Date.now();

            await env.AUTH_DB.batch([
              env.AUTH_DB.prepare(
                `INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`,
              ).bind(orgId, `${user.name || "Personal"}'s Company`, slug, now),
              env.AUTH_DB.prepare(
                `INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
              ).bind(memberId, orgId, user.id, "admin", now),
            ]);
          },
        },
      },
    },
  });
}

export type AppAuth = ReturnType<typeof createAuth>;

