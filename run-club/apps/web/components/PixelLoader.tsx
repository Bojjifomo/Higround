"use client";

export function PixelLoader({
  label = "Menyeduh kopi & menyiapkan Dunia Higround...",
  compact = false,
}: {
  label?: string;
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center gap-3 text-center ${
        compact ? "p-4" : "min-h-[52vh] p-6"
      }`}
    >
      <div className="pixel-frame relative flex h-20 w-20 items-center justify-center rounded-2xl bg-[#FFF8EA] shadow-[4px_4px_0_#241917]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/assets/world/mascot/mascot_run.png"
          alt="Maskot Higround berlari"
          width={56}
          height={56}
          className="animate-bounce [image-rendering:pixelated]"
        />
      </div>
      <div className="space-y-1.5">
        <p className="font-pixel text-base leading-none text-[#241917] sm:text-lg">{label}</p>
        <div className="mx-auto h-3 w-48 overflow-hidden rounded-full border-2 border-[#241917] bg-[#EFE1C4] p-0.5">
          <div className="h-full w-2/3 animate-pulse rounded-full bg-gradient-to-r from-hg-orange via-hg-yellow to-hg-orange" />
        </div>
      </div>
    </div>
  );
}
