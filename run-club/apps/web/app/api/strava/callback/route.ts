import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { connectStrava, currentMember, getStore, siteUrl, syncStravaMember } from "@/lib/data";
import { getStravaProvider } from "@/lib/providers";

function originOf(req: Request): string {
  return siteUrl(req.headers.get("x-forwarded-host") ?? req.headers.get("host"), req.headers.get("x-forwarded-proto"));
}

function safeNext(v: string | undefined): string | null {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : null;
}

/** Strava sends the member back here: check state, exchange code for tokens, backfill 12 weeks. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = originOf(req);
  const me = await currentMember();
  if (!me) return NextResponse.redirect(new URL("/login", origin));

  const jar = await cookies();
  const state = jar.get("hg_st_state")?.value;
  const nextPath = safeNext(jar.get("hg_st_next")?.value);
  jar.delete({ name: "hg_st_state", path: "/api/strava" });
  jar.delete({ name: "hg_st_next", path: "/api/strava" });

  const back = (q: string) => {
    const dest = new URL(nextPath ?? `/u/${me.handle}`, origin);
    dest.searchParams.set("strava", q);
    return NextResponse.redirect(dest);
  };

  if (url.searchParams.get("error")) return back("denied");
  const code = url.searchParams.get("code");
  if (!code || !state || url.searchParams.get("state") !== state) return back("expired");

  const provider = getStravaProvider(process.env, origin);
  if (!provider) return back("unconfigured");

  const store = await getStore();
  try {
    await connectStrava(store, me, await provider.exchangeCode(code), Date.now());
  } catch (e) {
    console.error("strava connect failed:", (e as Error).message);
    return back("failed");
  }
  const sync = await syncStravaMember(store, provider, me.id, Date.now());
  return back(sync.ok ? "connected" : "sync_failed");
}
