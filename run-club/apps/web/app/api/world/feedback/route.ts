import { NextResponse } from "next/server";
import { loadCrmState, saveCrmState } from "@/lib/admin/crm-store";
import { checkProfanity } from "@/lib/chat/profanity";
import { currentMember } from "@/lib/data";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const me = await currentMember();
    const crm = loadCrmState();
    const isAdmin = me?.role === "admin";
    const visible = crm.feedbackEntries.filter(
      (e) => e.isPublic || isAdmin || (me && e.userId === me.id),
    );
    return NextResponse.json({
      ok: true,
      entries: visible.slice(0, 80),
      isAdmin,
    });
  } catch (err) {
    console.error("[api/world/feedback] GET failed:", err);
    return NextResponse.json({ ok: false, error: "Gagal memuat masukan." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const me = await currentMember();
    if (!me) {
      return NextResponse.json({ ok: false, error: "Masuk dulu untuk menulis masukan atau guestbook." }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as { text?: unknown; isPublic?: unknown } | null;
    const raw = typeof body?.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
    if (raw.length < 3) {
      return NextResponse.json({ ok: false, error: "Tulis minimal 3 karakter ya!" }, { status: 400 });
    }
    if (raw.length > 260) {
      return NextResponse.json({ ok: false, error: "Maksimal 260 karakter per masukan." }, { status: 400 });
    }
    const check = checkProfanity(raw);
    if (!check.ok) {
      return NextResponse.json({ ok: false, error: check.reason }, { status: 400 });
    }

    const isPublic = body?.isPublic !== false;
    const crm = loadCrmState();
    const entry = {
      id: `fb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userId: me.id,
      handle: me.handle,
      displayName: me.displayName,
      text: check.clean,
      isPublic,
      createdAt: new Date().toISOString(),
    };
    crm.feedbackEntries = [entry, ...crm.feedbackEntries].slice(0, 200);
    saveCrmState(crm);

    return NextResponse.json({ ok: true, entry });
  } catch (err) {
    console.error("[api/world/feedback] POST failed:", err);
    return NextResponse.json({ ok: false, error: "Gagal mengirim masukan." }, { status: 500 });
  }
}
