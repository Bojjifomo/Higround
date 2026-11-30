/**
 * Member activity provider connections (Intervals.icu & Strava Direct):
 * connect, sync (12-week backfill the first time, then the last few days), automatic OAuth token refresh
 * for Strava, stale-on-visit auto-sync, webhook-triggered syncs, and disconnect.
 */
import { ProviderAuthError, type ActivityProvider, type TokenResult } from "../providers";
import { syncAll, toStored } from "./service";
import type { IntegrationProvider, Member, Store } from "./store";

const DAY = 86_400_000;
export const BACKFILL_DAYS = 84;
export const RESYNC_DAYS = 3;
const wibDate = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);

const PROVIDER_LABEL: Record<IntegrationProvider, string> = {
  intervals: "Intervals.icu",
  strava: "Strava",
};

export async function connectProvider(
  store: Store,
  provider: IntegrationProvider,
  member: Member,
  tok: TokenResult,
  now: number,
): Promise<void> {
  const other = await store.integrationByAthlete(tok.athleteId, provider);
  if (other && other.userId !== member.id) {
    throw new Error(`Akun ${PROVIDER_LABEL[provider]} ini sudah tersambung ke member lain.`);
  }
  await store.saveIntegration({
    userId: member.id,
    provider,
    athleteId: tok.athleteId,
    scopes: tok.scope,
    token: tok.accessToken,
    at: now,
  });
}

export async function connectIntervals(store: Store, member: Member, tok: TokenResult, now: number): Promise<void> {
  return connectProvider(store, "intervals", member, tok, now);
}

export async function connectStrava(store: Store, member: Member, tok: TokenResult, now: number): Promise<void> {
  return connectProvider(store, "strava", member, tok, now);
}

export type SyncResult = { ok: true; runs: number } | { ok: false; error: string };

/** Pull runs from a specific connected provider (Intervals.icu or Strava), refresh tokens if needed, store & pay XP. */
export async function syncProviderMember(
  store: Store,
  providerImpl: ActivityProvider,
  providerName: IntegrationProvider,
  userId: string,
  now: number,
): Promise<SyncResult> {
  const integ = await store.integration(userId, providerName);
  if (!integ) return { ok: false, error: `Belum tersambung ke ${PROVIDER_LABEL[providerName]}.` };
  const existing = await store.activities(userId);
  const oldest = wibDate(now - (integ.lastSyncedAt && existing.length > 0 ? RESYNC_DAYS : BACKFILL_DAYS) * DAY);
  try {
    let token = integ.token;
    if (providerImpl.refreshIfNeeded) {
      const refreshed = await providerImpl.refreshIfNeeded(token, now);
      if (refreshed.changed) {
        token = refreshed.token;
        await store.saveIntegration({
          userId: integ.userId,
          provider: providerName,
          athleteId: integ.athleteId,
          scopes: integ.scopes,
          token,
          at: integ.connectedAt,
        });
      }
    }
    const acts = await providerImpl.listActivities(token, userId, oldest, wibDate(now));
    await store.upsertActivities(acts.map((a) => toStored(a)));
    await syncAll(store, userId, now);
    await store.markSynced(userId, now, null, providerName);
    return { ok: true, runs: acts.length };
  } catch (e) {
    const msg =
      e instanceof ProviderAuthError
        ? `Akses ${PROVIDER_LABEL[providerName]} dicabut. Sambungkan ulang.`
        : `Sync ${PROVIDER_LABEL[providerName]} gagal: ${(e as Error).message}`;
    await store.markSynced(userId, now, msg.slice(0, 300), providerName);
    return { ok: false, error: msg };
  }
}

/** Pull runs from Intervals.icu, store them, and pay whatever XP they earn. Safe to run any time. */
export async function syncMember(store: Store, provider: ActivityProvider, userId: string, now: number): Promise<SyncResult> {
  return syncProviderMember(store, provider, "intervals", userId, now);
}

/** Pull runs from Strava Direct, refresh token if needed, store them, and pay XP. */
export async function syncStravaMember(store: Store, provider: ActivityProvider, userId: string, now: number): Promise<SyncResult> {
  return syncProviderMember(store, provider, "strava", userId, now);
}

/** Webhook from Intervals.icu: re-sync each athlete whose activities changed. */
export async function handleWebhook(store: Store, provider: ActivityProvider, body: unknown, now: number): Promise<number> {
  const events = provider.parseWebhook(body);
  const athletes = new Set(events.filter((e) => e.type.startsWith("ACTIVITY_")).map((e) => e.athleteId));
  let n = 0;
  for (const a of athletes) {
    const integ = await store.integrationByAthlete(a, "intervals");
    if (integ && (await syncMember(store, provider, integ.userId, now)).ok) n++;
  }
  return n;
}

/** Webhook from Strava: re-sync updated activities or clean up deauthorized athletes. */
export async function handleStravaWebhook(store: Store, provider: ActivityProvider, body: unknown, now: number): Promise<number> {
  const events = provider.parseWebhook(body);
  let n = 0;
  for (const ev of events) {
    const integ = await store.integrationByAthlete(ev.athleteId, "strava");
    if (!integ) continue;
    if (ev.type === "APP_DEAUTHORIZED") {
      await store.removeProviderData(integ.userId, "strava");
      n++;
      continue;
    }
    if (ev.type.startsWith("ACTIVITY_")) {
      if ((await syncStravaMember(store, provider, integ.userId, now)).ok) n++;
    }
  }
  return n;
}

/** Daily safety net: re-sync everyone connected (Intervals.icu + Strava when configured). */
export async function syncEveryone(
  store: Store,
  intervalsProvider: ActivityProvider,
  now: number,
  stravaProvider: ActivityProvider | null = null,
): Promise<{ ok: number; failed: number }> {
  let ok = 0, failed = 0;
  for (const i of await store.integrations()) {
    if (i.provider === "strava") {
      if (!stravaProvider) continue;
      if ((await syncStravaMember(store, stravaProvider, i.userId, now)).ok) ok++;
      else failed++;
    } else {
      if ((await syncMember(store, intervalsProvider, i.userId, now)).ok) ok++;
      else failed++;
    }
  }
  return { ok, failed };
}

export const AUTO_SYNC_STALE_MS = 15 * 60_000;
const inFlightSyncs = new Map<string, Promise<SyncResult>>();

/**
 * Auto-sync on visit: if the member is connected to Intervals.icu and/or Strava and hasn't synced within `maxAgeMs`
 * (default 15 minutes), trigger a deduplicated sync so self-hosted Mac mini deployments stay fresh
 * even without Vercel Cron or manual webhook setup.
 */
export async function syncIfStale(
  store: Store,
  intervalsProvider: ActivityProvider,
  userId: string,
  now: number,
  maxAgeMs: number = AUTO_SYNC_STALE_MS,
  stravaProvider: ActivityProvider | null = null,
): Promise<SyncResult | null> {
  const integs = await store.userIntegrations(userId);
  if (integs.length === 0) return null;

  let last: SyncResult | null = null;
  for (const integ of integs) {
    if (integ.lastSyncedAt && now - integ.lastSyncedAt < maxAgeMs) continue;
    const impl = integ.provider === "strava" ? stravaProvider : intervalsProvider;
    if (!impl) continue;
    const key = `${userId}:${integ.provider}`;
    const existing = inFlightSyncs.get(key);
    if (existing) {
      last = await existing;
      continue;
    }
    const p = syncProviderMember(store, impl, integ.provider, userId, now).finally(() => {
      inFlightSyncs.delete(key);
    });
    inFlightSyncs.set(key, p);
    last = await p;
  }
  return last;
}

export async function disconnectProvider(
  store: Store,
  providerImpl: ActivityProvider | null,
  providerName: IntegrationProvider,
  member: Member,
): Promise<void> {
  const integ = await store.integration(member.id, providerName);
  if (integ?.token && providerImpl) await providerImpl.disconnect(integ.token).catch(() => undefined);
  await store.removeProviderData(member.id, providerName);
}

export async function disconnectIntervals(store: Store, provider: ActivityProvider, member: Member): Promise<void> {
  const integ = await store.integration(member.id, "intervals");
  if (integ?.token) await provider.disconnect(integ.token).catch(() => undefined);
  await store.removeRunData(member.id);
}
