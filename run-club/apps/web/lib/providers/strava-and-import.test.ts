import { describe, expect, it, vi } from "vitest";
import { connectStrava, disconnectProvider, handleStravaWebhook, syncStravaMember } from "../data/intervals-service";
import { SqlStore } from "../data/sql-store";
import { asSql, freshDb, uuidFor } from "../../supabase-tests/pglite";
import { eligibility, isHigroundStart } from "../xp";
import {
  createStravaProvider,
  getStravaProvider,
  isStravaConfigured,
  normalizeStrava,
  parseActivityFile,
  parseStravaToken,
  ProviderAuthError,
  serializeStravaToken,
  verifyStravaWebhook,
} from "./index";

const NOW = Date.parse("2026-11-30T09:00:00+07:00");
const HIGROUND_LAT = -6.1692868;
const HIGROUND_LNG = 106.9751879;

/** Build a valid minimal binary FIT file containing file_id (CASIO G-SHOCK) + session (5 km run at Higround). */
function buildSyntheticFit(opts: {
  manufacturer?: number;
  startUnixS: number;
  lat: number;
  lng: number;
  distanceM: number;
  timerS: number;
  ascentM: number;
}): Uint8Array {
  const FIT_EPOCH = 631065600;
  const DEG_TO_SEMI = 2147483648 / 180;
  const chunks: number[] = [];
  const pushU8 = (v: number) => chunks.push(v & 0xff);
  const pushU16 = (v: number) => { chunks.push(v & 0xff, (v >> 8) & 0xff); };
  const pushU32 = (v: number) => { chunks.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff); };
  const pushS32 = (v: number) => pushU32(v | 0);

  // Local msg 0 -> Global msg 0 (file_id): field 1 (manufacturer, uint16)
  pushU8(0x40); // definition, local 0
  pushU8(0);    // reserved
  pushU8(0);    // little endian
  pushU16(0);   // global msg 0 = file_id
  pushU8(1);    // 1 field
  pushU8(1); pushU8(2); pushU8(0x84); // field 1, size 2, uint16
  // Data msg local 0
  pushU8(0x00);
  pushU16(opts.manufacturer ?? 302); // 302 = CASIO G-SHOCK

  // Local msg 1 -> Global msg 18 (session): start_time(2), lat(3), lng(4), sport(5), timer(8), dist(9), ascent(22)
  pushU8(0x41); // definition, local 1
  pushU8(0);
  pushU8(0);
  pushU16(18);  // session
  pushU8(7);    // 7 fields
  pushU8(2);  pushU8(4); pushU8(0x86); // start_time uint32
  pushU8(3);  pushU8(4); pushU8(0x85); // start_position_lat sint32
  pushU8(4);  pushU8(4); pushU8(0x85); // start_position_long sint32
  pushU8(5);  pushU8(1); pushU8(0x00); // sport enum (1 = running)
  pushU8(8);  pushU8(4); pushU8(0x86); // total_timer_time uint32 (s * 1000)
  pushU8(9);  pushU8(4); pushU8(0x86); // total_distance uint32 (m * 100)
  pushU8(22); pushU8(2); pushU8(0x84); // total_ascent uint16 (m)
  // Data msg local 1
  pushU8(0x01);
  pushU32(opts.startUnixS - FIT_EPOCH);
  pushS32(Math.round(opts.lat * DEG_TO_SEMI));
  pushS32(Math.round(opts.lng * DEG_TO_SEMI));
  pushU8(1); // running
  pushU32(Math.round(opts.timerS * 1000));
  pushU32(Math.round(opts.distanceM * 100));
  pushU16(Math.round(opts.ascentM));

  // 14-byte FIT header + data + 2-byte dummy CRC
  const out = new Uint8Array(14 + chunks.length + 2);
  const dv = new DataView(out.buffer);
  dv.setUint8(0, 14);         // header size
  dv.setUint8(1, 0x20);       // protocol version 2.0
  dv.setUint16(2, 2100, true);// profile version
  dv.setUint32(4, chunks.length, true);
  out[8] = 0x2e; out[9] = 0x46; out[10] = 0x49; out[11] = 0x54; // ".FIT"
  out.set(chunks, 14);
  return out;
}

describe("Strava Direct provider", () => {
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it("detects env configuration cleanly", () => {
    expect(isStravaConfigured({})).toBe(false);
    expect(getStravaProvider({})).toBeNull();
    expect(
      isStravaConfigured({
        STRAVA_CLIENT_ID: "123",
        STRAVA_CLIENT_SECRET: "sec",
        NEXT_PUBLIC_SITE_URL: "https://higround.test",
      }),
    ).toBe(true);
    expect(
      getStravaProvider({
        STRAVA_CLIENT_ID: "123",
        STRAVA_CLIENT_SECRET: "sec",
        NEXT_PUBLIC_SITE_URL: "https://higround.test",
      })?.name,
    ).toBe("strava");
  });

  it("normalizes G-SHOCK Strava GPS runs and blocks manual runs via anti-cheat", () => {
    const gshock = normalizeStrava(
      {
        id: 777001,
        name: "Morning Run GBD-H2000",
        sport_type: "Run",
        start_date: "2026-11-29T23:00:00Z",
        distance: 5200,
        moving_time: 1740,
        total_elevation_gain: 28,
        max_speed: 4.2,
        manual: false,
        upload_id: 99911,
        external_id: "casio_watches_gshock_777.fit",
        start_latlng: [HIGROUND_LAT, HIGROUND_LNG],
      },
      "u1",
    )!;
    expect(gshock).toMatchObject({
      id: "strava:777001",
      source: "STRAVA_DIRECT",
      deviceName: "CASIO G-SHOCK (Strava)",
      distanceM: 5200,
      movingTimeS: 1740,
    });
    expect(isHigroundStart(gshock)).toBe(true);
    expect(eligibility(gshock)).toEqual({ counted: true, flagged: false, reasons: [] });

    const manual = normalizeStrava(
      {
        id: 777002,
        sport_type: "Run",
        start_date: "2026-11-29T23:00:00Z",
        distance: 5000,
        moving_time: 1500,
        manual: true,
      },
      "u1",
    )!;
    expect(manual.deviceName).toBeNull();
    expect(eligibility(manual)).toEqual({ counted: false, flagged: false, reasons: ["no_device"] });
  });

  it("exchanges code, auto-refreshes expired token, and verifies webhooks", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          access_token: "acc-1",
          refresh_token: "ref-1",
          expires_at: 1_700_000_000,
          athlete: { id: 888, firstname: "Andreas", lastname: "HG" },
        }),
      )
      .mockResolvedValueOnce(
        ok({
          access_token: "acc-2",
          refresh_token: "ref-2",
          expires_at: 2_000_000_000,
        }),
      );
    const p = createStravaProvider({
      clientId: "123",
      clientSecret: "sec",
      redirectUri: "https://hg/api/strava/callback",
      verifyToken: "vtok",
      subscriptionId: "55",
      fetchImpl,
    });

    const authUrl = new URL(p.authorizeUrl("st1"));
    expect(authUrl.origin + authUrl.pathname).toBe("https://www.strava.com/oauth/authorize");
    expect(authUrl.searchParams.get("scope")).toBe("read,activity:read_all");

    const tok = await p.exchangeCode("code123");
    expect(tok.athleteId).toBe("888");
    expect(parseStravaToken(tok.accessToken)).toEqual({
      accessToken: "acc-1",
      refreshToken: "ref-1",
      expiresAt: 1_700_000_000,
    });

    const refreshed = await p.refreshIfNeeded!(tok.accessToken, NOW);
    expect(refreshed.changed).toBe(true);
    expect(parseStravaToken(refreshed.token).accessToken).toBe("acc-2");

    const notNeeded = await p.refreshIfNeeded!(refreshed.token, NOW);
    expect(notNeeded.changed).toBe(false);

    expect(
      verifyStravaWebhook(new URLSearchParams("hub.mode=subscribe&hub.verify_token=vtok&hub.challenge=ch99"), "vtok"),
    ).toEqual({ ok: true, challenge: "ch99" });
    expect(
      verifyStravaWebhook(new URLSearchParams("hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=ch99"), "vtok"),
    ).toEqual({ ok: false });

    expect(
      p.parseWebhook({ object_type: "activity", aspect_type: "create", owner_id: 888, object_id: 999, subscription_id: 55 }),
    ).toEqual([{ athleteId: "888", type: "ACTIVITY_CREATE", activityId: "strava:999", timestamp: null }]);
    expect(() =>
      p.parseWebhook({ object_type: "activity", aspect_type: "create", owner_id: 888, object_id: 999, subscription_id: 11 }),
    ).toThrow(ProviderAuthError);
  });

  it("runs multi-provider connect, refresh, sync, webhook & disconnect on Postgres (PGlite)", async () => {
    const db = await freshDb();
    const store = new SqlStore(asSql(db));
    const uid = uuidFor("casio_runner");
    await db.query("insert into auth.users (id) values ($1::uuid)", [uid]);
    await store.addMember({
      id: uid,
      handle: "casio_runner",
      displayName: "Casio Runner",
      avatar: { skin: "#F3C6A5", hair: "#1F1F24", top: "#FF5C00", bottom: "#1F2937", shoes: "#FFFFFF" },
      isPublic: true,
      role: "member",
      pinnedBadges: [],
      waVerifiedAt: null,
      yogaConsentVersion: null,
      joinedAt: new Date(NOW).toISOString(),
    });

    // Existing Intervals.icu connection + Strava Direct connection coexist
    await store.saveIntegration({ userId: uid, provider: "intervals", athleteId: "iv-1", scopes: "ACTIVITY:READ", token: "iv-tok", at: NOW });

    const expiredBundle = serializeStravaToken({ accessToken: "old-acc", refreshToken: "old-ref", expiresAt: 1000 });
    await connectStrava(
      store,
      (await store.member(uid))!,
      { accessToken: expiredBundle, scope: "read,activity:read_all", athleteId: "st-999", athleteName: "Casio Runner" },
      NOW,
    );

    const fetchImpl = vi
      .fn()
      // 1st call: token refresh
      .mockResolvedValueOnce(ok({ access_token: "fresh-acc", refresh_token: "fresh-ref", expires_at: 2_500_000_000 }))
      // 2nd call: listActivities
      .mockResolvedValueOnce(
        ok([
          {
            id: 5551,
            name: "GBD-H2000 5K",
            sport_type: "Run",
            start_date: "2026-11-29T23:00:00Z",
            distance: 5000,
            moving_time: 1680,
            total_elevation_gain: 15,
            max_speed: 3.9,
            manual: false,
            upload_id: 101,
            external_id: "casio_gshock.fit",
            start_latlng: [HIGROUND_LAT, HIGROUND_LNG],
          },
        ]),
      )
      // 3rd call: webhook listActivities (token already fresh, no refresh call!)
      .mockResolvedValueOnce(ok([]))
      // 4th call: deauthorize
      .mockResolvedValueOnce(ok({}));

    const strava = createStravaProvider({ clientId: "1", clientSecret: "2", redirectUri: "https://hg/cb", fetchImpl });

    const sync = await syncStravaMember(store, strava, uid, NOW);
    expect(sync).toEqual({ ok: true, runs: 1 });

    // Refreshed token persisted back into Vault
    const saved = await store.integration(uid, "strava");
    expect(parseStravaToken(saved!.token).accessToken).toBe("fresh-acc");
    expect((await store.userIntegrations(uid)).map((i) => i.provider).sort()).toEqual(["intervals", "strava"]);

    // XP paid for the 5K Higround Start run
    const ledger = await store.ledger(uid);
    expect(ledger.some((e) => e.ruleKey === "higround_start")).toBe(true);

    // Webhook triggers sync cleanly
    const syncedCount = await handleStravaWebhook(
      store,
      strava,
      { object_type: "activity", aspect_type: "create", owner_id: "st-999", object_id: 5552 },
      NOW,
    );
    expect(syncedCount).toBe(1);

    // Disconnecting Strava keeps Intervals integration intact
    await disconnectProvider(store, strava, "strava", (await store.member(uid))!);
    expect(await store.integration(uid, "strava")).toBeNull();
    expect(await store.integration(uid, "intervals")).not.toBeNull();
    await db.close();
  });
});

describe("GPX & FIT file upload importer", () => {
  it("parses a GPX run starting at Higround with deterministic id", () => {
    const pts: string[] = [];
    const startMs = Date.parse("2026-11-30T00:00:00Z");
    // 25 points ~50m apart = ~1.2 km in 6 minutes (5:00/km)
    for (let i = 0; i < 25; i++) {
      const lat = HIGROUND_LAT + i * 0.00045;
      const t = new Date(startMs + i * 15_000).toISOString();
      pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${HIGROUND_LNG.toFixed(6)}"><ele>${10 + i * 0.6}</ele><time>${t}</time></trkpt>`);
    }
    const gpx = `<?xml version="1.0"?><gpx creator="CASIO WATCHES"><trk><name>Pagi di Harapan Indah</name><type>running</type><trkseg>${pts.join("")}</trkseg></trk></gpx>`;
    const bytes = new TextEncoder().encode(gpx);
    const a1 = parseActivityFile("morning.gpx", bytes, "u1");
    const a2 = parseActivityFile("morning.gpx", bytes, "u1");
    expect(a1.id).toBe(a2.id);
    expect(a1.id.startsWith("file:")).toBe(true);
    expect(a1.source).toBe("FILE_UPLOAD");
    expect(a1.deviceName).toBe("CASIO WATCHES");
    expect(a1.type).toBe("Run");
    expect(a1.distanceM).toBeGreaterThan(1100);
    expect(a1.movingTimeS).toBe(360);
    expect(isHigroundStart(a1)).toBe(true);
    expect(eligibility(a1)).toEqual({ counted: true, flagged: false, reasons: [] });
  });

  it("parses a binary FIT file from CASIO G-SHOCK", () => {
    const bytes = buildSyntheticFit({
      manufacturer: 302,
      startUnixS: Math.floor(Date.parse("2026-11-29T23:00:00Z") / 1000),
      lat: HIGROUND_LAT,
      lng: HIGROUND_LNG,
      distanceM: 5000,
      timerS: 1650,
      ascentM: 22,
    });
    const act = parseActivityFile("gbd_h2000_5k.fit", bytes, "u1");
    expect(act).toMatchObject({
      source: "FILE_UPLOAD",
      deviceName: "CASIO G-SHOCK (FIT)",
      type: "Run",
      distanceM: 5000,
      movingTimeS: 1650,
      elevGainM: 22,
    });
    expect(isHigroundStart(act)).toBe(true);
    expect(eligibility(act)).toEqual({ counted: true, flagged: false, reasons: [] });
  });

  it("rejects invalid or unsupported files", () => {
    expect(() => parseActivityFile("notes.txt", new TextEncoder().encode("hello"), "u1")).toThrow(/\.FIT atau \.GPX/);
    expect(() => parseActivityFile("bad.fit", new Uint8Array(20), "u1")).toThrow(/FIT/);
    expect(() => parseActivityFile("empty.gpx", new TextEncoder().encode("<gpx></gpx>"), "u1")).toThrow(/titik GPS/);
  });
});
