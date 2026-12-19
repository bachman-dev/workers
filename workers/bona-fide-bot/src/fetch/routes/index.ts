import {
  type APIApplicationCommandAutocompleteResponse,
  type APIInteraction,
  type APIInteractionResponsePong,
  InteractionResponseType,
  InteractionType,
  Utils,
} from "@bachman-dev/workers-shared/discord";
import { HTTPStatusCode } from "@bachman-dev/workers-shared/http";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { findCommand } from "../../commands/index.ts";
import { botRest } from "../../durable/gateway/api.ts";
import { type InteractionAccess, checkInteractionAccess } from "../../guilds.ts";
import type { Env } from "../../types/cloudflare.ts";
import { ephemeral } from "../interactions/reply.ts";
import handleScreenButton, { SCREEN_BUTTON_PREFIX } from "../interactions/screen-button.ts";
import verifiedDiscordRequest from "../middleware/discord.ts";

/** What the bot says instead of answering an interaction it won't answer. */
const REFUSALS: Readonly<Record<Exclude<InteractionAccess, "allowed">, string>> = {
  "other-server": "Bona Fide Bot isn't available in this server.",
  "not-member": "Bona Fide Bot is a perk for members of the Bona Fide server.",
  unverified: "Couldn't check that you're in the Bona Fide server. Try again in a moment.",
};

const index = new Hono<{ Bindings: Env }>();

index.get("/", (ctx) => ctx.json({ success: true, message: "Point Discord to this URL for interactions" }));

index.post("/", verifiedDiscordRequest, async (ctx) => {
  const interaction = await ctx.req.json<APIInteraction>();
  if (interaction.type !== InteractionType.Ping) {
    const access = await checkInteractionAccess(interaction, ctx.env, botRest(ctx.env.DISCORD_APP_SECRET));
    if (access !== "allowed") {
      return ctx.json(
        interaction.type === InteractionType.ApplicationCommandAutocomplete
          ? ({
              type: InteractionResponseType.ApplicationCommandAutocompleteResult,
              data: { choices: [] },
            } satisfies APIApplicationCommandAutocompleteResponse)
          : ephemeral(REFUSALS[access]),
      );
    }
  }
  switch (interaction.type) {
    case InteractionType.Ping:
      return ctx.json({ type: InteractionResponseType.Pong } satisfies APIInteractionResponsePong);
    case InteractionType.ApplicationCommand: {
      const command = findCommand(interaction.data.name);
      if (command?.type === "chat" && Utils.isChatInputApplicationCommandInteraction(interaction)) {
        return ctx.json(await command.handleCommand(interaction, ctx.env));
      }
      throw new HTTPException(HTTPStatusCode.NotImplemented);
    }
    case InteractionType.ApplicationCommandAutocomplete: {
      // A command the bot doesn't have gets no suggestions; Discord shows nothing either way
      const command = findCommand(interaction.data.name);
      const choices = command?.type === "chat" ? await command.handleAutocomplete(interaction, ctx.env) : [];
      return ctx.json({
        type: InteractionResponseType.ApplicationCommandAutocompleteResult,
        data: { choices },
      } satisfies APIApplicationCommandAutocompleteResponse);
    }
    case InteractionType.MessageComponent:
      if (interaction.data.custom_id.startsWith(SCREEN_BUTTON_PREFIX)) {
        return ctx.json(await handleScreenButton(interaction, ctx.env));
      }
      throw new HTTPException(HTTPStatusCode.NotImplemented);
    default:
      throw new HTTPException(HTTPStatusCode.NotImplemented);
  }
});

export default index;
