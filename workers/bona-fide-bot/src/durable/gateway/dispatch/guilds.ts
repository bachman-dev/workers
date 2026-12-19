import { GatewayDispatchEvents } from "@bachman-dev/workers-shared/discord";

import { homeGuildId, leaveOtherGuilds } from "../../../guilds.ts";
import logDispatch from "./log.ts";
import type { DispatchHandlers } from "./types.ts";

/** Events for the GUILDS intent. */
const guildsHandlers = {
  // Guilds
  // Sent for every guild after Ready, and as soon as the bot joins one, so this is where it leaves any but Bona Fide. It
  // goes through the full sweep, which checks the bot is in the home guild first, so a wrong DISCORD_GUILD_ID never
  // makes it leave Bona Fide.
  [GatewayDispatchEvents.GuildCreate]: async (payload, context): Promise<void> => {
    // The full payload carries every channel, role, member and more, so log a summary.
    logDispatch(context, payload, {
      channels: payload.d.channels.length,
      id: payload.d.id,
      memberCount: payload.d.member_count,
      name: payload.d.name,
      roles: payload.d.roles.length,
      threads: payload.d.threads.length,
    });
    if (payload.d.id !== homeGuildId(context.env)) {
      await leaveOtherGuilds(context.env, context.rest);
    }
  },
  [GatewayDispatchEvents.GuildUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.GuildDelete]: (payload, context): void => {
    logDispatch(context, payload);
  },

  // Roles
  [GatewayDispatchEvents.GuildRoleCreate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.GuildRoleUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.GuildRoleDelete]: (payload, context): void => {
    logDispatch(context, payload);
  },

  // Channels
  [GatewayDispatchEvents.ChannelCreate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.ChannelUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.ChannelDelete]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.ChannelPinsUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },

  // Threads
  [GatewayDispatchEvents.ThreadCreate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.ThreadUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.ThreadDelete]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.ThreadListSync]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.ThreadMemberUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.ThreadMembersUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },

  // Stage instances
  [GatewayDispatchEvents.StageInstanceCreate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.StageInstanceUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.StageInstanceDelete]: (payload, context): void => {
    logDispatch(context, payload);
  },

  // Voice channels
  [GatewayDispatchEvents.VoiceChannelStatusUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },
  [GatewayDispatchEvents.VoiceChannelStartTimeUpdate]: (payload, context): void => {
    logDispatch(context, payload);
  },
} satisfies DispatchHandlers;

export default guildsHandlers;
