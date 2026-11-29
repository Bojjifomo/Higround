"use client";
/**
 * Higround Yoga Rhythm Arrow Minigame (Roadmap v5 — Fase K).
 * Crafted with higround-design-craft:
 * - 4-lane DDR-style rhythm arrows (⬅ ⬇ ⬆ ➡) with 60fps requestAnimationFrame loop
 * - Live animated pixel character performing yoga & stretch poses on every hit
 * - Tactile 52px iPhone thumb pads (touch-none) + Desktop Arrow Keys / WASD
 * - Tabular-nums live score, combo multiplier, accuracy, & rank (S/A/B/C)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { SpringBounce } from "@/components/SpringUI";
import { sfx } from "@/lib/audio/sfx";
import type { AnimPose, AvatarColors } from "@/lib/world/sprite";

type Lane = 0 | 1 | 2 | 3;

const LANES: { lane: Lane; symbol: string; key: string; altKey: string; label: string; bg: string; activeBg: string }[] = [
  { lane: 0, symbol: "⬅", key: "ArrowLeft", altKey: "a", label: "Kiri", bg: "bg-[#FFE2D1]", activeBg: "bg-hg-orange text-white" },
  { lane: 1, symbol: "⬇", key: "ArrowDown", altKey: "s", label: "Bawah", bg: "bg-[#FFF1C2]", activeBg: "bg-[#D97706] text-white" },
  { lane: 2, symbol: "⬆", key: "ArrowUp", altKey: "w", label: "Atas", bg: "bg-[#D7F5E3]", activeBg: "bg-[#2F7D4B] text-white" },
  { lane: 3, symbol: "➡", key: "ArrowRight", altKey: "d", label: "Kanan", bg: "bg-[#DCE4FF]", activeBg: "bg-hg-navy text-white" },
];

const YOGA_CALLOUTS = [
  "Tree Pose! 🌳",
  "Warrior II! ⚔️",
  "Downward Dog! 🐕",
  "Cobra Flow! 🐍",
  "Sun Salutation! ☀️",
  "Zen Balance! 🪷",
];

interface BeatNote {
  id: number;
  lane: Lane;
  hitTimeMs: number;
  judged?: "perfect" | "good" | "miss";
}

const ROUND_MS = 28_000;
const TRAVEL_MS = 1_550; // time for a note to fall from top to hit line
const PERFECT_WINDOW_MS = 115;
const GOOD_WINDOW_MS = 230;

function generateChart(): BeatNote[] {
  const notes: BeatNote[] = [];
  let t = 1400;
  let id = 1;
  let prevLane = -1;
  while (t < ROUND_MS - 1200) {
    let lane = Math.floor(Math.random() * 4) as Lane;
    if (lane === prevLane) lane = ((lane + 1) % 4) as Lane;
    prevLane = lane;
    notes.push({ id: id++, lane, hitTimeMs: t });
    // Gentle chill rhythm: alternating 680ms / 560ms intervals
    t += id % 5 === 0 ? 520 : 680;
  }
  return notes;
}

export function YogaMinigameModal({
  avatar,
  displayName,
  onClose,
  onFinish,
}: {
  avatar: AvatarColors;
  displayName: string;
  onClose: () => void;
  onFinish?: (score: number, rank: string) => void;
}) {
  const [phase, setPhase] = useState<"ready" | "playing" | "done">("ready");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [perfects, setPerfects] = useState(0);
  const [goods, setGoods] = useState(0);
  const [misses, setMisses] = useState(0);
  const [judgement, setJudgement] = useState<{ text: string; color: string; tick: number } | null>(null);
  const [pose, setPose] = useState<AnimPose>("yoga");
  const [frame, setFrame] = useState(0);
  const [pressedLane, setPressedLane] = useState<Lane | null>(null);
  const [bounceTick, setBounceTick] = useState(0);

  const notesRef = useRef<BeatNote[]>([]);
  const startRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const scoreRef = useRef(0);
  const comboRef = useRef(0);
  const maxComboRef = useRef(0);
  const perfectsRef = useRef(0);
  const goodsRef = useRef(0);
  const missesRef = useRef(0);
  const finishedRef = useRef(false);

  const startRound = useCallback(() => {
    void sfx.select();
    notesRef.current = generateChart();
    startRef.current = performance.now();
    scoreRef.current = 0;
    comboRef.current = 0;
    maxComboRef.current = 0;
    perfectsRef.current = 0;
    goodsRef.current = 0;
    missesRef.current = 0;
    finishedRef.current = false;
    setElapsedMs(0);
    setScore(0);
    setCombo(0);
    setMaxCombo(0);
    setPerfects(0);
    setGoods(0);
    setMisses(0);
    setJudgement(null);
    setPose("yoga");
    setPhase("playing");
  }, []);

  const hitLane = useCallback((lane: Lane) => {
    if (phase !== "playing") return;
    setPressedLane(lane);
    setTimeout(() => setPressedLane((cur) => (cur === lane ? null : cur)), 130);

    const nowMs = performance.now() - startRef.current;
    // Find closest unjudged note in this lane within GOOD_WINDOW_MS
    let best: BeatNote | null = null;
    let bestDiff = Infinity;
    for (const n of notesRef.current) {
      if (n.judged || n.lane !== lane) continue;
      const diff = Math.abs(n.hitTimeMs - nowMs);
      if (diff <= GOOD_WINDOW_MS && diff < bestDiff) {
        best = n;
        bestDiff = diff;
      }
    }

    if (!best) {
      // Soft tap feedback without breaking combo harshly if tapped empty
      void sfx.pop(1);
      return;
    }

    const isPerfect = bestDiff <= PERFECT_WINDOW_MS;
    best.judged = isPerfect ? "perfect" : "good";
    comboRef.current += 1;
    if (comboRef.current > maxComboRef.current) maxComboRef.current = comboRef.current;
    const mult = Math.min(4, 1 + Math.floor(comboRef.current / 5));
    const pts = (isPerfect ? 100 : 60) * mult;
    scoreRef.current += pts;
    if (isPerfect) perfectsRef.current += 1;
    else goodsRef.current += 1;

    setScore(scoreRef.current);
    setCombo(comboRef.current);
    setMaxCombo(maxComboRef.current);
    setPerfects(perfectsRef.current);
    setGoods(goodsRef.current);
    setPose(lane % 2 === 0 ? "yoga" : "stretch");
    setFrame((f) => (f + 1) % 2);
    setBounceTick((t) => t + 1);

    const callout = YOGA_CALLOUTS[(best.id + lane) % YOGA_CALLOUTS.length];
    setJudgement({
      text: isPerfect ? `PERFECT! +${pts} · ${callout}` : `GOOD +${pts}`,
      color: isPerfect ? "text-emerald-700 bg-emerald-100 border-emerald-700" : "text-amber-800 bg-amber-100 border-amber-700",
      tick: Date.now(),
    });
    void sfx.pop(isPerfect ? 3 : 2);
  }, [phase]);

  // 60fps animation loop during active round
  useEffect(() => {
    if (phase !== "playing") return;
    const step = (now: number) => {
      const elapsed = now - startRef.current;
      setElapsedMs(elapsed);

      // Mark passed notes as missed
      let missedNow = false;
      for (const n of notesRef.current) {
        if (!n.judged && elapsed - n.hitTimeMs > GOOD_WINDOW_MS) {
          n.judged = "miss";
          missesRef.current += 1;
          comboRef.current = 0;
          missedNow = true;
        }
      }
      if (missedNow) {
        setMisses(missesRef.current);
        setCombo(0);
        setJudgement({
          text: "MISS — Tetap tarik napas!",
          color: "text-hg-red bg-red-50 border-hg-red",
          tick: Date.now(),
        });
      }

      if (elapsed >= ROUND_MS) {
        if (!finishedRef.current) {
          finishedRef.current = true;
          setPhase("done");
          void sfx.cheer();
          const total = perfectsRef.current + goodsRef.current + missesRef.current;
          const acc = total > 0 ? Math.round(((perfectsRef.current + goodsRef.current * 0.6) / total) * 100) : 0;
          const rank = acc >= 90 ? "S" : acc >= 75 ? "A" : acc >= 55 ? "B" : "C";
          onFinish?.(scoreRef.current, rank);
        }
        return;
      }

      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [phase, onFinish]);

  // Keyboard support (Arrow keys + WASD + Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (phase !== "playing") return;
      const match = LANES.find((l) => l.key === e.key || l.altKey === e.key.toLowerCase());
      if (match) {
        e.preventDefault();
        hitLane(match.lane);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, hitLane, onClose]);

  const totalJudged = perfects + goods + misses;
  const accuracy = totalJudged > 0 ? Math.round(((perfects + goods * 0.6) / totalJudged) * 100) : 100;
  const rank = accuracy >= 90 ? "S" : accuracy >= 75 ? "A" : accuracy >= 55 ? "B" : "C";
  const remainingSec = Math.max(0, Math.ceil((ROUND_MS - elapsedMs) / 1000));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Higround Yoga Rhythm Minigame"
    >
      <div
        className="pixel-frame-orange flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-[#FFF8EA] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b-2 border-[#2b1d17] bg-[#241917] px-3.5 py-2.5 text-[#FFF8EA]">
          <div className="flex items-center gap-2">
            <span>🧘</span>
            <h2 className="font-pixel text-base leading-none text-hg-yellow sm:text-lg">
              Yoga Rhythm Flow
            </h2>
          </div>
          <button
            type="button"
            onClick={() => { void sfx.select(); onClose(); }}
            aria-label="Tutup minigame yoga"
            className="rounded border border-[#FFF8EA]/40 bg-hg-orange px-2.5 py-0.5 text-xs font-black text-white hover:brightness-110"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3">
          {/* Top Live Character Stage + Score HUD */}
          <div className="flex items-center justify-between gap-3 rounded-xl border-2 border-[#2b1d17] bg-[#EFE1C4] px-3 py-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-16 w-16 items-center justify-center rounded-lg border-2 border-[#2b1d17] bg-[#FFF8EA]">
                <SpringBounce triggerKey={bounceTick}>
                  <Avatar avatar={avatar} size={52} pose={pose} frame={frame} label={displayName} />
                </SpringBounce>
              </div>
              <div>
                <div className="font-pixel text-sm leading-none text-[#241917]">{displayName.split(" ")[0]}</div>
                <div className="mt-1 font-mono text-xs font-black tabular-nums text-hg-orange">
                  {score.toLocaleString("id-ID")} PTS
                </div>
                <div className="font-mono text-[10px] font-bold tabular-nums text-neutral-700">
                  Combo {combo}× · {accuracy}%
                </div>
              </div>
            </div>
            <div className="text-right">
              <div className="rounded-lg bg-[#241917] px-2.5 py-1 font-mono text-sm font-black tabular-nums text-hg-yellow">
                {phase === "playing" ? `${remainingSec}s` : phase === "done" ? `RANK ${rank}` : "28s"}
              </div>
              <div className="mt-1 text-[10px] font-bold text-neutral-600">Lt.2 Studio</div>
            </div>
          </div>

          {phase === "ready" && (
            <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-[#2b1d17] bg-white p-5 text-center">
              <div className="text-3xl">🧘‍♀️✨</div>
              <h3 className="text-balance font-pixel text-xl leading-tight text-[#241917]">
                Ikuti Irama Panah &amp; Jaga Flow Yoga!
              </h3>
              <p className="text-pretty text-xs leading-relaxed text-neutral-600">
                Tap tombol panah <b>⬅ ⬇ ⬆ ➡</b> (atau keyboard Arrow / WASD) tepat saat panah jatuh melewati garis target oranye. Karaktermu bakal langsung peragain pose yoga di studio!
              </p>
              <button
                type="button"
                onClick={startRound}
                className="pixel-btn mt-1 w-full rounded-xl bg-hg-orange py-2.5 font-pixel text-base font-bold text-white"
              >
                ▶ Mulai Sesi Yoga (28 Detik)
              </button>
            </div>
          )}

          {phase === "playing" && (
            <>
              {/* Judgement Callout */}
              <div className="flex h-6 items-center justify-center">
                {judgement ? (
                  <span
                    key={judgement.tick}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-black ${judgement.color}`}
                  >
                    {judgement.text}
                  </span>
                ) : (
                  <span className="text-[11px] font-bold text-neutral-500">
                    Siap-siap... tap saat panah masuk garis oranye!
                  </span>
                )}
              </div>

              {/* 4-Lane Falling Note Highway */}
              <div className="relative h-[220px] w-full overflow-hidden rounded-xl border-2 border-[#2b1d17] bg-[#241917]">
                {/* Lane dividers */}
                <div className="grid h-full grid-cols-4 divide-x divide-white/10">
                  {LANES.map((l) => (
                    <div key={l.lane} className="relative h-full" />
                  ))}
                </div>

                {/* Target Hit Zone Line (82% down) */}
                <div
                  className="pointer-events-none absolute inset-x-0 grid grid-cols-4 border-y-2 border-hg-orange bg-hg-orange/15 py-1.5"
                  style={{ top: "78%" }}
                >
                  {LANES.map((l) => (
                    <div
                      key={l.lane}
                      className={`text-center text-base font-black transition-transform ${
                        pressedLane === l.lane ? "scale-125 text-hg-yellow" : "text-white/45"
                      }`}
                    >
                      {l.symbol}
                    </div>
                  ))}
                </div>

                {/* Falling Notes */}
                {notesRef.current.map((n) => {
                  if (n.judged) return null;
                  const dt = n.hitTimeMs - elapsedMs;
                  if (dt > TRAVEL_MS || dt < -GOOD_WINDOW_MS) return null;
                  // 0% at top -> 78% at target line
                  const progress = 1 - dt / TRAVEL_MS;
                  const topPct = Math.max(-8, Math.min(92, progress * 78));
                  const laneInfo = LANES[n.lane];
                  return (
                    <div
                      key={n.id}
                      className="pointer-events-none absolute flex w-1/4 justify-center"
                      style={{
                        left: `${n.lane * 25}%`,
                        top: `${topPct}%`,
                      }}
                    >
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-lg border-2 border-[#2b1d17] text-base font-black shadow-md ${laneInfo.bg} text-[#241917]`}
                      >
                        {laneInfo.symbol}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* 4 Big Thumb-Friendly Touch Arrow Pads (>=52px for iPhone!) */}
              <div className="grid grid-cols-4 gap-2 pt-0.5">
                {LANES.map((l) => (
                  <button
                    key={l.lane}
                    type="button"
                    aria-label={`Panah ${l.label}`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      hitLane(l.lane);
                    }}
                    className={`flex h-[54px] touch-none select-none items-center justify-center rounded-xl border-2 border-[#2b1d17] text-xl font-black shadow-[0_3px_0_#111] transition-transform active:translate-y-0.5 ${
                      pressedLane === l.lane ? l.activeBg : `${l.bg} text-[#241917]`
                    }`}
                  >
                    {l.symbol}
                  </button>
                ))}
              </div>
            </>
          )}

          {phase === "done" && (
            <div className="space-y-3 rounded-xl border-2 border-[#2b1d17] bg-white p-4 text-center">
              <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[#2b1d17] bg-hg-yellow font-pixel text-3xl text-[#241917]">
                {rank}
              </div>
              <div>
                <h3 className="font-pixel text-xl text-[#241917]">Sesi Yoga Selesai! 🪷</h3>
                <p className="mt-0.5 font-mono text-sm font-black tabular-nums text-hg-orange">
                  Skor Akhir: {score.toLocaleString("id-ID")} PTS
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg border border-[#E7DCC4] bg-[#FFF8EA] p-2">
                  <div className="font-mono text-base font-black tabular-nums text-emerald-700">{perfects}</div>
                  <div className="text-[10px] font-bold text-neutral-600">Perfect</div>
                </div>
                <div className="rounded-lg border border-[#E7DCC4] bg-[#FFF8EA] p-2">
                  <div className="font-mono text-base font-black tabular-nums text-amber-700">{goods}</div>
                  <div className="text-[10px] font-bold text-neutral-600">Good</div>
                </div>
                <div className="rounded-lg border border-[#E7DCC4] bg-[#FFF8EA] p-2">
                  <div className="font-mono text-base font-black tabular-nums text-[#241917]">{maxCombo}×</div>
                  <div className="text-[10px] font-bold text-neutral-600">Max Combo</div>
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={startRound}
                  className="pixel-btn flex-1 rounded-xl bg-hg-orange py-2 font-pixel text-sm font-bold text-white"
                >
                  🔄 Main Lagi
                </button>
                <button
                  type="button"
                  onClick={() => { void sfx.select(); onClose(); }}
                  className="pixel-btn rounded-xl bg-[#EFE1C4] px-4 py-2 text-xs font-bold text-[#241917]"
                >
                  Kembali ke Dunia
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
