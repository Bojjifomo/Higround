"use client";
import { useFormStatus } from "react-dom";
import { Button, Panel } from "@/components/ui";
import type { Integration } from "@/lib/data/store";
import { dateLong } from "@/lib/format";
import { deleteAccount, disconnectNow, disconnectStravaNow, syncNow, syncStravaNow } from "../../actions";
import { FileUploadForm } from "./FileUploadForm";

function SyncButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <Button disabled={pending}>{pending ? "Menyinkronkan..." : label}</Button>;
}

const INTERVALS_NOTE: Record<string, { text: string; err: boolean }> = {
  connected: { text: "Intervals.icu tersambung! Lari 12 minggu terakhir sudah ditarik.", err: false },
  denied: { text: "Kamu membatalkan izin di Intervals.icu.", err: true },
  expired: { text: "Sesi sambung Intervals.icu kedaluwarsa (cookie OAuth hilang/habis). Coba lagi.", err: true },
  duplicate: { text: "Akun Intervals.icu ini sudah tersambung ke member Higround lain.", err: true },
  oauth_error: { text: "OAuth Intervals.icu ditolak atau gagal tukar token. Pastikan kredensial app Intervals.icu & Redirect URI aktif.", err: true },
  config_error: { text: "Konfigurasi INTERVALS_REDIRECT_URI di server belum valid. Hubungi admin.", err: true },
  failed: { text: "Gagal menyimpan sambungan ke Intervals.icu. Coba lagi sebentar lagi.", err: true },
  sync_failed: { text: "Intervals.icu tersambung, tapi sync pertama gagal. Tekan Sync Intervals.", err: true },
};

const STRAVA_NOTE: Record<string, { text: string; err: boolean }> = {
  connected: { text: "Strava tersambung! Lari 12 minggu terakhir sudah ditarik.", err: false },
  denied: { text: "Kamu membatalkan izin di Strava.", err: true },
  expired: { text: "Sesi sambung Strava kedaluwarsa, coba lagi.", err: true },
  failed: { text: "Gagal menyambung ke Strava. Coba lagi sebentar lagi.", err: true },
  sync_failed: { text: "Strava tersambung, tapi sync pertama gagal. Tekan Sync Strava.", err: true },
  unconfigured: { text: "Kredensial Strava belum diisi di server (.env.local).", err: true },
};

/** Owner-only: Strava Direct, Intervals.icu, manual .FIT/.GPX upload, and account deletion. */
export function Connection({
  intervalsInteg,
  stravaInteg,
  stravaConfigured,
  intervalsNote,
  stravaNote,
  handle,
  welcome,
  isMock = false,
}: {
  intervalsInteg: Integration | null;
  stravaInteg: Integration | null;
  stravaConfigured: boolean;
  intervalsNote?: string;
  stravaNote?: string;
  handle: string;
  welcome: boolean;
  isMock?: boolean;
}) {
  const anyConnected = Boolean(intervalsInteg || stravaInteg);
  const rawIv = intervalsNote ? INTERVALS_NOTE[intervalsNote] : null;
  const ivFeedback = intervalsInteg && rawIv?.err && intervalsNote !== "sync_failed" ? null : rawIv;
  const rawSt = stravaNote ? STRAVA_NOTE[stravaNote] : null;
  const stFeedback = stravaInteg && rawSt?.err && stravaNote !== "sync_failed" ? null : rawSt;
  const profilePath = `/u/${handle}`;
  const intervalsHref = `/api/intervals/connect?next=${encodeURIComponent(profilePath)}&from=${encodeURIComponent(profilePath)}`;
  const stravaHref = `/api/strava/connect?next=${encodeURIComponent(profilePath)}`;

  return (
    <Panel title="Sambungan Jam & Aktivitas Lari">
      {welcome && !anyConnected && (
        <p className="mb-3 font-bold">
          Langkah terakhir: sambungkan Strava atau Intervals.icu (atau upload file .FIT/.GPX) supaya lari kamu jadi XP.
        </p>
      )}
      {stFeedback && (
        <p
          role={stFeedback.err ? "alert" : "status"}
          className={`mb-2 rounded border-2 px-3 py-1.5 text-xs font-bold ${
            stFeedback.err ? "border-hg-red bg-white text-hg-red" : "border-emerald-700 bg-emerald-50 text-emerald-900"
          }`}
        >
          {stFeedback.err ? "⚠️ " : "✅ "}
          {stFeedback.text}
        </p>
      )}
      {ivFeedback && (
        <p
          role={ivFeedback.err ? "alert" : "status"}
          className={`mb-2 rounded border-2 px-3 py-1.5 text-xs font-bold ${
            ivFeedback.err ? "border-hg-red bg-white text-hg-red" : "border-emerald-700 bg-emerald-50 text-emerald-900"
          }`}
        >
          {ivFeedback.err ? "⚠️ " : "✅ "}
          {ivFeedback.text}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {/* Strava Direct */}
        <div className="rounded-md border-2 border-black bg-white p-3 text-sm space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">Strava (Langsung)</span>
            <span className="rounded bg-[#FC4C02] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
              Powered by Strava
            </span>
          </div>
          <p className="text-xs text-neutral-600">
            Cocok untuk <b>G-SHOCK GBD-H2000 (CASIO WATCHES)</b>, Apple Watch, Huawei, Amazfit, Xiaomi, Samsung, &amp; semua jam yang sync ke Strava.
          </p>
          {stravaInteg ? (
            <div className="space-y-2">
              <p className="text-xs">
                Tersambung (Atlet <b>#{stravaInteg.athleteId}</b>). Sync terakhir:{" "}
                <b>{stravaInteg.lastSyncedAt ? dateLong(stravaInteg.lastSyncedAt) : "belum"}</b>.{" "}
                <span className="text-[11px] text-neutral-500">(Auto-sync tiap ≥15 menit)</span>
              </p>
              {stravaInteg.syncError && <p className="text-xs font-bold text-hg-red">{stravaInteg.syncError}</p>}
              <div className="flex flex-wrap gap-2">
                <form action={syncStravaNow}><SyncButton label="Sync Strava" /></form>
                <form action={disconnectStravaNow}><Button variant="danger">Putuskan Strava</Button></form>
              </div>
            </div>
          ) : stravaConfigured ? (
            <a
              href={stravaHref}
              className="inline-block rounded-md border-2 border-black bg-[#FC4C02] px-3 py-1.5 text-xs font-bold text-white shadow-[3px_3px_0_#111] hover:brightness-110"
            >
              Sambung Strava →
            </a>
          ) : (
            <p className="rounded border border-dashed border-neutral-400 bg-hg-cream/60 px-2.5 py-1.5 text-xs text-neutral-700">
              Admin belum mengisi <code>STRAVA_CLIENT_ID</code> &amp; <code>STRAVA_CLIENT_SECRET</code> di server.
            </p>
          )}
        </div>

        {/* Intervals.icu */}
        <div className="rounded-md border-2 border-black bg-white p-3 text-sm space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">Intervals.icu</span>
            <span className="rounded border border-black bg-hg-cream px-1.5 py-0.5 text-[10px] font-bold">
              Direct Watch
            </span>
          </div>
          <p className="text-xs text-neutral-600">
            Cocok untuk <b>Garmin, COROS, Polar, Suunto, Wahoo</b> yang sync langsung ke Intervals.icu.
          </p>
          {isMock && !intervalsInteg && (
            <p className="rounded border border-black/25 bg-hg-yellow/40 px-2 py-1 text-[11px] text-neutral-800">
              ℹ️ <b>Mode Simulasi aktif</b> (klik sambungkan untuk test data simulasi).
            </p>
          )}
          {intervalsInteg ? (
            <div className="space-y-2">
              <p className="text-xs">
                Tersambung (Atlet <b>{intervalsInteg.athleteId}</b>). Sync terakhir:{" "}
                <b>{intervalsInteg.lastSyncedAt ? dateLong(intervalsInteg.lastSyncedAt) : "belum"}</b>.{" "}
                <span className="text-[11px] text-neutral-500">(Auto-sync tiap ≥15 menit)</span>
              </p>
              {intervalsInteg.syncError && <p className="text-xs font-bold text-hg-red">{intervalsInteg.syncError}</p>}
              <div className="flex flex-wrap gap-2">
                <form action={syncNow}><SyncButton label="Sync Intervals" /></form>
                <form action={disconnectNow}><Button variant="danger">Putuskan Intervals</Button></form>
              </div>
            </div>
          ) : (
            <a
              href={intervalsHref}
              className="inline-block rounded-md border-2 border-black bg-hg-orange px-3 py-1.5 text-xs font-bold text-white shadow-[3px_3px_0_#111] hover:brightness-105"
            >
              Sambungkan Intervals.icu →
            </a>
          )}
        </div>
      </div>

      {/* Universal .FIT / .GPX Upload */}
      <div className="mt-3 rounded-md border-2 border-dashed border-black/50 bg-hg-cream/50 p-3 space-y-1.5">
        <p className="text-xs font-bold text-black">Upload file lari manual (.FIT / .GPX)</p>
        <p className="text-xs text-neutral-600">
          Jalur cadangan universal untuk semua jam (termasuk export dari Strava Web, HealthFit, atau RunGap). Upload file yang sama tidak akan dihitung ganda.
        </p>
        <FileUploadForm />
      </div>

      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-hg-red">Hapus akun</summary>
        <form action={deleteAccount} className="mt-2 flex flex-wrap items-center gap-2">
          <span>Ketik <b>{handle}</b> untuk menghapus akun, semua lari, XP, dan klaim yoga secara permanen:</span>
          <input name="confirm" className="rounded border-2 border-neutral-300 px-2 py-1" aria-label="Ketik ID profil untuk konfirmasi" />
          <Button variant="danger">Hapus permanen</Button>
        </form>
      </details>
    </Panel>
  );
}
