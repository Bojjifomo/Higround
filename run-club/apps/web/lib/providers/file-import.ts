/**
 * Pure-TypeScript `.GPX` and binary `.FIT` activity file importer.
 * Gives members on closed-ecosystem watches (G-SHOCK GBD-H2000, Huawei, Amazfit, Xiaomi, Apple Watch)
 * a zero-dependency fallback to upload exported run files directly to Higround Run Club.
 *
 * Every imported file gets a deterministic ID (`file:<sha256-16>`), so re-uploading the same file
 * is 100% idempotent and never double-pays XP.
 */
import { createHash } from "node:crypto";
import { haversineM } from "../xp";
import type { Activity } from "../xp/types";

export const MAX_ACTIVITY_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB

const FIT_EPOCH_UNIX_S = 631065600; // 1989-12-31T00:00:00Z
const SEMICIRCLE_TO_DEG = 180 / 2147483648;

const FIT_MANUFACTURERS: Record<number, string> = {
  1: "Garmin",
  15: "Dynastream",
  23: "Suunto",
  32: "Wahoo",
  123: "Polar",
  255: "Watch/App",
  260: "Zwift",
  265: "Strava",
  281: "Wahoo",
  294: "COROS",
  302: "CASIO G-SHOCK",
};

function fileId(bytes: Uint8Array): string {
  return `file:${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`;
}

function mapGpxType(raw: string | null): string {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return "Run";
  if (s.includes("trail")) return "TrailRun";
  if (s.includes("virtual") || s.includes("treadmill")) return "VirtualRun";
  if (s.includes("run") || s === "9") return "Run";
  if (s.includes("walk") || s === "10") return "Walk";
  if (s.includes("hike")) return "Hike";
  if (s.includes("ride") || s.includes("cycl") || s.includes("bik") || s === "1") return "Ride";
  return "Run";
}

function decodeXmlEntities(s: string): string {
  return s
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .trim();
}

/** Parse a `.gpx` XML buffer into a normalized Activity. */
export function parseGpx(bytes: Uint8Array, userId: string, filename = "activity.gpx"): Activity {
  const xml = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (!/<gpx[\s>]/i.test(xml)) throw new Error("File GPX tidak valid (tag <gpx> tidak ditemukan).");

  const creatorMatch = xml.match(/<gpx\b[^>]*\bcreator=["']([^"']+)["']/i);
  const trkSection = xml.match(/<trk\b[\s\S]*?<\/trk>/i)?.[0] ?? xml;
  const nameMatch = trkSection.match(/<name>([\s\S]*?)<\/name>/i);
  const typeMatch = trkSection.match(/<type>([\s\S]*?)<\/type>/i);

  const ptRegex = /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>/gi;
  const pts: { lat: number; lng: number; ele: number | null; timeMs: number | null }[] = [];
  let m: RegExpExecArray | null;
  while ((m = ptRegex.exec(xml)) !== null) {
    const attrs = m[1];
    const body = m[2];
    const latM = attrs.match(/\blat=["']([^"']+)["']/i);
    const lonM = attrs.match(/\blon=["']([^"']+)["']/i);
    if (!latM || !lonM) continue;
    const lat = Number(latM[1]);
    const lng = Number(lonM[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const eleM = body.match(/<ele>([^<]+)<\/ele>/i);
    const timeM = body.match(/<time>([^<]+)<\/time>/i);
    const ele = eleM && Number.isFinite(Number(eleM[1])) ? Number(eleM[1]) : null;
    const t = timeM ? Date.parse(timeM[1].trim()) : Number.NaN;
    pts.push({ lat, lng, ele, timeMs: Number.isFinite(t) ? t : null });
  }

  if (pts.length < 2) throw new Error("File GPX tidak memiliki cukup titik GPS (minimal 2 trkpt).");
  const firstTimed = pts.find((p) => p.timeMs != null);
  const lastTimed = [...pts].reverse().find((p) => p.timeMs != null);
  if (!firstTimed || !lastTimed || firstTimed.timeMs == null || lastTimed.timeMs == null) {
    throw new Error("File GPX tidak memiliki timestamp (<time>) sehingga durasi tidak dapat diverifikasi.");
  }

  let distanceM = 0;
  let movingTimeS = 0;
  let elevGainM = 0;
  let maxSpeedKmh: number | null = null;
  let lastEle = pts[0].ele;

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const d = haversineM(a.lat, a.lng, b.lat, b.lng);
    if (d < 500) distanceM += d; // guard against corrupt single-sample GPS jumps
    if (b.ele != null && lastEle != null) {
      const de = b.ele - lastEle;
      if (de > 0.5 && de < 50) elevGainM += de;
      if (Math.abs(de) > 0.5) lastEle = b.ele;
    } else if (b.ele != null) {
      lastEle = b.ele;
    }
    if (a.timeMs != null && b.timeMs != null) {
      const dt = (b.timeMs - a.timeMs) / 1000;
      if (dt > 0 && dt <= 30) {
        const speedMs = d / dt;
        if (speedMs >= 0.5) movingTimeS += dt;
        // Require >= 3s window to avoid single-second GPS jitter false flags
        if (dt >= 3 && speedMs < 20) {
          const kmh = speedMs * 3.6;
          if (maxSpeedKmh == null || kmh > maxSpeedKmh) maxSpeedKmh = kmh;
        }
      }
    }
  }

  const elapsedS = Math.max(0, (lastTimed.timeMs - firstTimed.timeMs) / 1000);
  if (movingTimeS <= 0) movingTimeS = elapsedS;
  if (distanceM < 100 || movingTimeS < 30) {
    throw new Error("Aktivitas GPX terlalu pendek (minimal 0,1 km dan 30 detik).");
  }

  const rawName = nameMatch ? decodeXmlEntities(nameMatch[1]) : filename.replace(/\.gpx$/i, "");
  const deviceName = creatorMatch ? decodeXmlEntities(creatorMatch[1]).slice(0, 80) : "GPX Upload";

  return {
    id: fileId(bytes),
    userId,
    type: mapGpxType(typeMatch ? decodeXmlEntities(typeMatch[1]) : null),
    name: rawName ? rawName.slice(0, 120) : null,
    source: "FILE_UPLOAD",
    deviceName,
    startTime: new Date(firstTimed.timeMs).toISOString(),
    distanceM: Math.round(distanceM),
    movingTimeS: Math.round(movingTimeS),
    elevGainM: Math.round(elevGainM),
    maxSpeedKmh: maxSpeedKmh != null ? Number(maxSpeedKmh.toFixed(2)) : null,
    startLat: pts[0].lat,
    startLng: pts[0].lng,
  };
}

interface FitFieldDef {
  num: number;
  size: number;
  baseType: number;
}

interface FitMsgDef {
  globalNum: number;
  arch: number; // 0 = little endian, 1 = big endian
  fields: FitFieldDef[];
  devBytes: number;
}

function readFitField(view: DataView, offset: number, f: FitFieldDef, littleEndian: boolean): number | string | null {
  const t = f.baseType & 0x1f;
  if (offset + f.size > view.byteLength) return null;
  if (t === 7) {
    // null-terminated UTF-8 string
    const slice = new Uint8Array(view.buffer, view.byteOffset + offset, f.size);
    const zero = slice.indexOf(0);
    const s = new TextDecoder("utf-8").decode(zero >= 0 ? slice.subarray(0, zero) : slice).trim();
    return s || null;
  }
  if (f.size === 1) {
    const v = t === 1 ? view.getInt8(offset) : view.getUint8(offset);
    if ((t === 0 || t === 2) && v === 0xff) return null;
    if (t === 1 && v === 0x7f) return null;
    return v;
  }
  if (f.size === 2) {
    const v = t === 3 ? view.getInt16(offset, littleEndian) : view.getUint16(offset, littleEndian);
    if (t === 4 && v === 0xffff) return null;
    if (t === 3 && v === 0x7fff) return null;
    return v;
  }
  if (f.size === 4) {
    if (t === 8) {
      const v = view.getFloat32(offset, littleEndian);
      return Number.isFinite(v) ? v : null;
    }
    const v = t === 5 ? view.getInt32(offset, littleEndian) : view.getUint32(offset, littleEndian);
    if (t === 6 && v === 0xffffffff) return null;
    if (t === 5 && v === 0x7fffffff) return null;
    return v;
  }
  return null;
}

function mapFitSport(sport: number | null, subSport: number | null): string {
  if (sport === 1) {
    if (subSport === 3) return "TrailRun";
    if (subSport === 1 || subSport === 58) return "VirtualRun";
    return "Run";
  }
  if (sport === 2) return "Ride";
  if (sport === 11) return "Walk";
  if (sport === 17) return "Hike";
  if (sport === 43) return "Yoga";
  return "Run";
}

/** Parse a binary Garmin/Casio/Strava `.fit` buffer into a normalized Activity. */
export function parseFit(bytes: Uint8Array, userId: string, filename = "activity.fit"): Activity {
  if (bytes.byteLength < 14) throw new Error("File FIT terlalu kecil atau rusak.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint8(0);
  if (headerSize < 12 || headerSize > bytes.byteLength) throw new Error("Header file FIT tidak valid.");
  const magic = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (magic !== ".FIT") throw new Error("File bukan format .FIT yang valid.");

  const dataSize = view.getUint32(4, true);
  const dataEnd = Math.min(bytes.byteLength, headerSize + dataSize);
  let pos = headerSize;

  const defs = new Map<number, FitMsgDef>();
  let manufacturer: number | null = null;
  let productName: string | null = null;

  // Session summary fields (global msg 18)
  let sessStartTs: number | null = null;
  let sessStartLat: number | null = null;
  let sessStartLng: number | null = null;
  let sessSport: number | null = null;
  let sessSubSport: number | null = null;
  let sessTimerS: number | null = null;
  let sessElapsedS: number | null = null;
  let sessDistanceM: number | null = null;
  let sessMaxSpeedMs: number | null = null;
  let sessAscentM: number | null = null;

  // Fallback from record messages (global msg 20)
  let recFirstTs: number | null = null;
  let recLastTs: number | null = null;
  let recFirstLat: number | null = null;
  let recFirstLng: number | null = null;
  let recLastDistM: number | null = null;
  let recMaxSpeedMs: number | null = null;

  while (pos < dataEnd) {
    const hdr = view.getUint8(pos++);
    const isCompressedTs = (hdr & 0x80) !== 0;
    const isDef = !isCompressedTs && (hdr & 0x40) !== 0;
    const hasDev = isDef && (hdr & 0x20) !== 0;
    const localNum = isCompressedTs ? (hdr >> 5) & 0x03 : hdr & 0x0f;

    if (isDef) {
      if (pos + 5 > dataEnd) break;
      pos++; // reserved
      const arch = view.getUint8(pos++);
      const littleEndian = arch === 0;
      const globalNum = view.getUint16(pos, littleEndian);
      pos += 2;
      const numFields = view.getUint8(pos++);
      const fields: FitFieldDef[] = [];
      for (let i = 0; i < numFields && pos + 3 <= dataEnd; i++) {
        fields.push({ num: view.getUint8(pos), size: view.getUint8(pos + 1), baseType: view.getUint8(pos + 2) });
        pos += 3;
      }
      let devBytes = 0;
      if (hasDev && pos < dataEnd) {
        const numDev = view.getUint8(pos++);
        for (let i = 0; i < numDev && pos + 3 <= dataEnd; i++) {
          devBytes += view.getUint8(pos + 1);
          pos += 3;
        }
      }
      defs.set(localNum, { globalNum, arch, fields, devBytes });
      continue;
    }

    const def = defs.get(localNum);
    if (!def) break;
    const littleEndian = def.arch === 0;
    const vals = new Map<number, number | string>();
    for (const f of def.fields) {
      if (pos + f.size > dataEnd) { pos = dataEnd; break; }
      const v = readFitField(view, pos, f, littleEndian);
      if (v != null) vals.set(f.num, v);
      pos += f.size;
    }
    pos += def.devBytes;

    if (def.globalNum === 0) {
      // file_id
      const m = vals.get(1);
      if (typeof m === "number") manufacturer = m;
      const pn = vals.get(8);
      if (typeof pn === "string") productName = pn;
    } else if (def.globalNum === 18) {
      // session
      const st = vals.get(2);
      if (typeof st === "number" && sessStartTs == null) sessStartTs = st;
      const lat = vals.get(3);
      const lng = vals.get(4);
      if (typeof lat === "number" && typeof lng === "number" && sessStartLat == null) {
        sessStartLat = lat * SEMICIRCLE_TO_DEG;
        sessStartLng = lng * SEMICIRCLE_TO_DEG;
      }
      const sp = vals.get(5);
      if (typeof sp === "number") sessSport = sp;
      const ssp = vals.get(6);
      if (typeof ssp === "number") sessSubSport = ssp;
      const el = vals.get(7);
      if (typeof el === "number") sessElapsedS = (sessElapsedS ?? 0) + el / 1000;
      const tm = vals.get(8);
      if (typeof tm === "number") sessTimerS = (sessTimerS ?? 0) + tm / 1000;
      const dist = vals.get(9);
      if (typeof dist === "number") sessDistanceM = (sessDistanceM ?? 0) + dist / 100;
      const msp = vals.get(125) ?? vals.get(15);
      if (typeof msp === "number") sessMaxSpeedMs = Math.max(sessMaxSpeedMs ?? 0, msp / 1000);
      const asc = vals.get(22);
      if (typeof asc === "number") sessAscentM = (sessAscentM ?? 0) + asc;
    } else if (def.globalNum === 20) {
      // record
      const ts = vals.get(253);
      if (typeof ts === "number") {
        if (recFirstTs == null) recFirstTs = ts;
        recLastTs = ts;
      }
      const lat = vals.get(0);
      const lng = vals.get(1);
      if (typeof lat === "number" && typeof lng === "number" && recFirstLat == null) {
        recFirstLat = lat * SEMICIRCLE_TO_DEG;
        recFirstLng = lng * SEMICIRCLE_TO_DEG;
      }
      const dist = vals.get(5);
      if (typeof dist === "number") recLastDistM = dist / 100;
      const sp = vals.get(73) ?? vals.get(6);
      if (typeof sp === "number" && sp / 1000 < 20) recMaxSpeedMs = Math.max(recMaxSpeedMs ?? 0, sp / 1000);
    }
  }

  const startFitTs = sessStartTs ?? recFirstTs;
  if (startFitTs == null) throw new Error("File FIT tidak memiliki timestamp aktivitas.");
  const distanceM = sessDistanceM ?? recLastDistM ?? 0;
  const movingTimeS = sessTimerS ?? sessElapsedS ?? (recFirstTs != null && recLastTs != null ? recLastTs - recFirstTs : 0);
  if (distanceM < 100 || movingTimeS < 30) {
    throw new Error("Aktivitas FIT terlalu pendek (minimal 0,1 km dan 30 detik).");
  }

  const maxSpeedMs = sessMaxSpeedMs ?? recMaxSpeedMs;
  const mfgName = manufacturer != null ? FIT_MANUFACTURERS[manufacturer] ?? `Device #${manufacturer}` : null;
  const deviceName = productName || (mfgName ? `${mfgName} (FIT)` : "FIT Watch Upload");

  return {
    id: fileId(bytes),
    userId,
    type: mapFitSport(sessSport, sessSubSport),
    name: filename.replace(/\.fit$/i, "").slice(0, 120) || "Lari (FIT)",
    source: "FILE_UPLOAD",
    deviceName,
    startTime: new Date((startFitTs + FIT_EPOCH_UNIX_S) * 1000).toISOString(),
    distanceM: Math.round(distanceM),
    movingTimeS: Math.round(movingTimeS),
    elevGainM: Math.round(sessAscentM ?? 0),
    maxSpeedKmh: maxSpeedMs != null ? Number((maxSpeedMs * 3.6).toFixed(2)) : null,
    startLat: sessStartLat ?? recFirstLat,
    startLng: sessStartLng ?? recFirstLng,
  };
}

/** Auto-detect `.fit` or `.gpx` and parse into a normalized Activity. */
export function parseActivityFile(filename: string, bytes: Uint8Array, userId: string): Activity {
  if (bytes.byteLength === 0) throw new Error("File kosong.");
  if (bytes.byteLength > MAX_ACTIVITY_FILE_BYTES) throw new Error("Ukuran file maksimal 10 MB.");
  const lower = filename.toLowerCase();
  if (lower.endsWith(".gpx")) return parseGpx(bytes, userId, filename);
  if (lower.endsWith(".fit")) return parseFit(bytes, userId, filename);
  // Sniff magic bytes if extension is missing
  if (bytes.byteLength >= 12 && String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === ".FIT") {
    return parseFit(bytes, userId, filename);
  }
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 200));
  if (head.includes("<gpx")) return parseGpx(bytes, userId, filename);
  throw new Error("Format file harus .FIT atau .GPX.");
}
