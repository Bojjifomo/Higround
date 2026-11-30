import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { currentMember, siteUrl } from "@/lib/data";
import { getStravaProvider } from "@/lib/providers";

function originOf(req: Request): string {
  return siteUrl(req.headers.get("x-forwarded-host") ?? req.headers.get("host"), req.headers.get("x-forwarded-proto"));
}

function safeNext(v: string | null): string | null {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : null;
}

/** Start the Strava Direct OAuth flow (CSRF state + optional return path in short-lived httpOnly cookies). */
export async function GET(req: Request) {
  const origin = originOf(req);
  const me = await currentMember();
  if (!me) return NextResponse.redirect(new URL("/login", origin));

  const url = new URL(req.url);
  const next = safeNext(url.searchParams.get("next"));
  const provider = getStravaProvider(process.env, origin);
  if (!provider) {
    const dest = new URL(next ?? `/u/${me.handle}`, origin);
    dest.searchParams.set("strava", "unconfigured");
    return NextResponse.redirect(dest);
  }

  const state = randomBytes(18).toString("base64url");
  const jar = await cookies();
  const opts = { httpOnly: true, sameSite: "lax" as const, path: "/api/strava", maxAge: 600, secure: origin.startsWith("https") };
  jar.set("hg_st_state", state, opts);
  if (next) jar.set("hg_st_next", next, opts);
  else jar.delete({ name: "hg_st_next", path: "/api/strava" });

  return NextResponse.redirect(new URL(provider.authorizeUrl(state), origin));
}
