"use client";
import { useActionState, useEffect, useState } from "react";
import { Avatar, type AvatarCrop } from "@/components/Avatar";
import { SpringBounce } from "@/components/SpringUI";
import { Button } from "@/components/ui";
import { saveAvatar, type FormState } from "@/app/actions";
import { sfx } from "@/lib/audio/sfx";
import {
  ANIM_FRAMES, AVATAR_OPTIONS, AVATAR_PALETTES, normalizeAvatar, randomAvatar,
  type AnimPose, type AvatarColors, type NormalizedAvatar,
} from "@/lib/world/sprite";

type TabKey = "face" | "hair" | "top" | "bottom" | "shoes" | "headwear" | "accessory";

const TABS: { key: TabKey; label: string; icon: string; colorField: keyof typeof AVATAR_PALETTES; colorLabel: string }[] = [
  { key: "face", label: "Wajah", icon: "😤", colorField: "skin", colorLabel: "Warna Kulit" },
  { key: "hair", label: "Rambut", icon: "💇", colorField: "hair", colorLabel: "Warna Rambut" },
  { key: "top", label: "Atasan", icon: "👕", colorField: "top", colorLabel: "Warna Baju" },
  { key: "bottom", label: "Bawahan", icon: "🩳", colorField: "bottom", colorLabel: "Warna Celana" },
  { key: "shoes", label: "Sepatu", icon: "👟", colorField: "shoes", colorLabel: "Warna Sepatu" },
  { key: "headwear", label: "Topi & Topeng", icon: "🎭", colorField: "headwearColor", colorLabel: "Warna Topi / Topeng" },
  { key: "accessory", label: "Aksesori", icon: "👓", colorField: "accessoryColor", colorLabel: "Warna Aksesori" },
];

const POSES: { id: AnimPose; label: string }[] = [
  { id: "idle", label: "Idle" },
  { id: "walk", label: "Jalan" },
  { id: "run", label: "Lari" },
  { id: "sit", label: "Ngopi" },
  { id: "stretch", label: "Stretch" },
  { id: "yoga", label: "Yoga" },
];

export function CharacterCreator({
  initial,
  displayName,
  handle,
  welcome,
  intervalsNote,
  nextPath,
}: {
  initial: AvatarColors;
  displayName: string;
  handle: string;
  welcome: boolean;
  intervalsNote?: string;
  nextPath: string;
}) {
  const [avatar, setAvatar] = useState<NormalizedAvatar>(() => normalizeAvatar(initial));
  const [bounceTick, setBounceTick] = useState(0);
  const [tab, setTab] = useState<TabKey>("hair");
  const [pose, setPose] = useState<AnimPose>("walk");
  const [flip, setFlip] = useState(false);
  const [frame, setFrame] = useState(0);
  const [mascotLine, setMascotLine] = useState<string>(() =>
    intervalsNote === "connected"
      ? "Mantap! Jam kamu udah nyambung & lari 12 minggu terakhir ditarik. Sekarang bikin karakter pixel kamu buat masuk Dunia Higround!"
      : welcome
        ? `Halo ${displayName}! Yuk pilih gaya rambut, outfit lari, dan aksesori karakter pixel kamu sebelum masuk Dunia Higround.`
        : "Mau ganti outfit lari atau gaya rambut? Perubahan langsung tampil di Dunia Higround!",
  );
  const [state, formAction, pending] = useActionState<FormState, FormData>(saveAvatar, null);

  useEffect(() => {
    const ms = pose === "run" ? 115 : pose === "walk" ? 165 : 420;
    const id = setInterval(() => {
      setFrame((f) => (f + 1) % ANIM_FRAMES[pose]);
    }, ms);
    return () => clearInterval(id);
  }, [pose]);

  const activeTab = TABS.find((t) => t.key === tab)!;
  const swatches = AVATAR_PALETTES[activeTab.colorField];
  const currentColor = avatar[activeTab.colorField];

  const patch = (p: Partial<NormalizedAvatar>, note?: string) => {
    setAvatar((prev) => ({ ...prev, ...p }));
    setBounceTick((n) => {
      void sfx.pop(n + 1);
      return n + 1;
    });
    if (note) setMascotLine(note);
  };

  const handleRandom = () => {
    setAvatar(randomAvatar());
    setBounceTick((n) => n + 1);
    void sfx.dice();
    const quips = [
      "Kece banget! Siap start dari Higround nih!",
      "Wih, gaya barunya bikin pace makin kencang!",
      "Cocok buat ngopi abis Sunday Long Run!",
      "Outfit baru, semangat PB baru!",
    ];
    setMascotLine(quips[Math.floor(Math.random() * quips.length)]);
  };

  return (
    <form
      action={formAction}
      className="flex h-[calc(100dvh-64px)] flex-col gap-2 overflow-hidden lg:h-auto lg:gap-4 lg:overflow-visible"
    >
      <input type="hidden" name="avatar" value={JSON.stringify(avatar)} />
      <input type="hidden" name="next" value={nextPath} />

      {/* Mascot guide bar (desktop only so mobile keeps 100% space for preview + controls) */}
      <div className="hidden items-center gap-3 rounded-lg border-4 border-black bg-[#FFFDF7] p-3 shadow-[4px_4px_0_#111] lg:flex">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={intervalsNote === "connected" ? "/assets/world/mascot/guide_cheer.png" : "/assets/world/mascot/guide_idle.png"}
          alt="Maskot Higround"
          width={58}
          height={58}
          className="shrink-0 [image-rendering:pixelated]"
        />
        <div className="min-w-0 flex-1 text-sm">
          <div className="font-pixel text-base leading-none text-hg-orange">HIGROUND</div>
          <p className="mt-1 text-neutral-800">&ldquo;{mascotLine}&rdquo;</p>
        </div>
      </div>

      {/* Main SnowHex-inspired pixel creator frame (Mobile: zero-scroll split-pane; Desktop: 2-column) */}
      <div className="pixel-frame flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-[#D9B88C] p-2 sm:p-3 lg:block lg:p-4">
        <div className="flex min-h-0 flex-1 flex-col gap-2 lg:grid lg:grid-cols-[1.05fr_1fr] lg:gap-4">
          {/* TOP / LEFT: Checkerboard Live Preview Stage (Pinned on iPhone — never scrolls away!) */}
          <div className="pixel-frame flex shrink-0 flex-col justify-between rounded-lg bg-[#F5E7CE] p-2 lg:p-3">
            {/* Top stage bar */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="truncate rounded border-2 border-[#3B261C] bg-[#FFFDF7] px-2 py-0.5 font-pixel text-xs leading-tight sm:text-sm">
                {displayName} <span className="font-sans text-[11px] font-bold text-neutral-500">@{handle}</span>
              </div>
              <div className="flex shrink-0 gap-1">
                <button
                  type="button"
                  onClick={() => setFlip((f) => !f)}
                  className="rounded border-2 border-[#3B261C] bg-[#FFFDF7] px-2 py-0.5 text-[11px] font-bold shadow-[2px_2px_0_#3B261C] hover:bg-hg-cream active:translate-y-[1px] lg:px-2.5 lg:py-1 lg:text-xs"
                  title="Putar arah karakter"
                >
                  ⇄ Putar
                </button>
                <button
                  type="button"
                  onClick={handleRandom}
                  className="rounded border-2 border-[#3B261C] bg-hg-yellow px-2 py-0.5 text-[11px] font-bold shadow-[2px_2px_0_#3B261C] hover:brightness-95 active:translate-y-[1px] lg:px-2.5 lg:py-1 lg:text-xs"
                  title="Acak karakter"
                >
                  🎲 Acak
                </button>
              </div>
            </div>

            {/* Pixel checkerboard stage */}
            <div
              className="relative my-1.5 flex h-[136px] flex-col items-center justify-center rounded-md border-3 border-[#5C3A28] sm:h-[160px] lg:my-3 lg:h-auto lg:min-h-[250px] lg:border-4"
              style={{
                backgroundImage:
                  "repeating-conic-gradient(#EFE0C4 0% 25%, #E3CFAF 0% 50%)",
                backgroundSize: "20px 20px",
              }}
            >
              {/* Soft ground shadow + Kairosoft squash-and-stretch spring bounce! */}
              <div className="relative flex flex-col items-center">
                <SpringBounce triggerKey={bounceTick}>
                  <div className="lg:hidden">
                    <Avatar
                      avatar={avatar}
                      size={108}
                      pose={pose}
                      frame={frame}
                      flip={flip}
                      label={`Preview karakter ${displayName}`}
                    />
                  </div>
                  <div className="hidden lg:block">
                    <Avatar
                      avatar={avatar}
                      size={164}
                      pose={pose}
                      frame={frame}
                      flip={flip}
                      label={`Preview karakter ${displayName}`}
                    />
                  </div>
                </SpringBounce>
                <div className="-mt-2.5 h-3 w-20 rounded-full bg-black/20 lg:-mt-3 lg:h-4 lg:w-28" />
              </div>

              <span className="absolute bottom-1.5 right-1.5 rounded border border-[#5C3A28] bg-[#FFFDF7]/90 px-1.5 py-0.5 font-pixel text-[10px] text-[#3B261C] lg:bottom-2 lg:right-2 lg:px-2 lg:text-xs">
                {POSES.find((p) => p.id === pose)?.label.toUpperCase()}
              </span>
            </div>

            {/* Animation pose switcher (single scrollable row on mobile) */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 lg:flex-wrap lg:justify-center lg:gap-1.5">
              {POSES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => { setPose(p.id); setFrame(0); }}
                  className={`shrink-0 rounded border-2 border-[#3B261C] px-2 py-0.5 text-[11px] font-bold transition-colors lg:px-2.5 lg:py-1 lg:text-xs ${
                    pose === p.id
                      ? "bg-hg-orange text-white shadow-[2px_2px_0_#3B261C]"
                      : "bg-[#FFFDF7] text-[#3B261C] hover:bg-hg-cream"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* BOTTOM / RIGHT: Category Tabs + Color Swatches + Scrollable Style Picker */}
          <div className="flex min-h-0 flex-1 flex-col gap-1.5 lg:gap-3">
            {/* Compact Color Swatches Panel */}
            <div className="shrink-0 rounded-lg border-3 border-[#3B261C] bg-[#F5E7CE] px-2.5 py-2 lg:border-4 lg:p-3">
              <div className="mb-1.5 flex items-center justify-between lg:mb-2">
                <span className="font-pixel text-xs uppercase tracking-wide text-[#3B261C] lg:text-sm">
                  {activeTab.colorLabel}
                </span>
                <span className="rounded border border-[#3B261C]/30 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold">
                  {currentColor}
                </span>
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-0.5 lg:flex-wrap lg:gap-2">
                {swatches.map((hex) => {
                  const selected = currentColor.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => patch({ [activeTab.colorField]: hex } as Partial<NormalizedAvatar>)}
                      aria-label={`Pilih warna ${hex}`}
                      aria-pressed={selected}
                      className={`relative h-7 w-7 shrink-0 rounded-md border-2 border-[#3B261C] transition-transform lg:h-9 lg:w-9 ${
                        selected ? "scale-105 ring-2 ring-white shadow-[2px_2px_0_#3B261C] lg:scale-110" : "hover:scale-105"
                      }`}
                      style={{ backgroundColor: hex }}
                    >
                      {selected && (
                        <>
                          <span className="pointer-events-none absolute -left-0.5 -top-0.5 h-1.5 w-1.5 border-l-2 border-t-2 border-black lg:-left-1 lg:-top-1 lg:h-2 lg:w-2" />
                          <span className="pointer-events-none absolute -right-0.5 -top-0.5 h-1.5 w-1.5 border-r-2 border-t-2 border-black lg:-right-1 lg:-top-1 lg:h-2 lg:w-2" />
                          <span className="pointer-events-none absolute -bottom-0.5 -left-0.5 h-1.5 w-1.5 border-b-2 border-l-2 border-black lg:-bottom-1 lg:-left-1 lg:h-2 lg:w-2" />
                          <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 border-b-2 border-r-2 border-black lg:-bottom-1 lg:-right-1 lg:h-2 lg:w-2" />
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category Tabs + Scrollable Visual Option Grid */}
            <div className="flex min-h-0 flex-1 flex-col rounded-lg border-3 border-[#3B261C] bg-[#F5E7CE] p-2 lg:border-4 lg:p-3">
              {/* Single-row horizontal folder tabs on mobile; wrapped on desktop */}
              <div
                role="tablist"
                aria-label="Kategori karakter"
                className="mb-2 flex shrink-0 gap-1 overflow-x-auto pb-0.5 lg:mb-3 lg:flex-wrap"
              >
                {TABS.map((t) => {
                  const active = tab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTab(t.key)}
                      className={`shrink-0 rounded-t-md border-2 border-[#3B261C] px-2 py-1 text-[11px] font-bold transition-all lg:px-2.5 lg:text-xs ${
                        active
                          ? "bg-hg-orange text-white shadow-[2px_2px_0_#3B261C]"
                          : "bg-[#EAD4B0] text-[#3B261C] hover:bg-[#FFFDF7]"
                      }`}
                    >
                      <span className="mr-1" aria-hidden>{t.icon}</span>
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {/* Internally scrollable Visual Tile Grid (so preview stays fixed!) */}
              <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
                <StyleOptionGrid tab={tab} avatar={avatar} onPatch={patch} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Save Bar (Always pinned under your thumb on iPhone!) */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border-3 border-black bg-[#FFFDF7] px-3 py-2 shadow-[3px_3px_0_#111] lg:border-4 lg:p-3 lg:shadow-[4px_4px_0_#111]">
        <p className="hidden text-xs text-neutral-600 lg:block">
          Karakter kamu langsung dipakai di <b>Dunia Higround (/world)</b>, profil, dan papan member.
        </p>
        <div className="flex w-full items-center justify-end gap-2 lg:w-auto">
          {state && !state.ok && <span role="alert" className="text-xs font-bold text-hg-red">{state.message}</span>}
          <Button disabled={pending} className="w-full py-2 font-pixel text-base tracking-wide lg:w-auto lg:px-5">
            {pending
              ? "Menyimpan..."
              : welcome
                ? "Simpan & Masuk Dunia Higround →"
                : "Simpan Karakter"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function StyleOptionGrid({
  tab,
  avatar,
  onPatch,
}: {
  tab: TabKey;
  avatar: NormalizedAvatar;
  onPatch: (p: Partial<NormalizedAvatar>, note?: string) => void;
}) {
  const configMap: Record<TabKey, {
    field: "eyeStyle" | "hairStyle" | "topStyle" | "bottomStyle" | "shoeStyle" | "headwear" | "accessory";
    options: readonly { id: string; label: string }[];
    crop: AvatarCrop;
    size: number;
  }> = {
    face: { field: "eyeStyle", options: AVATAR_OPTIONS.eyeStyle, crop: "head", size: 58 },
    hair: { field: "hairStyle", options: AVATAR_OPTIONS.hairStyle, crop: "head", size: 58 },
    top: { field: "topStyle", options: AVATAR_OPTIONS.topStyle, crop: "torso", size: 62 },
    bottom: { field: "bottomStyle", options: AVATAR_OPTIONS.bottomStyle, crop: "legs", size: 58 },
    shoes: { field: "shoeStyle", options: AVATAR_OPTIONS.shoeStyle, crop: "feet", size: 60 },
    headwear: { field: "headwear", options: AVATAR_OPTIONS.headwear, crop: "head", size: 58 },
    accessory: { field: "accessory", options: AVATAR_OPTIONS.accessory, crop: "full", size: 48 },
  };
  const { field, options, crop, size } = configMap[tab];

  return (
    <div className="grid grid-cols-4 gap-1.5 lg:grid-cols-3 lg:gap-2 xl:grid-cols-4">
      {options.map((opt) => {
        const selected = avatar[field] === opt.id;
        const previewAvatar: NormalizedAvatar = {
          ...avatar,
          [field]: opt.id,
          // Keep full masks out of the way while browsing face/hair options
          ...(tab === "face" && (avatar.headwear === "mask_luchador" || avatar.headwear === "mask_cat")
            ? { headwear: "none" as const }
            : {}),
        };
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onPatch({ [field]: opt.id } as Partial<NormalizedAvatar>)}
            aria-pressed={selected}
            className={`relative flex flex-col items-center justify-between rounded-md border-2 p-1 text-center transition-all lg:p-2 ${
              selected
                ? "border-hg-orange bg-[#FFFDF7] shadow-[2px_2px_0_#FF5F0E] lg:shadow-[3px_3px_0_#FF5F0E]"
                : "border-[#5C3A28]/50 bg-[#EFE0C4] hover:border-[#3B261C] hover:bg-[#FFFDF7]"
            }`}
          >
            {selected && (
              <>
                <span className="pointer-events-none absolute left-0.5 top-0.5 h-1.5 w-1.5 border-l-2 border-t-2 border-black lg:h-2 lg:w-2" />
                <span className="pointer-events-none absolute right-0.5 top-0.5 h-1.5 w-1.5 border-r-2 border-t-2 border-black lg:h-2 lg:w-2" />
                <span className="pointer-events-none absolute bottom-0.5 left-0.5 h-1.5 w-1.5 border-b-2 border-l-2 border-black lg:h-2 lg:w-2" />
                <span className="pointer-events-none absolute bottom-0.5 right-0.5 h-1.5 w-1.5 border-b-2 border-r-2 border-black lg:h-2 lg:w-2" />
              </>
            )}
            <div className="flex min-h-[42px] items-center justify-center lg:min-h-[52px]">
              <Avatar avatar={previewAvatar} size={Math.round(size * 0.82)} crop={crop} label={opt.label} />
            </div>
            <span className="mt-0.5 line-clamp-1 text-[10px] font-bold leading-tight text-[#3B261C] lg:mt-1 lg:text-[11px]">
              {opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
