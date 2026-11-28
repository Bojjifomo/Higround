import { beforeEach, describe, expect, it } from "vitest";
import { checkProfanity } from "./profanity";
import {
  clearChatMessages,
  deleteChatMessage,
  listChatMessages,
  postAdminBroadcast,
  postChatMessage,
  resetChatStoreForTests,
} from "./store";

describe("Indonesian profanity filter", () => {
  it("allows friendly Indonesian running & coffee chat without false positives", () => {
    const cleanMessages = [
      "Gas Sunday Long Run besok jam 05.30 di Higround!",
      "Terima kasih kontribusi KM minggu ini mantap banget!",
      "Santai dulu habis lari 10k, ngopi coklat panas asik nih",
      "Analisis pace minggu ini makin kencang ya",
      "Cukup 5 km dulu hari ini buat recovery",
      "Kopi susu manis pas banget habis lari",
    ];
    for (const msg of cleanMessages) {
      expect(checkProfanity(msg).ok, `Should allow: ${msg}`).toBe(true);
    }
  });

  it("blocks Indonesian swear words, leetspeak, stretched letters, compounds, and spaced bypasses", () => {
    const badMessages = [
      "dasar anjing lo",
      "g0bl0k banget sih",
      "anjjjjiiiiing",
      "b.a.n.g.s.a.t",
      "a n j i n g",
      "t0l0l banget",
      "f*u*c*k off",
      "peler",
      "p3l3r banget",
      "p e l e r",
      "pelerlu",
      "colmek",
      "dasarkontol",
    ];
    for (const msg of badMessages) {
      expect(checkProfanity(msg).ok, `Should block: ${msg}`).toBe(false);
    }
  });
});

describe("World Chat store", () => {
  beforeEach(() => resetChatStoreForTests());

  it("posts clean messages, enforces rate limit, and rejects profanity", () => {
    const sender = { userId: "u1", handle: "andreas", displayName: "Andreas", level: 5 };
    const r1 = postChatMessage(sender, "Halo semua, ngopi yuk!", 10_000);
    expect(r1.ok).toBe(true);
    expect(listChatMessages()).toHaveLength(1);

    // Rate limit within 2s
    const r2 = postChatMessage(sender, "Spam cepat", 10_500);
    expect(r2.ok).toBe(false);

    // Profanity blocked after cooldown
    const r3 = postChatMessage(sender, "dasar g0bl0k", 13_000);
    expect(r3.ok).toBe(false);
    expect(listChatMessages()).toHaveLength(1);

    // Next clean message succeeds
    const r4 = postChatMessage(sender, "Gas lari pagi!", 13_500);
    expect(r4.ok).toBe(true);
    expect(listChatMessages(10_000)).toHaveLength(1);
  });

  it("supports admin broadcast announcement, single message deletion, and full room clear", () => {
    const admin = { userId: "admin1", handle: "andreas", displayName: "Andreas" };
    const b1 = postAdminBroadcast(admin, "Sunday Long Run mulai jam 05:30 WIB!", 20_000);
    expect(b1.isAdminAnnouncement).toBe(true);
    expect(b1.text).toBe("Sunday Long Run mulai jam 05:30 WIB!");

    const m2 = postChatMessage({ userId: "u2", handle: "budi", displayName: "Budi", level: 3 }, "Siap gas!", 21_000);
    expect(m2.ok).toBe(true);
    expect(listChatMessages()).toHaveLength(2);

    // Delete single message
    expect(deleteChatMessage(b1.id)).toBe(true);
    expect(deleteChatMessage("nonexistent")).toBe(false);
    expect(listChatMessages()).toHaveLength(1);

    // Clear all remaining messages
    expect(clearChatMessages()).toBe(1);
    expect(listChatMessages()).toHaveLength(0);
  });
});
