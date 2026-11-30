import { createIntervalsProvider } from "./intervals";
import { createMockProvider } from "./intervals.mock";
import { createStravaProvider } from "./strava";
import type { ActivityProvider } from "./types";

export * from "./types";
export { normalizeIntervals } from "./intervals";
export {
  createStravaProvider,
  normalizeStrava,
  parseStravaToken,
  serializeStravaToken,
  verifyStravaWebhook,
} from "./strava";
export { MAX_ACTIVITY_FILE_BYTES, parseActivityFile, parseFit, parseGpx } from "./file-import";

/**
 * The real Intervals.icu provider when INTERVALS_CLIENT_ID and INTERVALS_REDIRECT_URI are set, else the mock
 * (SPEC §3: everything must run in mock mode until the owner's OAuth credentials exist).
 * INTERVALS_CLIENT_SECRET may stay empty: the app is then a public client and logs in with PKCE alone.
 */
export function getProvider(env: Record<string, string | undefined> = process.env): ActivityProvider {
  const clientId = env.INTERVALS_CLIENT_ID?.trim();
  const redirectUri = env.INTERVALS_REDIRECT_URI?.trim();
  if (!clientId || !redirectUri) return createMockProvider({ baseUrl: env.NEXT_PUBLIC_SITE_URL });
  return createIntervalsProvider({
    clientId,
    redirectUri,
    clientSecret: env.INTERVALS_CLIENT_SECRET?.trim() || undefined,
    webhookSecret: env.INTERVALS_WEBHOOK_SECRET?.trim() || undefined,
  });
}

/** Whether Strava Direct OAuth credentials are configured in the environment. */
export function isStravaConfigured(env: Record<string, string | undefined> = process.env): boolean {
  const clientId = env.STRAVA_CLIENT_ID?.trim();
  const clientSecret = env.STRAVA_CLIENT_SECRET?.trim();
  const redirectUri = env.STRAVA_REDIRECT_URI?.trim() || (env.NEXT_PUBLIC_SITE_URL?.trim() ? `${env.NEXT_PUBLIC_SITE_URL.trim().replace(/\/$/, "")}/api/strava/callback` : "");
  return Boolean(clientId && clientSecret && redirectUri);
}

/** Direct Strava OAuth provider, or null when STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET are not set. */
export function getStravaProvider(
  env: Record<string, string | undefined> = process.env,
  fallbackOrigin?: string,
): ActivityProvider | null {
  const clientId = env.STRAVA_CLIENT_ID?.trim();
  const clientSecret = env.STRAVA_CLIENT_SECRET?.trim();
  const base = env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "") || fallbackOrigin?.replace(/\/$/, "") || "";
  const redirectUri = env.STRAVA_REDIRECT_URI?.trim() || (base ? `${base}/api/strava/callback` : "");
  if (!clientId || !clientSecret || !redirectUri) return null;
  return createStravaProvider({
    clientId,
    clientSecret,
    redirectUri,
    verifyToken: env.STRAVA_VERIFY_TOKEN?.trim() || undefined,
    subscriptionId: env.STRAVA_SUBSCRIPTION_ID?.trim() || undefined,
  });
}
