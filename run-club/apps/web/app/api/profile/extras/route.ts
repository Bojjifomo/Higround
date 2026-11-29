import { NextResponse } from "next/server";
import { sanitizeInstagramHandle } from "@/lib/admin/crm";
import { loadCrmState, saveCrmState } from "@/lib/admin/crm-store";
import { checkProfanity } from "@/lib/chat/profanity";
import { currentMember } from "@/lib/data";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const me = await currentMember();
    if (!me) {
      return NextResponse.json({ ok: false, error: "Masuk dulu untuk mengubah profil." }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as { bio?: unknown; instagram?: unknown } | null;
    const rawBio = typeof body?.bio === "string" ? body.bio.replace(/\s+/g, " ").trim().slice(0, 160) : "";
    const rawIg = typeof body?.instagram === "string" ? body.instagram : "";

    if (rawBio) {
      const check = checkProfanity(rawBio);
      if (!check.ok) {
        return NextResponse.json({ ok: false, error: check.reason }, { status: 400 });
      }
    }

    const instagram = sanitizeInstagramHandle(rawIg);
    const crm = loadCrmState();
    const next = {
      bio: rawBio,
      instagram,
      updatedAt: new Date().toISOString(),
    };
    crm.profileExtrasByUserId[me.id] = next;
    saveCrmState(crm);

    return NextResponse.json({ ok: true, extras: next });
  } catch (err) {
    console.error("[api/profile/extras] failed:", err);
    return NextResponse.json({ ok: false, error: "Gagal menyimpan profil." }, { status: 500 });
  }
}
