import {
  ApplicationIntegrationType,
  GatewayDispatchEvents,
  GatewayOpcodes,
  InteractionResponseType,
  MessageFlags,
  RESTJSONErrorCodes,
} from "@bachman-dev/workers-shared/discord";
import { describe, expect, it, vi } from "vitest";

import { type DispatchContext, handleDispatch } from "../src/durable/gateway/dispatch/index.ts";
import { type GuildRef, type GuildRest, leaveOtherGuilds, leaveUnlessHome } from "../src/guilds.ts";
import type { Env } from "../src/types/cloudflare.ts";
import {
  GUILD_ID,
  OWNER_ID,
  envWith,
  fakeScreener,
  makeSigningKeys,
  responseBody,
  screenAutocomplete,
  screenCommand,
  sendInteraction,
  stringOption,
} from "./interactions.ts";

vi.setConfig({ testTimeout: 10_000 });

const keys = await makeSigningKeys();
/** Get Current User Guilds returns at most this many at once. */
const PAGE_SIZE = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_FORBIDDEN = 403;
const OTHER_GUILD_ID = "510000000000000051";
const ANOTHER_GUILD_ID = "520000000000000052";
const OWNER = { in: "guild", userId: OWNER_ID } as const;

/** A request the fake REST client saw. */
interface RestCall {
  method: "delete" | "get";
  route: string;
  query: string;
}

/** A stand-in for the bot's REST client that records every call. */
interface FakeRest {
  rest: GuildRest;
  calls: RestCall[];
}

/**
 * Makes a stand-in for the bot's REST client.
 *
 * @param {object} options - How it answers.
 * @param {GuildRef[][]} [options.pages] - The pages Get Current User Guilds returns, in order; empty after the last.
 * @param {Map<string, Error>} [options.leaveErrors] - Errors to throw when leaving these guilds, by guild ID.
 * @returns {FakeRest} The client and its calls.
 */
function fakeRest(options: { pages?: GuildRef[][]; leaveErrors?: Map<string, Error> } = {}): FakeRest {
  const calls: RestCall[] = [];
  const pages = [...(options.pages ?? [])];
  const rest: GuildRest = {
    get: async (route, request) => {
      calls.push({ method: "get", route, query: request?.query?.toString() ?? "" });
      return await Promise.resolve(pages.shift() ?? []);
    },
    delete: async (route) => {
      calls.push({ method: "delete", route, query: "" });
      const error = options.leaveErrors?.get(route.split("/").at(-1) ?? "");
      if (error !== undefined) {
        throw error;
      }
      return await Promise.resolve(null);
    },
  };
  return { rest, calls };
}

/**
 * Builds an error like the REST client throws for a Discord API error.
 *
 * @param {number} code - Discord's JSON error code.
 * @param {number} status - The HTTP status.
 * @returns {Error} The error.
 */
function discordError(code: number, status: number): Error {
  return Object.assign(new Error(`Discord error ${code}`), { code, status });
}

/**
 * Makes a guild the bot is in.
 *
 * @param {string} guildId - The guild's ID.
 * @returns {GuildRef} The guild.
 */
function guild(guildId: string): GuildRef {
  return { id: guildId, name: `Guild ${guildId}` };
}

/**
 * Gives the test bindings without DISCORD_GUILD_ID, as a preview might have them.
 *
 * @returns {Env} The bindings.
 */
function unconfiguredEnv(): Env {
  const { DISCORD_GUILD_ID: _home, ...bindings } = envWith(keys);
  return bindings;
}

/**
 * Runs the dispatch handler for a Gateway event. The payload goes through as `unknown`, so a test can send only the
 * fields the handler reads.
 *
 * @param {unknown} payload - The dispatch payload.
 * @param {DispatchContext} context - The shard the event arrived on.
 * @returns {Promise<void>} Resolves once the handler finishes.
 */
async function dispatch(payload: unknown, context: DispatchContext): Promise<void> {
  const result: unknown = Reflect.apply(handleDispatch, undefined, [payload, context]);
  if (result instanceof Promise) {
    await result;
  }
}

/**
 * Builds a Guild Create event with only the fields the handler reads.
 *
 * @param {string} guildId - The guild's ID.
 * @returns {Record<string, unknown>} The payload.
 */
function guildCreate(guildId: string): Record<string, unknown> {
  return {
    op: GatewayOpcodes.Dispatch,
    t: GatewayDispatchEvents.GuildCreate,
    s: 1,
    d: { id: guildId, name: `Guild ${guildId}`, channels: [], roles: [], threads: [], member_count: 1 },
  };
}

/**
 * Builds an interaction as if it reached the bot through these installs.
 *
 * @param {Record<string, unknown>} interaction - The interaction.
 * @param {Partial<Record<ApplicationIntegrationType, string>>} owners - Its `authorizing_integration_owners`.
 * @returns {Record<string, unknown>} The interaction with those owners.
 */
function installedBy(
  interaction: Record<string, unknown>,
  owners: Partial<Record<ApplicationIntegrationType, string>>,
): Record<string, unknown> {
  return {
    ...interaction,
    guild_id: owners[ApplicationIntegrationType.GuildInstall] ?? GUILD_ID,
    authorizing_integration_owners: owners,
  };
}

describe("leaving guilds", () => {
  it("stays in the home guild", async () => {
    expect.hasAssertions();
    const { rest, calls } = fakeRest();

    await expect(leaveUnlessHome(guild(GUILD_ID), envWith(keys), rest)).resolves.toBe("home");

    expect(calls).toStrictEqual([]);
  });

  it("leaves any other guild", async () => {
    expect.hasAssertions();
    const { rest, calls } = fakeRest();
    vi.spyOn(console, "warn");

    await expect(leaveUnlessHome(guild(OTHER_GUILD_ID), envWith(keys), rest)).resolves.toBe("left");

    expect(calls).toStrictEqual([{ method: "delete", route: `/users/@me/guilds/${OTHER_GUILD_ID}`, query: "" }]);
  });

  it("stays everywhere when DISCORD_GUILD_ID isn't set", async () => {
    expect.hasAssertions();
    const { rest, calls } = fakeRest();
    const errors = vi.spyOn(console, "error");

    await expect(leaveUnlessHome(guild(OTHER_GUILD_ID), unconfiguredEnv(), rest)).resolves.toBe("unconfigured");

    expect(calls).toStrictEqual([]);
    expect(errors).toHaveBeenCalledWith([`DISCORD_GUILD_ID isn't set, so the bot stays in guild ${OTHER_GUILD_ID}`]);
  });

  it("treats a guild it's no longer in as already gone", async () => {
    expect.hasAssertions();
    const leaveErrors = new Map([[OTHER_GUILD_ID, discordError(RESTJSONErrorCodes.UnknownGuild, HTTP_NOT_FOUND)]]);
    const { rest } = fakeRest({ leaveErrors });
    vi.spyOn(console, "info");

    await expect(leaveUnlessHome(guild(OTHER_GUILD_ID), envWith(keys), rest)).resolves.toBe("already-gone");
  });

  it("passes on any other error from Discord", async () => {
    expect.hasAssertions();
    const leaveErrors = new Map([[OTHER_GUILD_ID, discordError(RESTJSONErrorCodes.MissingAccess, HTTP_FORBIDDEN)]]);
    const { rest } = fakeRest({ leaveErrors });

    await expect(leaveUnlessHome(guild(OTHER_GUILD_ID), envWith(keys), rest)).rejects.toThrow(
      `Discord error ${RESTJSONErrorCodes.MissingAccess}`,
    );
  });
});

describe("Guild Create", () => {
  it("leaves a guild that isn't home", async () => {
    expect.hasAssertions();
    const { rest, calls } = fakeRest({ pages: [[guild(GUILD_ID), guild(OTHER_GUILD_ID)]] });
    vi.spyOn(console, "info");
    vi.spyOn(console, "warn");

    await dispatch(guildCreate(OTHER_GUILD_ID), { env: envWith(keys), rest, shardId: 0 });

    expect(calls.filter((call) => call.method === "delete")).toStrictEqual([
      { method: "delete", route: `/users/@me/guilds/${OTHER_GUILD_ID}`, query: "" },
    ]);
  });

  it("stays in the home guild without calling Discord", async () => {
    expect.hasAssertions();
    const { rest, calls } = fakeRest();
    vi.spyOn(console, "info");

    await dispatch(guildCreate(GUILD_ID), { env: envWith(keys), rest, shardId: 0 });

    expect(calls).toStrictEqual([]);
  });

  it("leaves nothing when DISCORD_GUILD_ID names a guild the bot isn't in", async () => {
    expect.hasAssertions();
    // The real home guild arrives first and looks like a stranger, since the secret names some other guild
    const { rest, calls } = fakeRest({ pages: [[guild(OTHER_GUILD_ID)]] });
    vi.spyOn(console, "info");
    vi.spyOn(console, "error");

    await dispatch(guildCreate(OTHER_GUILD_ID), { env: envWith(keys), rest, shardId: 0 });

    expect(calls.filter((call) => call.method === "delete")).toStrictEqual([]);
  });
});

describe("cron guild sweep", () => {
  it("leaves every guild but home, reading every page", async () => {
    expect.hasAssertions();
    const firstPage = [
      guild(GUILD_ID),
      ...Array.from({ length: PAGE_SIZE - 1 }, (_value, index) => guild(String(BigInt(GUILD_ID) + BigInt(index + 1)))),
    ];
    const lastPage = [guild(OTHER_GUILD_ID)];
    const { rest, calls } = fakeRest({ pages: [firstPage, lastPage] });
    vi.spyOn(console, "warn");

    const left = await leaveOtherGuilds(envWith(keys), rest);

    const gets = calls.filter((call) => call.method === "get");
    expect(gets).toStrictEqual([
      { method: "get", route: "/users/@me/guilds", query: `limit=${PAGE_SIZE}` },
      { method: "get", route: "/users/@me/guilds", query: `limit=${PAGE_SIZE}&after=${firstPage.at(-1)?.id}` },
    ]);
    expect(left).toHaveLength(PAGE_SIZE);
    expect(left).not.toContain(GUILD_ID);
    expect(left).toContain(OTHER_GUILD_ID);
  });

  it("keeps leaving the rest when one leave fails", async () => {
    expect.hasAssertions();
    const leaveError = discordError(RESTJSONErrorCodes.MissingAccess, HTTP_FORBIDDEN);
    const { rest } = fakeRest({
      leaveErrors: new Map([[OTHER_GUILD_ID, leaveError]]),
      pages: [[guild(GUILD_ID), guild(OTHER_GUILD_ID), guild(ANOTHER_GUILD_ID)]],
    });
    vi.spyOn(console, "warn");
    const errors = vi.spyOn(console, "error");

    await expect(leaveOtherGuilds(envWith(keys), rest)).resolves.toStrictEqual([ANOTHER_GUILD_ID]);

    expect(errors).toHaveBeenCalledExactlyOnceWith([`Couldn't leave guild ${OTHER_GUILD_ID}`, leaveError]);
  });

  it("leaves nothing if the bot isn't in the home guild", async () => {
    expect.hasAssertions();
    const { rest, calls } = fakeRest({ pages: [[guild(OTHER_GUILD_ID)]] });
    vi.spyOn(console, "error");

    await expect(leaveOtherGuilds(envWith(keys), rest)).resolves.toStrictEqual([]);

    expect(calls.filter((call) => call.method === "delete")).toStrictEqual([]);
  });

  it("doesn't even list guilds when DISCORD_GUILD_ID isn't set", async () => {
    expect.hasAssertions();
    const { rest, calls } = fakeRest({ pages: [[guild(OTHER_GUILD_ID)]] });
    vi.spyOn(console, "error");

    await expect(leaveOtherGuilds(unconfiguredEnv(), rest)).resolves.toStrictEqual([]);

    expect(calls).toStrictEqual([]);
  });
});

describe("interactions from other servers' installs", () => {
  it("refuses a command that only another server's install authorized", async () => {
    expect.hasAssertions();
    const { screener, calls } = fakeScreener();
    const interaction = installedBy(screenCommand("list", [], OWNER), {
      [ApplicationIntegrationType.GuildInstall]: OTHER_GUILD_ID,
    });

    const response = await sendInteraction(interaction, envWith(keys, screener), keys);

    await expect(responseBody(response)).resolves.toStrictEqual({
      type: InteractionResponseType.ChannelMessageWithSource,
      data: {
        content: "Bona Fide Bot isn't available in this server.",
        flags: MessageFlags.Ephemeral,
        allowed_mentions: { parse: [] },
      },
    });
    expect(calls).toStrictEqual([]);
  });

  it("suggests nothing to autocomplete there", async () => {
    expect.hasAssertions();
    const { screener, calls } = fakeScreener();
    const interaction = installedBy(screenAutocomplete("allow", "example.com", OWNER), {
      [ApplicationIntegrationType.GuildInstall]: OTHER_GUILD_ID,
    });

    const response = await sendInteraction(interaction, envWith(keys, screener), keys);

    await expect(responseBody(response)).resolves.toStrictEqual({
      type: InteractionResponseType.ApplicationCommandAutocompleteResult,
      data: { choices: [] },
    });
    expect(calls).toStrictEqual([]);
  });

  it.for([
    { name: "the home server's install", owners: { [ApplicationIntegrationType.GuildInstall]: GUILD_ID } },
    {
      name: "the user's own install, in another server",
      owners: {
        [ApplicationIntegrationType.GuildInstall]: OTHER_GUILD_ID,
        [ApplicationIntegrationType.UserInstall]: OWNER_ID,
      },
    },
  ])("answers a command authorized by $name", async ({ owners }) => {
    expect.hasAssertions();
    const { screener, calls } = fakeScreener();
    const interaction = installedBy(screenCommand("allow", [stringOption("target", "example.com")], OWNER), owners);

    await sendInteraction(interaction, envWith(keys, screener), keys);

    expect(calls.map((call) => call.method)).toStrictEqual(["addSender"]);
  });

  it("answers anything when DISCORD_GUILD_ID isn't set", async () => {
    expect.hasAssertions();
    const { screener, calls } = fakeScreener();
    const interaction = installedBy(screenCommand("list", [], OWNER), {
      [ApplicationIntegrationType.GuildInstall]: OTHER_GUILD_ID,
    });

    await sendInteraction(interaction, { ...unconfiguredEnv(), SCREENER: screener }, keys);

    expect(calls.map((call) => call.method)).toStrictEqual(["listSenders"]);
  });
});
