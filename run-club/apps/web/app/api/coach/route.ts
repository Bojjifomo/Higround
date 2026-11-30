import { NextResponse } from "next/server";
import { askRunningCoach, buildCoachSummary, buildLocalPreviewReply } from "@/lib/ai/coach";
import { currentMember, getStore, profileView } from "@/lib/data";

export const dynamic = "force-dynamic";

/** POST /api/coach — Personalized Running Coach for the signed-in member's profile dashboard. */
export async function POST(req: Request) {
  const me = await currentMember();
  if (!me) {
    return NextResponse.json({ ok: false, error: "Masuk dulu untuk pakai AI Running Coach." }, { status: 401 });
  }
  let body: { question?: unknown } = {};
  try {
    body = (await req.json()) as { question?: unknown };
  } catch {
    body = {};
  }
  const question = typeof body.question === "string" ? body.question.slice(0, 240) : "";
  const store = await getStore();
  const p = await profileView(store, me.handle, me, Date.now());
  if (!p || !p.run) {
    return NextResponse.json({ ok: false, error: "Data profil tidak ditemukan." }, { status: 404 });
  }
  const summary = buildCoachSummary(p.member.displayName, p.level.level, p.run);
  // Strava API Agreement forbids sending Strava-sourced data to external AI/ML models:
  // fall back to our deterministic local rule-based coach whenever Strava Direct activities are present.
  const acts = await store.activities(me.id);
  if (acts.some((a) => a.source === "STRAVA_DIRECT")) {
    return NextResponse.json({
      ok: true,
      configured: false,
      model: "local-strava-safe",
      reply: buildLocalPreviewReply(summary, question),
      summary,
    });
  }
  const res = await askRunningCoach(summary, question);
  return NextResponse.json(res);
}
