import type { DispatchHandlers as SharedDispatchHandlers } from "@bachman-dev/workers-shared/discord";

import type { GuildRest } from "../../../guilds.ts";
import type { Env } from "../../../types/cloudflare.ts";

/** What a dispatch handler gets besides the event itself. */
export interface DispatchContext {
  env: Env;
  /** The bot's REST client. */
  rest: GuildRest;
  shardId: number;
}

/** This bot's handlers, keyed by event name; each module covers the events for one intent. */
export type DispatchHandlers = SharedDispatchHandlers<DispatchContext>;
