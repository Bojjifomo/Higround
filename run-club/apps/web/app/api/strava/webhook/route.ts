import { NextResponse } from "next/server";
import { getStore, handleStravaWebhook } from "@/lib/data";
import { getStravaProvider, ProviderAuthError, verifyStravaWebhook } from "@/lib/providers";

/** Strava webhook subscription challenge verification (GET). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const check = verifyStravaWebhook(url.searchParams, process.env.STRAVA_VERIFY_TOKEN?.trim());
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return NextResponse.json({ "hub.challenge": check.challenge });
}

/** Strava webhook delivery (POST): re-sync athlete activities or handle deauthorization. */
export async function POST(req: Request) {
  const provider = getStravaProvider();
  if (!provider) return NextResponse.json({ error: "unconfigured" }, { status: 503 });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }
  try {
    const synced = await handleStravaWebhook(await getStore(), provider, body, Date.now());
    return NextResponse.json({ synced });
  } catch (e) {
    if (e instanceof ProviderAuthError) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    throw e;
  }
}
