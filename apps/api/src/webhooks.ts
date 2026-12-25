import type { JsonObject, WEBHOOK_EVENTS } from '@toolmesh/core';
import { and, arrayContains, eq } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import type { AppContext } from './context.ts';
import * as s from './schema.ts';
import { sendWebhook } from './worker-client.ts';

export async function deliver(
  context: AppContext,
  hook: InferSelectModel<typeof s.webhooks>,
  event: string,
  data: JsonObject,
) {
  const body = JSON.stringify({ id: crypto.randomUUID(), event, createdAt: new Date().toISOString(), data });
  const outcome = await sendWebhook(context.config, {
    url: hook.url,
    secretId: hook.id,
    sealedSecret: hook.sealedSecret,
    body,
  });
  await context.db
    .update(s.webhooks)
    .set({ lastStatus: outcome.detail, lastDeliveredAt: new Date() })
    .where(eq(s.webhooks.id, hook.id));
  return outcome;
}

export function emitWebhook(
  context: AppContext,
  workspaceId: string,
  event: (typeof WEBHOOK_EVENTS)[number],
  data: JsonObject,
): void {
  const work = async () => {
    const hooks = await context.db
      .select()
      .from(s.webhooks)
      .where(
        and(
          eq(s.webhooks.workspaceId, workspaceId),
          eq(s.webhooks.active, true),
          arrayContains(s.webhooks.events, [event]),
        ),
      );
    await Promise.all(hooks.map((hook) => deliver(context, hook, event, data)));
  };
  work().catch((error: unknown) => context.log.warn({ error }, 'Webhook could not be sent'));
}
