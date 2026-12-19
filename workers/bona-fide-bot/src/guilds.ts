import {
  type APIInteraction,
  ApplicationIntegrationType,
  type REST,
  RESTJSONErrorCodes,
  Routes,
} from "@bachman-dev/workers-shared/discord";
import { log } from "@bachman-dev/workers-shared/util";

import type { Env } from "./types/cloudflare.ts";

/** The most guilds Get Current User Guilds returns at once. */
const GUILDS_PAGE_SIZE = 200;
/** What `authorizing_integration_owners` gives for a server install when the interaction is in a DM with the bot. */
const BOT_DM_OWNER = "0";

/** The REST calls this module makes: the bot's client, or a fake in tests. */
type GuildRest = Pick<REST, "delete" | "get">;

/** A guild the bot is in, as far as this module needs. */
interface GuildRef {
  id: string;
  name: string;
}

/** What {@link leaveUnlessHome} did with a guild. */
type HomeGuildOutcome = "home" | "left" | "already-gone" | "unconfigured";

/** What {@link checkInteractionAccess} reads from an interaction. */
type AccessInteraction = Pick<APIInteraction, "authorizing_integration_owners" | "guild_id">;

/**
 * Whether to answer an interaction: `allowed`, or why not. `other-server` came through another server's install,
 * `not-member` came from someone outside the home guild, and `unverified` couldn't be checked.
 */
type InteractionAccess = "allowed" | "other-server" | "not-member" | "unverified";

/**
 * Finds the home guild: the only server the bot stays in.
 *
 * @param {Pick<Env, "DISCORD_GUILD_ID">} env - The worker's bindings.
 * @returns {string | null} The guild ID, or `null` if the secret isn't set.
 */
function homeGuildId(env: Pick<Env, "DISCORD_GUILD_ID">): string | null {
  const guildId = env.DISCORD_GUILD_ID?.trim() ?? "";
  return guildId === "" ? null : guildId;
}

/**
 * Checks whether a Discord REST error says the guild doesn't exist, or the bot isn't in it any more.
 *
 * @param {unknown} error - The error thrown by the REST client.
 * @returns {boolean} True for Discord's Unknown Guild error.
 */
function isUnknownGuildError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && error.code === RESTJSONErrorCodes.UnknownGuild
  );
}

/**
 * Checks whether a Discord REST error says the user isn't a member of the guild.
 *
 * @param {unknown} error - The error thrown by the REST client.
 * @returns {boolean} True for Discord's Unknown Member error.
 */
function isUnknownMemberError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && error.code === RESTJSONErrorCodes.UnknownMember
  );
}

/**
 * Checks that a value is a page of guilds from Get Current User Guilds.
 *
 * @param {unknown} value - The response body.
 * @returns {boolean} Whether every entry has a string `id` and `name`.
 */
function isGuildPage(value: unknown): value is GuildRef[] {
  return (
    Array.isArray(value) &&
    value.every(
      (guild: unknown) =>
        typeof guild === "object" &&
        guild !== null &&
        "id" in guild &&
        typeof guild.id === "string" &&
        "name" in guild &&
        typeof guild.name === "string",
    )
  );
}

/**
 * Leaves a guild unless it's the home guild. If `DISCORD_GUILD_ID` isn't set, the bot stays: leaving every guild, Bona
 * Fide included, would be worse than staying somewhere it shouldn't.
 *
 * @param {GuildRef} guild - The guild the bot is in.
 * @param {Env} env - The worker's bindings, which name the home guild.
 * @param {GuildRest} rest - The bot's REST client.
 * @returns {Promise<HomeGuildOutcome>} Whether the guild was home, left, already gone, or kept for lack of the secret.
 */
async function leaveUnlessHome(guild: GuildRef, env: Env, rest: GuildRest): Promise<HomeGuildOutcome> {
  const home = homeGuildId(env);
  if (home === null) {
    log("error", `DISCORD_GUILD_ID isn't set, so the bot stays in guild ${guild.id}`);
    return "unconfigured";
  }
  if (guild.id === home) {
    return "home";
  }
  try {
    await rest.delete(Routes.userGuild(guild.id));
  } catch (error) {
    if (isUnknownGuildError(error)) {
      log("info", `Guild ${guild.id} was already gone`, error);
      return "already-gone";
    }
    throw error;
  }
  log("warn", `Left guild ${guild.id}, which isn't the home guild`, { id: guild.id, name: guild.name });
  return "left";
}

/**
 * Lists every guild the bot is in, a page at a time.
 *
 * @param {GuildRest} rest - The bot's REST client.
 * @returns {Promise<GuildRef[]>} The guilds, in ID order.
 */
async function listGuilds(rest: GuildRest): Promise<GuildRef[]> {
  const guilds: GuildRef[] = [];
  let after: string | null = null;
  let isLastPage = false;
  while (!isLastPage) {
    const query = new URLSearchParams({ limit: String(GUILDS_PAGE_SIZE) });
    if (after !== null) {
      query.set("after", after);
    }
    // oxlint-disable-next-line no-await-in-loop -- Each page starts after the last one
    const page = await rest.get(Routes.userGuilds(), { query });
    if (!isGuildPage(page)) {
      throw new TypeError("Unexpected response from Get Current User Guilds");
    }
    guilds.push(...page);
    const last = page.at(-1);
    isLastPage = page.length < GUILDS_PAGE_SIZE || last === undefined;
    after = last?.id ?? null;
  }
  return guilds;
}

/**
 * Leaves every guild but the home guild. The Gateway runs this as soon as the bot joins another guild, and the cron
 * runs it to catch any the Gateway missed, e.g. while a shard was down or a leave failed. It leaves nothing if the bot
 * isn't in the home guild, since that more likely means `DISCORD_GUILD_ID` is wrong than that the bot was removed from
 * Bona Fide.
 *
 * @param {Env} env - The worker's bindings, which name the home guild.
 * @param {GuildRest} rest - The bot's REST client.
 * @returns {Promise<string[]>} The IDs of the guilds it left.
 */
async function leaveOtherGuilds(env: Env, rest: GuildRest): Promise<string[]> {
  const home = homeGuildId(env);
  if (home === null) {
    log("error", "DISCORD_GUILD_ID isn't set, so the bot stays in every guild it's in");
    return [];
  }
  const guilds = await listGuilds(rest);
  if (!guilds.some((guild) => guild.id === home)) {
    log("error", "The bot isn't in the guild DISCORD_GUILD_ID names, so it leaves nothing; check the secret", {
      guilds: guilds.length,
    });
    return [];
  }
  const others = guilds.filter((guild) => guild.id !== home);
  const left = await Promise.all(
    others.map(async (guild) => {
      try {
        return (await leaveUnlessHome(guild, env, rest)) === "left" ? guild.id : null;
      } catch (error) {
        // One failed leave doesn't stop the others; the next run tries again
        log("error", `Couldn't leave guild ${guild.id}`, error);
        return null;
      }
    }),
  );
  return left.filter((guildId) => guildId !== null);
}

/**
 * Checks whether a user is in the home guild right now.
 *
 * @param {string} userId - The user.
 * @param {string} home - The home guild's ID.
 * @param {GuildRest} rest - The bot's REST client.
 * @returns {Promise<InteractionAccess>} `allowed` for a member, `not-member` if Discord says they aren't one, or
 *   `unverified` if Discord couldn't be asked.
 */
async function memberAccess(userId: string, home: string, rest: GuildRest): Promise<InteractionAccess> {
  try {
    await rest.get(Routes.guildMember(home, userId));
    return "allowed";
  } catch (error) {
    if (isUnknownMemberError(error)) {
      return "not-member";
    }
    log("error", `Couldn't check whether user ${userId} is in the home guild`, error);
    return "unverified";
  }
}

/**
 * Decides whether to answer an interaction. Anything in the home guild is answered. Outside it:
 *
 * - One authorized by the user's own install is answered only while that user is a member of the home guild, since
 *   installing the app to an account is a perk for Bona Fide's members.
 * - One authorized only by a server install somewhere else is refused. A server can install the app with just the
 *   `applications.commands` scope, which adds no bot user to leave.
 * - One in a DM with the bot through the server install is answered: a DM needs a server in common, and Bona Fide is the
 *   only one the bot stays in.
 *
 * @param {AccessInteraction} interaction - The interaction, which isn't a Ping.
 * @param {Env} env - The worker's bindings, which name the home guild.
 * @param {GuildRest} rest - The bot's REST client, to check membership.
 * @returns {Promise<InteractionAccess>} Whether to answer it, and if not, why. Always `allowed` if `DISCORD_GUILD_ID`
 *   isn't set.
 */
async function checkInteractionAccess(
  interaction: AccessInteraction,
  env: Env,
  rest: GuildRest,
): Promise<InteractionAccess> {
  const home = homeGuildId(env);
  const owners = interaction.authorizing_integration_owners;
  const guildOwner = owners[ApplicationIntegrationType.GuildInstall];
  if (home === null || interaction.guild_id === home || guildOwner === home) {
    return "allowed";
  }
  const userOwner = owners[ApplicationIntegrationType.UserInstall];
  if (userOwner !== undefined) {
    return await memberAccess(userOwner, home, rest);
  }
  return guildOwner === undefined || guildOwner === BOT_DM_OWNER ? "allowed" : "other-server";
}

export { checkInteractionAccess, homeGuildId, leaveOtherGuilds, leaveUnlessHome };
export type { AccessInteraction, GuildRef, GuildRest, HomeGuildOutcome, InteractionAccess };
