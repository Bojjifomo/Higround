import { NextResponse } from "next/server";
import { currentMember, getStore, isDemo, worldView, type WorldMember } from "@/lib/data";
import { markOffline, markOnline, onlineUserIds } from "@/lib/world/presence";

export const dynamic = "force-dynamic";

const CACHE_TTL_MS = 12_000;
const g = globalThis as unknown as {
  __hgPresenceCache?: { key: string; at: number; members: WorldMember[] };
};

/**
 * Heartbeat endpoint for live online presence in /world.
 * Uses a 12s snapshot cache keyed by the exact online member IDs so multi-user polling
 * stays instant and avoids hammering Supabase with redundant queries.
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const me = await currentMember();
  const now = Date.now();

  if (url.searchParams.get("offline") === "1") {
    if (me) markOffline(me.id);
    g.__hgPresenceCache = undefined;
    return NextResponse.json({ ok: true });
  }

  if (me) markOnline(me.id, now);
  const ids = isDemo() ? null : onlineUserIds(now);
  const cacheKey = ids ? [...ids].sort().join(",") : "demo-all";
  const hit = g.__hgPresenceCache;

  let baseMembers: WorldMember[];
  if (hit && hit.key === cacheKey && now - hit.at < CACHE_TTL_MS) {
    baseMembers = hit.members;
  } else {
    const view = await worldView(await getStore(), me, now, ids);
    baseMembers = view.members;
    g.__hgPresenceCache = { key: cacheKey, at: now, members: baseMembers };
  }

  // Personalize `isMe` cleanly from cached snapshot
  const members = baseMembers.map((m) => ({
    ...m,
    isMe: Boolean(me && m.id === me.id),
  }));

  return NextResponse.json({ ok: true, members });
}
