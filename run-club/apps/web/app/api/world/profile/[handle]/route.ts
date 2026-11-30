import { NextResponse } from "next/server";
import { loadCrmState } from "@/lib/admin/crm-store";
import { currentMember, getStore, profileView } from "@/lib/data";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ handle: string }> },
) {
  try {
    const { handle } = await ctx.params;
    const viewer = await currentMember();
    const store = await getStore();
    const p = await profileView(store, handle, viewer, Date.now());
    if (!p) {
      return NextResponse.json({ ok: false, error: "Member tidak ditemukan." }, { status: 404 });
    }
    const crm = loadCrmState();
    const extras = crm.profileExtrasByUserId[p.member.id] ?? { bio: "", instagram: "", updatedAt: "" };

    const earnedBadges = p.badges.all
      .filter((b) => p.badges.earned.has(b.key))
      .map((b) => ({
        key: b.key,
        name: b.name,
        icon: b.icon,
        category: b.category,
        description: b.description,
      }));

    return NextResponse.json({
      ok: true,
      profile: {
        member: {
          id: p.member.id,
          handle: p.member.handle,
          displayName: p.member.displayName,
          avatar: p.member.avatar,
          isPublic: p.member.isPublic,
          joinedAt: p.member.joinedAt,
          bio: extras.bio,
          instagram: extras.instagram,
        },
        isOwner: p.isOwner,
        hidden: p.hidden,
        level: p.level,
        run: p.run
          ? {
              weekKm: p.run.weekKm,
              monthKm: p.run.monthKm,
              totalKm: p.run.totalKm,
              runs: p.run.runs,
              higroundStarts: p.run.higroundStarts,
              groupRunsCount: p.run.groupRunsCount,
              uniqueBuddiesCount: p.run.uniqueBuddiesCount,
              walk: p.run.walk,
              pbBadges: p.run.pbBadges,
              days31: p.run.days31,
              recent: p.run.recent.slice(0, 5).map((r) => ({
                id: r.id,
                startTime: r.startTime,
                distanceM: r.distanceM,
                movingTimeS: r.movingTimeS,
                paceSPerKm: r.distanceM > 0 ? Math.round(r.movingTimeS / (r.distanceM / 1000)) : null,
                isHigroundStart: r.isHigroundStart,
              })),
            }
          : null,
        badges: {
          earned: earnedBadges,
          totalCount: p.badges.all.length,
        },
        eventBadges: p.eventBadges.map((b) => ({ key: b.key, name: b.name })),
      },
    });
  } catch (err) {
    console.error("[api/world/profile] failed:", err);
    return NextResponse.json({ ok: false, error: "Gagal memuat profil." }, { status: 500 });
  }
}
