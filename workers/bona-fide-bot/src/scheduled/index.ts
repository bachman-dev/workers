import { log } from "@bachman-dev/workers-shared/util";

import { queueCommandSync } from "../commands/sync.ts";
import { botRest, getGatewayBot, shardName } from "../durable/gateway/api.ts";
import type { EnsureResult } from "../durable/gateway/types.ts";
import { leaveOtherGuilds } from "../guilds.ts";
import type { Env } from "../types/cloudflare.ts";

/**
 * Keeps one Gateway Durable Object running per shard Discord recommends. Each shard's own alarm keeps it connected;
 * this starts shards after a deploy, restarts any that stopped, and follows changes to the recommended shard count.
 *
 * @param {Env} env - The worker's bindings.
 * @returns {Promise<void>} Resolves once every shard is ensured and any extra ones stopped.
 */
async function reconcileShards(env: Env): Promise<void> {
  const gateway = await getGatewayBot(env.DISCORD_APP_SECRET);
  const shardCount = gateway.shards;
  const maxConcurrency = gateway.session_start_limit.max_concurrency;

  const results: EnsureResult[] = await Promise.all(
    Array.from(
      { length: shardCount },
      async (_value, shardId) =>
        await env.GATEWAY.getByName(shardName(shardId)).ensure({ maxConcurrency, shardCount, shardId }),
    ),
  );

  // Shard 0 always exists, so it reports how many shards ran before; stop any beyond the new count.
  const previousShardCount = results[0]?.previousShardCount ?? null;
  if (previousShardCount !== null && previousShardCount > shardCount) {
    await Promise.all(
      Array.from(
        { length: previousShardCount - shardCount },
        async (_value, index) => await env.GATEWAY.getByName(shardName(shardCount + index)).stop(),
      ),
    );
  }

  log("info", "Gateway shards reconciled", {
    halted: results.filter((result) => !result.running).length,
    maxConcurrency,
    previousShardCount,
    sessionStartsRemaining: gateway.session_start_limit.remaining,
    shardCount,
  });
}

/*
 * Reconciles the Gateway shards, leaves any guild but Bona Fide the Gateway missed, then queues the command sync. Each
 * runs in its own try/catch, so a failed reconcile never skips the rest, and only a failed reconcile fails the run.
 */
const scheduled: ExportedHandlerScheduledHandler<Env> = async (_controller, env) => {
  let reconcileFailure: { error: unknown } | null = null;
  try {
    await reconcileShards(env);
  } catch (error) {
    reconcileFailure = { error };
  }
  try {
    await leaveOtherGuilds(env, botRest(env.DISCORD_APP_SECRET));
  } catch (error) {
    log("error", "Couldn't check which guilds the bot is in", error);
  }
  try {
    await queueCommandSync(env);
  } catch (error) {
    log("error", "Couldn't queue the command sync", error);
  }
  if (reconcileFailure !== null) {
    throw reconcileFailure.error;
  }
};

export default scheduled;
