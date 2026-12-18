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
import { isFromOtherGuildInstall } from "../../guilds.ts";
import type { Env } from "../../types/cloudflare.ts";
import { ephemeral } from "../interactions/reply.ts";
import handleScreenButton, { SCREEN_BUTTON_PREFIX } from "../interactions/screen-button.ts";
import verifiedDiscordRequest from "../middleware/discord.ts";

const index = new Hono<{ Bindings: Env }>();

index.get("/", (ctx) => ctx.json({ success: true, message: "Point Discord to this URL for interactions" }));

index.post("/", verifiedDiscordRequest, async (ctx) => {
  const interaction = await ctx.req.json<APIInteraction>();
  if (
    interaction.type !== InteractionType.Ping &&
    isFromOtherGuildInstall(interaction.authorizing_integration_owners, ctx.env)
  ) {
    // Installed to another server without the bot user, which can't be made to leave, so answer nothing there
    return ctx.json(
      interaction.type === InteractionType.ApplicationCommandAutocomplete
        ? ({
            type: InteractionResponseType.ApplicationCommandAutocompleteResult,
            data: { choices: [] },
          } satisfies APIApplicationCommandAutocompleteResponse)
        : ephemeral("Bona Fide Bot isn't available in this server."),
    );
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
