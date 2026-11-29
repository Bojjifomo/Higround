"use client";
/**
 * In-World Profile Modal Popup (Roadmap v5 — Fase I).
 * Opens directly inside /world so players can inspect any runner's stats, 31-day heatmap,
 * PB badges, and earned badges without leaving the live pixel world!
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Heatmap31 } from "@/components/Charts";
import { PixelLoader } from "@/components/PixelLoader";
import { sfx } from "@/lib/audio/sfx";
import { dateShort, duration, int, km, pace } from "@/lib/format";
import { PB_BADGE_SPECS, type HeatmapDay, type ProfilePbKey, type ProfilePbResult } from "@/lib/runs";
import type { AvatarColors } from "@/lib/world/sprite";

const ICON: Record<string, string> = {
  shoe: "👟", road: "🛣️", medal: "🏅", pin: "📍", flame: "🔥", lotus: "🪷", star: "🌟", wave: "🌊", pose: "🤸",
};

interface ModalProfileData {
  member: {
    id: string;
    handle: string;
    displayName: string;
    avatar: AvatarColors;
    isPublic: boolean;
    joinedAt: string;
    bio?: string;
    instagram?: string;
  };
  isOwner: boolean;
  hidden: boolean;
  level: {
    level: number;
    title: string;
    totalXp: number;
    xpIntoLevel: number;
    xpToNext: number | null;
  };
  run: {
    weekKm: number;
    monthKm: number;
    totalKm: number;
    runs: number;
    higroundStarts: number;
    groupRunsCount: number;
    uniqueBuddiesCount: number;
    walk: { weekKm: number; totalKm: number; walks: number };
    pbBadges: Partial<Record<ProfilePbKey, ProfilePbResult>>;
    days31: HeatmapDay[];
    recent: {
      id: string;
      startTime: string;
      distanceM: number;
      movingTimeS: number;
      paceSPerKm: number | null;
      isHigroundStart: boolean;
    }[];
  } | null;
  badges: {
    earned: { key: string; name: string; icon: string; category: string; description: string }[];
    totalCount: number;
  };
  eventBadges: { key: string; name: string }[];
}

export function ProfileModal({
  handle,
  onClose,
  onCheer,
}: {
  handle: string;
  onClose: () => void;
  onCheer?: (memberId: string) => void;
}) {
  const [data, setData] = useState<ModalProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cheered, setCheered] = useState(false);
  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState("");
  const [igDraft, setIgDraft] = useState("");
  const [savingBio, setSavingBio] = useState(false);
  const [bioErr, setBioErr] = useState<string | null>(null);
  const [bioSaved, setBioSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    setCheered(false);
    setEditingBio(false);
    setBioErr(null);
    setBioSaved(false);
    fetch(`/api/world/profile/${encodeURIComponent(handle)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((res: { ok?: boolean; profile?: ModalProfileData; error?: string }) => {
        if (!alive) return;
        if (!res.ok || !res.profile) {
          setError(res.error ?? "Profil tidak ditemukan.");
        } else {
          setData(res.profile);
          setBioDraft(res.profile.member.bio ?? "");
          setIgDraft(res.profile.member.instagram ?? "");
        }
      })
      .catch(() => {
        if (alive) setError("Gagal memuat profil. Coba lagi sebentar.");
      });
    return () => { alive = false; };
  }, [handle]);

  const saveBio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingBio) return;
    setSavingBio(true);
    setBioErr(null);
    setBioSaved(false);
    try {
      const res = await fetch("/api/profile/extras", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bio: bioDraft, instagram: igDraft }),
      });
      const json = (await res.json()) as { ok?: boolean; extras?: { bio: string; instagram: string }; error?: string };
      if (!res.ok || !json.ok || !json.extras) {
        setBioErr(json.error ?? "Gagal menyimpan bio.");
        return;
      }
      void sfx.pop(2);
      setData((prev) =>
        prev
          ? {
              ...prev,
              member: {
                ...prev.member,
                bio: json.extras!.bio,
                instagram: json.extras!.instagram,
              },
            }
          : prev,
      );
      setBioDraft(json.extras.bio);
      setIgDraft(json.extras.instagram);
      setEditingBio(false);
      setBioSaved(true);
    } catch {
      setBioErr("Koneksi terputus. Coba lagi ya.");
    } finally {
      setSavingBio(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const xpPct = data
    ? data.level.xpToNext === null
      ? 100
      : Math.round((data.level.xpIntoLevel / (data.level.xpIntoLevel + data.level.xpToNext)) * 100)
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Profil @${handle}`}
    >
      <div
        className="pixel-frame-orange flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-[#FFF8EA] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="flex items-center justify-between gap-2 border-b-2 border-[#2b1d17] bg-[#241917] px-3.5 py-2.5 text-[#FFF8EA]">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-base">🪪</span>
            <h2 className="truncate font-pixel text-base leading-none text-hg-yellow sm:text-lg">
              {data ? data.member.displayName : `@${handle}`}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href={`/u/${handle}`}
              className="rounded border border-hg-yellow/60 bg-white/10 px-2 py-0.5 text-[11px] font-bold text-hg-yellow hover:bg-white/20"
            >
              Full Page ↗
            </Link>
            <button
              type="button"
              onClick={() => { void sfx.select(); onClose(); }}
              aria-label="Tutup profil"
              className="rounded border border-[#FFF8EA]/40 bg-hg-orange px-2.5 py-0.5 text-xs font-black text-white hover:brightness-110"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4">
          {!data && !error && <PixelLoader label="Memuat profil member..." compact />}

          {error && (
            <div className="rounded-xl border-2 border-hg-red bg-white p-4 text-center text-sm font-bold text-hg-red">
              ⚠️ {error}
            </div>
          )}

          {data && (
            <div className="space-y-3.5">
              {/* Identity Hero */}
              <div className="rounded-xl border-2 border-[#2b1d17] bg-[#EFE1C4]/70 p-3">
                <div className="flex items-center gap-3">
                  <div className="shrink-0 rounded-lg border-2 border-[#2b1d17] bg-[#FFF8EA] p-1.5">
                    <Avatar avatar={data.member.avatar} size={62} label={data.member.displayName} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-pixel text-xl leading-none text-[#241917]">
                        {data.member.displayName}
                      </span>
                      <span className="text-xs font-bold text-neutral-600">@{data.member.handle}</span>
                    </div>
                    <div className="mt-1 inline-flex items-center gap-1.5 rounded bg-[#241917] px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-hg-yellow">
                      <span>Lv {data.level.level}</span>
                      <span>·</span>
                      <span>{data.level.title}</span>
                      <span>·</span>
                      <span>{data.level.totalXp.toLocaleString("id-ID")} XP</span>
                    </div>
                    <div className="mt-1.5 h-2 w-full max-w-xs overflow-hidden rounded-full border border-[#2b1d17] bg-white">
                      <div
                        className="h-full bg-gradient-to-r from-hg-orange to-hg-yellow transition-transform"
                        style={{ width: `${xpPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Bio + Instagram Social Link */}
                {(data.member.bio || data.member.instagram) && !editingBio && (
                  <div className="mt-2.5 space-y-1.5 border-t border-[#2b1d17]/15 pt-2">
                    {data.member.bio && (
                      <p className="text-pretty text-xs leading-relaxed text-[#241917]">
                        {data.member.bio}
                      </p>
                    )}
                    {data.member.instagram && (
                      <a
                        href={`https://instagram.com/${encodeURIComponent(data.member.instagram)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-[#2b1d17] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#C13584] hover:bg-[#FFF8EA]"
                      >
                        <span>📸</span>
                        <span>@{data.member.instagram}</span>
                        <span className="text-[10px]">↗</span>
                      </a>
                    )}
                  </div>
                )}

                {bioSaved && !editingBio && (
                  <p className="mt-2 text-[11px] font-bold text-emerald-700">
                    ✓ Bio &amp; Instagram berhasil disimpan!
                  </p>
                )}

                {/* Inline Bio & Instagram Editor (Owner only) */}
                {data.isOwner && editingBio && (
                  <form onSubmit={saveBio} className="mt-2.5 space-y-2 border-t border-[#2b1d17]/15 pt-2.5">
                    <div>
                      <label htmlFor="hg-bio-input" className="block text-[11px] font-bold text-[#241917]">
                        Bio Singkat (maks 160 karakter)
                      </label>
                      <textarea
                        id="hg-bio-input"
                        value={bioDraft}
                        onChange={(e) => setBioDraft(e.target.value)}
                        maxLength={160}
                        rows={2}
                        placeholder="Contoh: Suka Americano dingin & Sunday Long Run pace santai ☕🏃"
                        className="mt-1 w-full rounded-lg border-2 border-[#2b1d17] bg-white px-2.5 py-1.5 text-xs text-[#241917]"
                      />
                    </div>
                    <div>
                      <label htmlFor="hg-ig-input" className="block text-[11px] font-bold text-[#241917]">
                        Instagram (tanpa @ atau paste link)
                      </label>
                      <input
                        id="hg-ig-input"
                        value={igDraft}
                        onChange={(e) => setIgDraft(e.target.value)}
                        maxLength={60}
                        placeholder="username_ig_kamu"
                        className="mt-1 w-full rounded-lg border-2 border-[#2b1d17] bg-white px-2.5 py-1.5 text-xs text-[#241917]"
                      />
                    </div>
                    {bioErr && (
                      <p role="alert" className="rounded border border-hg-red bg-white px-2 py-1 text-[11px] font-bold text-hg-red">
                        ⚠️ {bioErr}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => { setEditingBio(false); setBioErr(null); }}
                        className="rounded-md px-2.5 py-1 text-xs font-bold text-neutral-700 hover:underline"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={savingBio}
                        className="pixel-btn rounded-md bg-hg-orange px-3 py-1 text-xs font-bold text-white disabled:opacity-50"
                      >
                        {savingBio ? "Menyimpan..." : "Simpan Bio"}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Action Strip */}
              <div className="flex flex-wrap items-center gap-2">
                {data.isOwner ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void sfx.select();
                        setEditingBio((v) => !v);
                        setBioSaved(false);
                      }}
                      className="pixel-btn rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#241917]"
                    >
                      ✏️ {editingBio ? "Tutup Edit" : "Edit Bio & IG"}
                    </button>
                    <Link
                      href="/create?next=%2Fworld"
                      className="pixel-btn rounded-lg bg-hg-yellow px-3 py-1.5 text-xs font-bold text-[#241917]"
                    >
                      🎨 Ganti Karakter
                    </Link>
                    <Link
                      href="/share"
                      className="pixel-btn rounded-lg bg-hg-navy px-3 py-1.5 text-xs font-bold text-white"
                    >
                      🎬 Bikin IG Story
                    </Link>
                    <Link
                      href={`/u/${data.member.handle}`}
                      className="pixel-btn rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#241917]"
                    >
                      ⚙️ Sync Jam
                    </Link>
                  </>
                ) : (
                  onCheer && (
                    <button
                      type="button"
                      onClick={() => {
                        onCheer(data.member.id);
                        setCheered(true);
                      }}
                      className="pixel-btn rounded-lg bg-hg-yellow px-3 py-1.5 text-xs font-bold text-[#241917]"
                    >
                      {cheered ? "🔥 Semangat Terkirim!" : "👏 Kirim Semangat di Dunia"}
                    </button>
                  )
                )}
              </div>

              {data.hidden ? (
                <div className="rounded-xl border-2 border-[#2b1d17]/30 bg-white p-4 text-center text-sm text-neutral-600">
                  🔒 {data.member.displayName} memilih menjadikan detail larinya privat.
                </div>
              ) : (
                data.run && (
                  <>
                    {/* Core Running Stats */}
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      <StatBox label="Minggu Ini" value={`${km(data.run.weekKm)}`} unit="km" highlight />
                      <StatBox label="Bulan Ini" value={`${km(data.run.monthKm)}`} unit="km" />
                      <StatBox label="Total Lari" value={`${km(data.run.totalKm)}`} unit="km" />
                      <StatBox label="Sesi Lari" value={int(data.run.runs)} />
                      <StatBox label="Start HG" value={int(data.run.higroundStarts)} />
                    </div>

                    {/* Walk & Buddy strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#4FA88B] bg-[#EEF9F4] px-3 py-2 text-xs">
                      <span className="font-bold text-[#2F7D4B]">
                        🚶 Walk: {km(data.run.walk.weekKm)} km minggu ini · {km(data.run.walk.totalKm)} km total
                      </span>
                      {data.run.groupRunsCount > 0 && (
                        <span className="font-bold text-hg-orange">
                          🤝 {data.run.groupRunsCount}× lari bareng
                        </span>
                      )}
                    </div>

                    {/* Personal Bests */}
                    <div>
                      <h3 className="mb-1.5 text-xs font-extrabold uppercase tracking-wider text-neutral-600">
                        🏅 Personal Best
                      </h3>
                      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                        {PB_BADGE_SPECS.map((spec) => {
                          const pb = data.run!.pbBadges[spec.key];
                          return (
                            <div
                              key={spec.key}
                              className={`rounded-lg border-2 p-2 text-center ${
                                pb
                                  ? "border-[#2b1d17] bg-hg-yellow/40"
                                  : "border-dashed border-neutral-300 bg-white/60 opacity-60"
                              }`}
                            >
                              <div className="font-pixel text-sm leading-none text-[#241917]">{spec.shortLabel}</div>
                              <div className="mt-1 font-mono text-[10px] font-bold text-neutral-700">
                                {pb ? duration(pb.timeS) : "—"}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* 31-Day Activity Heatmap */}
                    <div>
                      <h3 className="mb-1.5 text-xs font-extrabold uppercase tracking-wider text-neutral-600">
                        🗓️ Aktivitas 31 Hari Terakhir
                      </h3>
                      <div className="rounded-xl border border-[#E7DCC4] bg-white p-2.5">
                        <Heatmap31 days={data.run.days31} />
                      </div>
                    </div>

                    {/* Recent Runs */}
                    {data.run.recent.length > 0 && (
                      <div>
                        <h3 className="mb-1.5 text-xs font-extrabold uppercase tracking-wider text-neutral-600">
                          🏃 Lari Terbaru
                        </h3>
                        <div className="divide-y divide-[#EFE6D3] rounded-xl border border-[#E7DCC4] bg-white text-xs">
                          {data.run.recent.map((r) => (
                            <div key={r.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                              <div className="min-w-0 truncate">
                                <span className="font-bold text-[#241917]">{km(r.distanceM / 1000)} km</span>{" "}
                                <span className="text-neutral-500">
                                  ({pace(r.paceSPerKm)}/km) · {dateShort(r.startTime)}
                                </span>
                                {r.isHigroundStart && (
                                  <span className="ml-1 rounded bg-hg-orange/15 px-1 py-0.5 text-[10px] font-bold text-hg-orange">
                                    📍 HG
                                  </span>
                                )}
                              </div>
                              <span className="shrink-0 font-mono font-bold text-neutral-700">
                                {duration(r.movingTimeS)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Earned Badges */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-neutral-600">
                          🎖️ Badge Terbuka
                        </h3>
                        <span className="text-[11px] font-bold text-neutral-500">
                          {data.badges.earned.length} / {data.badges.totalCount}
                        </span>
                      </div>
                      {data.badges.earned.length === 0 && data.eventBadges.length === 0 ? (
                        <p className="text-xs text-neutral-500">Belum ada badge terbuka — yuk mulai ngopi &amp; lari!</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {data.badges.earned.map((b) => (
                            <span
                              key={b.key}
                              title={b.description}
                              className="rounded-md border border-[#2b1d17]/40 bg-white px-2 py-0.5 text-[11px] font-bold text-[#241917]"
                            >
                              {ICON[b.icon] ?? "🏅"} {b.name}
                            </span>
                          ))}
                          {data.eventBadges.map((b) => (
                            <span
                              key={b.key}
                              className="rounded-md border border-hg-violet bg-white px-2 py-0.5 text-[11px] font-bold text-hg-violet"
                            >
                              🎟️ {b.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatBox({ label, value, unit, highlight = false }: { label: string; value: string; unit?: string; highlight?: boolean }) {
  return (
    <div
      className={`rounded-lg border-2 p-2 text-center ${
        highlight ? "border-[#2b1d17] bg-[#FFF1E6]" : "border-[#E7DCC4] bg-white"
      }`}
    >
      <div className="font-mono text-base font-black leading-none text-[#241917] sm:text-lg">
        {value}
        {unit && <span className="ml-0.5 text-[10px] font-bold text-neutral-500">{unit}</span>}
      </div>
      <div className="mt-1 text-[10px] font-bold text-neutral-600">{label}</div>
    </div>
  );
}
