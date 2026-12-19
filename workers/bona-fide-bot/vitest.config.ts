import { createRequire } from "node:module";
import path from "node:path";

import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

/** An Ed25519 public key is 32 bytes. */
const PUBLIC_KEY_BYTES = 32;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_BAD_REQUEST = 400;
/** Discord's JSON error codes for a missing member and for missing access. */
const UNKNOWN_MEMBER = 10_007;
const MISSING_ACCESS = 50_001;
/** The placeholder home guild, the one user Discord reports as its member, and one whose check always fails. */
const HOME_GUILD_ID = "500000000000000005";
const MEMBER_ID = "300000000000000003";
const UNCHECKABLE_ID = "450000000000000045";
/** The path of Get Guild Member for the placeholder home guild, up to the user's ID. */
const HOME_MEMBER_PATH = `/api/v10/guilds/${HOME_GUILD_ID}/members/`;

/**
 * Answers Get Guild Member the way Discord would for the placeholder IDs, and fails any other request instead of
 * sending it.
 *
 * @param {Request} request - The worker's outbound request.
 * @returns {Response} The answer.
 */
function outbound(request: Request): Response {
  const url = new URL(request.url);
  if (url.hostname === "discord.com" && request.method === "GET" && url.pathname.startsWith(HOME_MEMBER_PATH)) {
    const userId = url.pathname.slice(HOME_MEMBER_PATH.length);
    if (userId === MEMBER_ID) {
      return Response.json({ user: { id: userId }, roles: [], joined_at: "2026-01-01T00:00:00.000Z" });
    }
    if (userId === UNCHECKABLE_ID) {
      return Response.json({ message: "Missing Access", code: MISSING_ACCESS }, { status: HTTP_FORBIDDEN });
    }
    return Response.json({ message: "Unknown Member", code: UNKNOWN_MEMBER }, { status: HTTP_NOT_FOUND });
  }
  return new Response(`Unexpected outbound request in tests: ${request.method} ${request.url}`, {
    status: HTTP_BAD_REQUEST,
  });
}

// Resolve discord-api-types from workers-shared, which depends on it
const requireFromShared = createRequire(path.join(import.meta.dirname, "../../packages/workers-shared/package.json"));

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        // Stand-ins for the secrets; the real values stay in the Cloudflare dashboard. Tests that verify signatures
        // swap in a public key they make themselves.
        bindings: {
          BASE_PATH: "/interactions",
          DISCORD_APP_ID: "100000000000000001",
          DISCORD_APP_SECRET: "placeholder-app-secret",
          DISCORD_GUILD_ID: HOME_GUILD_ID,
          DISCORD_OWNER_ID: "300000000000000003",
          DISCORD_PUBLIC_KEY: "00".repeat(PUBLIC_KEY_BYTES),
        },
        // The mail-screener worker doesn't run in these tests; each test passes a fake SCREENER in its bindings instead
        serviceBindings: {
          SCREENER: () => new Response("mail-screener isn't running in tests", { status: 503 }),
        },
        // Nothing here should reach the network: Get Guild Member is answered here, and anything else fails
        outboundService: outbound,
      },
    }),
  ],
  resolve: {
    alias: [
      // The ES module wrapper reads every export off the CommonJS module's default export, which the Workers test
      // runner leaves without the re-exported enums. Import the CommonJS module directly so its named exports are used.
      { find: "discord-api-types/v10", replacement: requireFromShared.resolve("discord-api-types/v10") },
    ],
  },
  // Spies on the queue are put back after each test
  test: { restoreMocks: true, setupFiles: ["./tests/setup.ts"] },
});
