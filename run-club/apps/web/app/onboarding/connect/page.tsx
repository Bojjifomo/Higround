import Link from "next/link";
import { redirect } from "next/navigation";
import { Panel } from "@/components/ui";
import { currentMember, getStore } from "@/lib/data";
import { getProvider, isStravaConfigured } from "@/lib/providers";
import { OnboardingStepper } from "@/components/OnboardingStepper";

export const dynamic = "force-dynamic";

const INTERVALS_NOTE: Record<string, string> = {
  denied: "Kamu membatalkan izin di Intervals.icu. Kamu bisa coba lagi atau pilih Strava.",
  expired: "Sesi sambung Intervals.icu kedaluwarsa (cookie OAuth hilang/habis). Coba klik Sambungkan lagi.",
  duplicate: "Akun Intervals.icu ini sudah tersambung ke member Higround lain.",
  oauth_error: "OAuth Intervals.icu ditolak atau token gagal ditukar. Pastikan kredensial app Intervals.icu & Redirect URI sudah aktif.",
  config_error: "Konfigurasi INTERVALS_REDIRECT_URI di server belum valid. Hubungi admin.",
  failed: "Gagal menyimpan sambungan Intervals.icu ke server. Coba lagi sebentar lagi atau lewati dulu.",
};

const STRAVA_NOTE: Record<string, string> = {
  denied: "Kamu membatalkan izin di Strava. Kamu bisa coba lagi atau lewati dulu.",
  expired: "Sesi sambung Strava kedaluwarsa, coba lagi.",
  failed: "Gagal menyambung ke Strava. Coba lagi sebentar lagi.",
  unconfigured: "Kredensial Strava belum aktif di server. Kamu bisa pakai Intervals.icu atau lewati dulu.",
};

export default async function OnboardingConnect({
  searchParams,
}: {
  searchParams: Promise<{ intervals?: string; strava?: string }>;
}) {
  const me = await currentMember();
  if (!me) redirect("/login");
  const { intervals, strava } = await searchParams;
  const integs = await (await getStore()).userIntegrations(me.id);
  if (integs.length > 0) {
    const connected = integs[0].provider === "strava" ? "strava=connected" : "intervals=connected";
    redirect(`/create?welcome=1&${connected}`);
  }
  const isMock = getProvider().name === "intervals-mock";
  const stravaReady = isStravaConfigured();

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <OnboardingStepper step={2} />
      <Panel title="Sambungkan jam lari (Opsional)">
        <div className="mb-4 flex items-center gap-3 rounded-md border-2 border-black bg-hg-cream p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/assets/world/mascot/guide_idle.png"
            alt="Maskot Higround"
            width={56}
            height={56}
            className="shrink-0 [image-rendering:pixelated]"
          />
          <p className="text-sm text-neutral-800">
            <b>Higround:</b>{" "}
            <i>
              &ldquo;Halo <b>{me.displayName}</b>! Pilih sambung lewat <b>Strava</b> (untuk G-SHOCK, Apple Watch, Huawei, Amazfit, dll) atau <b>Intervals.icu</b> biar lari kamu otomatis jadi XP. Belum pakai jam? Santai — tinggal lewati dulu, kamu tetap bisa bikin karakter &amp; kumpulin Brew Stamps!&rdquo;
            </i>
          </p>
        </div>

        {strava && STRAVA_NOTE[strava] && (
          <p role="alert" className="mb-3 rounded border-2 border-hg-red bg-white px-3 py-2 text-xs font-bold text-hg-red">
            ⚠️ {STRAVA_NOTE[strava]}
          </p>
        )}
        {intervals && INTERVALS_NOTE[intervals] && (
          <p role="alert" className="mb-3 rounded border-2 border-hg-red bg-white px-3 py-2 text-xs font-bold text-hg-red">
            ⚠️ {INTERVALS_NOTE[intervals]}
          </p>
        )}

        {isMock && (
          <p className="mb-3 rounded border-2 border-black/30 bg-hg-yellow/40 px-3 py-2 text-xs font-medium text-neutral-800">
            ℹ️ <b>Mode Simulasi Intervals.icu aktif</b> (kredensial OAuth Intervals.icu belum dipasang di server). Klik sambungkan untuk mencoba data lari simulasi, atau lewati dulu.
          </p>
        )}

        <div className="space-y-3 text-sm">
          {/* Option 1: Strava Direct */}
          <div className="rounded-md border-2 border-black bg-white p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-bold text-black">Opsi 1 · Strava (Direkomendasikan)</p>
              <span className="rounded bg-[#FC4C02] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                Powered by Strava
              </span>
            </div>
            <p className="text-xs text-neutral-700">
              Otomatis tarik lari dari <b>G-SHOCK GBD-H2000 (CASIO WATCHES)</b>, Apple Watch, Huawei, Amazfit, Samsung, Xiaomi, Garmin, COROS — cukup konek jam kamu ke Strava lalu sambung di sini.
            </p>
            {stravaReady ? (
              <a
                href="/api/strava/connect?next=%2Fcreate%3Fwelcome%3D1"
                className="inline-block rounded-md border-2 border-black bg-[#FC4C02] px-4 py-2 text-sm font-bold text-white shadow-[3px_3px_0_#111] hover:translate-x-[-1px] hover:translate-y-[-1px]"
              >
                Sambung Strava →
              </a>
            ) : (
              <p className="text-xs text-neutral-500">
                Menunggu admin mengaktifkan kunci API Strava di server.
              </p>
            )}
          </div>

          {/* Option 2: Intervals.icu */}
          <div className="rounded-md border-2 border-black/40 bg-white p-3 space-y-2">
            <p className="font-bold text-black">Opsi 2 · Intervals.icu</p>
            <p className="text-xs text-neutral-700">
              Untuk pengguna Garmin, COROS, Polar, Suunto, atau Wahoo yang sudah pakai Intervals.icu. Lari 12 minggu terakhir otomatis ditarik.
            </p>
            <a
              href="/api/intervals/connect?next=%2Fcreate%3Fwelcome%3D1&from=%2Fonboarding%2Fconnect"
              className="inline-block rounded-md border-2 border-black bg-hg-orange px-4 py-2 text-sm font-bold text-white shadow-[3px_3px_0_#111] hover:translate-x-[-1px] hover:translate-y-[-1px]"
            >
              ⌚ Sambungkan Intervals.icu
            </a>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Link
              href="/create?welcome=1"
              className="rounded-md border-2 border-black bg-hg-yellow px-4 py-2 text-sm font-bold text-[#241917] shadow-[3px_3px_0_#111] hover:translate-x-[-1px] hover:translate-y-[-1px]"
            >
              Nanti aja — langsung bikin karakter →
            </Link>
            <span className="text-[11px] text-neutral-500">Bisa juga upload file .FIT / .GPX nanti di profil.</span>
          </div>
        </div>
      </Panel>
    </div>
  );
}
