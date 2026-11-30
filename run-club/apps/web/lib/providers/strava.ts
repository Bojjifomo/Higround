/**
 * Strava Direct OAuth provider (for G-SHOCK GBD-H2000 via CASIO WATCHES, Apple Watch, Huawei, Amazfit, etc.).
 *
 * Why direct Strava instead of Strava-via-Intervals.icu:
 *  - Strava API forbids intermediaries (like Intervals.icu) from forwarding Strava-sourced activities to 3rd-party apps.
 *  - Connecting Higround Run Club directly to Strava API is officially permitted and auto-syncs any watch that pushes to Strava.
 *  - Compliance reminder: never send STRAVA_DIRECT activities to external AI/ML models, and show "Powered by Strava" in the UI.
 *
 * Token bundle: Strava access tokens expire every 6 hours, so we serialize
 * `{ accessToken, refreshToken, expiresAt }` as JSON inside the single Vault secret slot and auto-refresh on sync.
 */
import { timingSafeEqual } from "node:crypto";
import type { Activity } from "../xp/types";
import {
  ProviderAuthError, ProviderError, type ActivityProvider, type TokenResult, type WebhookEvent,
} from "./types";

const AUTHORIZE_URL = "https://www.strava.com/oauth/authorize";
const TOKEN_URL = "https://www.strava.com/oauth/token";
const DEAUTHORIZE_URL = "https://www.strava.com/oauth/deauthorize";
const API = "https://www.strava.com/api/v3";
export const STRAVA_SCOPE = "read,activity:read_all";
const UA = "Mozilla/5.0 (compatible; HigroundRunClub/0.1)";
const REFRESH_BUFFER_S = 300;
const MAX_PAGES = 5;

export interface StravaConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  verifyToken?: string;
  subscriptionId?: string;
  fetchImpl?: typeof fetch;
  /** Offset assumed when an activity only has a local start time (club is in WIB). */
  localOffset?: string;
}

export interface StravaTokenBundle {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // unix seconds
}

export function serializeStravaToken(b: StravaTokenBundle): string {
  return JSON.stringify(b);
}

export function parseStravaToken(raw: string): StravaTokenBundle {
  try {
    const parsed = JSON.parse(raw) as Partial<StravaTokenBundle>;
    if (typeof parsed.accessToken === "string" && parsed.accessToken) {
      return {
        accessToken: parsed.accessToken,
        refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : "",
        expiresAt: typeof parsed.expiresAt === "number" ? parsed.expiresAt : 0,
      };
    }
  } catch {
    // Plain access token fallback (tests)
  }
  return { accessToken: raw, refreshToken: "", expiresAt: Number.MAX_SAFE_INTEGER };
}

/** Map Strava sport_type / type to the club's canonical activity type strings. */
function canonicalSport(raw: Record<string, unknown>): string {
  const s = String(raw.sport_type ?? raw.type ?? "").trim();
  const map: Record<string, string> = {
    Run: "Run",
    TrailRun: "TrailRun",
    VirtualRun: "VirtualRun",
    Walk: "Walk",
    Hike: "Hike",
    Ride: "Ride",
    VirtualRide: "VirtualRide",
    Yoga: "Yoga",
  };
  return map[s] ?? s;
}

/**
 * Strava summary lists omit `device_name` (only detailed GET has it), so for non-manual GPS/upload
 * recordings we infer the watch/ecosystem from `external_id` or mark it as a verified Strava GPS recording.
 * Manual entries (`manual === true`) always return null so anti-cheat rejects manually typed runs.
 */
function inferStravaDevice(raw: Record<string, unknown>): string | null {
  if (raw.manual === true) return null;
  if (typeof raw.device_name === "string" && raw.device_name.trim()) return raw.device_name.trim();
  const ext = typeof raw.external_id === "string" ? raw.external_id.toLowerCase() : "";
  if (ext.includes("casio") || ext.includes("gshock") || ext.includes("g-shock")) return "CASIO G-SHOCK (Strava)";
  if (ext.includes("garmin")) return "Garmin (Strava)";
  if (ext.includes("coros")) return "COROS (Strava)";
  if (ext.includes("apple") || ext.includes("healthkit")) return "Apple Watch (Strava)";
  if (ext.includes("huawei")) return "Huawei Watch (Strava)";
  if (ext.includes("zepp") || ext.includes("amazfit") || ext.includes("huami")) return "Amazfit (Strava)";
  if (ext.includes("polar")) return "Polar (Strava)";
  if (ext.includes("suunto")) return "Suunto (Strava)";
  if (ext.includes("wahoo")) return "Wahoo (Strava)";
  if (ext.includes("samsung") || ext.includes("shealth")) return "Samsung Watch (Strava)";
  if (ext.includes("xiaomi") || ext.includes("mi_fitness")) return "Xiaomi Watch (Strava)";
  const hasUpload = raw.upload_id != null || Boolean(ext);
  const latlng = Array.isArray(raw.start_latlng) && raw.start_latlng.length === 2;
  const hasHr = raw.has_heartrate === true;
  if (hasUpload || latlng || hasHr) return "GPS Watch / App (Strava)";
  return null;
}

/** Strava SummaryActivity / DetailedActivity JSON → app Activity. */
export function normalizeStrava(raw: Record<string, unknown>, userId: string, localOffset = "+07:00"): Activity | null {
  if (!raw || raw.id == null) return null;
  const startUtc = typeof raw.start_date === "string" ? raw.start_date : null;
  const startLocal = typeof raw.start_date_local === "string" ? raw.start_date_local : null;
  const startTime = startUtc ?? (startLocal ? `${startLocal.slice(0, 19)}${localOffset}` : null);
  if (!startTime) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const latlng = Array.isArray(raw.start_latlng) ? raw.start_latlng : null;
  const maxSpeed = num(raw.max_speed);
  return {
    id: `strava:${String(raw.id)}`,
    userId,
    type: canonicalSport(raw),
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 120) : null,
    source: "STRAVA_DIRECT",
    deviceName: inferStravaDevice(raw),
    startTime,
    distanceM: num(raw.distance) ?? 0,
    movingTimeS: num(raw.moving_time) ?? num(raw.elapsed_time) ?? 0,
    elevGainM: num(raw.total_elevation_gain) ?? 0,
    maxSpeedKmh: maxSpeed == null ? null : maxSpeed * 3.6,
    startLat: latlng && typeof latlng[0] === "number" ? latlng[0] : null,
    startLng: latlng && typeof latlng[1] === "number" ? latlng[1] : null,
  };
}

function dateToUnixStart(ymd: string, offset = "+07:00"): number {
  return Math.floor(Date.parse(`${ymd}T00:00:00${offset}`) / 1000);
}

function dateToUnixEnd(ymd: string, offset = "+07:00"): number {
  return Math.floor(Date.parse(`${ymd}T23:59:59${offset}`) / 1000);
}

export function createStravaProvider(cfg: StravaConfig): ActivityProvider {
  const f = cfg.fetchImpl ?? fetch;
  const offset = cfg.localOffset ?? "+07:00";

  async function call(url: string, init: RequestInit = {}): Promise<unknown> {
    const res = await f(url, { ...init, headers: { "User-Agent": UA, Accept: "application/json", ...(init.headers ?? {}) } });
    const text = await res.text();
    if (res.status === 401 || res.status === 403) throw new ProviderAuthError(`strava ${res.status}: ${text.slice(0, 200)}`);
    if (!res.ok) throw new ProviderError(`strava ${res.status}: ${text.slice(0, 200)}`, res.status);
    return text ? JSON.parse(text) : null;
  }

  return {
    name: "strava",

    authorizeUrl(state) {
      const q = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        response_type: "code",
        approval_prompt: "auto",
        scope: STRAVA_SCOPE,
        state,
      });
      return `${AUTHORIZE_URL}?${q}`;
    },

    async exchangeCode(code): Promise<TokenResult> {
      const body = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        grant_type: "authorization_code",
      });
      const r = (await call(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      })) as {
        access_token?: string;
        refresh_token?: string;
        expires_at?: number;
        athlete?: { id?: string | number; firstname?: string; lastname?: string; username?: string };
      };
      if (!r?.access_token || !r?.refresh_token || r?.athlete?.id == null) {
        throw new ProviderError("strava token response missing fields");
      }
      const fullName = [r.athlete.firstname, r.athlete.lastname].filter(Boolean).join(" ").trim() || r.athlete.username || null;
      return {
        accessToken: serializeStravaToken({
          accessToken: r.access_token,
          refreshToken: r.refresh_token,
          expiresAt: Number(r.expires_at ?? 0),
        }),
        scope: STRAVA_SCOPE,
        athleteId: String(r.athlete.id),
        athleteName: fullName,
      };
    },

    async refreshIfNeeded(token, nowMs) {
      const bundle = parseStravaToken(token);
      if (!bundle.refreshToken || bundle.expiresAt > Math.floor(nowMs / 1000) + REFRESH_BUFFER_S) {
        return { token, changed: false };
      }
      const body = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: bundle.refreshToken,
        grant_type: "refresh_token",
      });
      const r = (await call(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      })) as { access_token?: string; refresh_token?: string; expires_at?: number };
      if (!r?.access_token || !r?.refresh_token) {
        throw new ProviderAuthError("strava refresh failed");
      }
      return {
        token: serializeStravaToken({
          accessToken: r.access_token,
          refreshToken: r.refresh_token,
          expiresAt: Number(r.expires_at ?? 0),
        }),
        changed: true,
      };
    },

    async listActivities(token, userId, oldest, newest) {
      const { accessToken } = parseStravaToken(token);
      const after = dateToUnixStart(oldest, offset);
      const before = newest ? dateToUnixEnd(newest, offset) : undefined;
      const out: Activity[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const q = new URLSearchParams({ after: String(after), per_page: "100", page: String(page) });
        if (before != null) q.set("before", String(before));
        const rows = (await call(`${API}/athlete/activities?${q}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        })) as Record<string, unknown>[];
        if (!Array.isArray(rows) || rows.length === 0) break;
        for (const r of rows) {
          const a = normalizeStrava(r, userId, offset);
          if (a) out.push(a);
        }
        if (rows.length < 100) break;
      }
      return out;
    },

    async disconnect(token) {
      const { accessToken } = parseStravaToken(token);
      if (!accessToken) return;
      const body = new URLSearchParams({ access_token: accessToken });
      await call(DEAUTHORIZE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      }).catch(() => undefined);
    },

    parseWebhook(body): WebhookEvent[] {
      const b = body as {
        object_type?: string;
        aspect_type?: string;
        object_id?: string | number;
        owner_id?: string | number;
        subscription_id?: string | number;
        event_time?: number;
        updates?: { authorized?: string };
      } | null;
      if (!b || b.owner_id == null) return [];
      if (cfg.subscriptionId) {
        const given = String(b.subscription_id ?? "");
        const expected = cfg.subscriptionId;
        if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
          throw new ProviderAuthError("invalid strava subscription_id");
        }
      }
      const ts = typeof b.event_time === "number" ? new Date(b.event_time * 1000).toISOString() : null;
      if (b.object_type === "athlete" && b.updates?.authorized === "false") {
        return [{ athleteId: String(b.owner_id), type: "APP_DEAUTHORIZED", activityId: null, timestamp: ts }];
      }
      if (b.object_type === "activity") {
        const aspect = String(b.aspect_type ?? "update").toUpperCase();
        return [{
          athleteId: String(b.owner_id),
          type: `ACTIVITY_${aspect}`,
          activityId: b.object_id != null ? `strava:${String(b.object_id)}` : null,
          timestamp: ts,
        }];
      }
      return [];
    },
  };
}

/** Verify Strava webhook subscription GET challenge (`hub.mode`, `hub.verify_token`, `hub.challenge`). */
export function verifyStravaWebhook(
  params: URLSearchParams,
  verifyToken: string | undefined,
): { ok: true; challenge: string } | { ok: false } {
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token") ?? "";
  const challenge = params.get("hub.challenge") ?? "";
  if (mode !== "subscribe" || !challenge || !verifyToken) return { ok: false };
  if (token.length !== verifyToken.length || !timingSafeEqual(Buffer.from(token), Buffer.from(verifyToken))) {
    return { ok: false };
  }
  return { ok: true, challenge };
}
