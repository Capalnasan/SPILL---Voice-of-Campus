import { canApproveReveal, canModerate, getSpillSession, isLiveMode } from "@/server/auth";
import { getDatabase } from "@/server/db";

export async function GET(request: Request, { params }: { params: Promise<{ postId: string }> }) {
  if (!isLiveMode()) return new Response(null, { status: 404 });
  try {
    const session = await getSpillSession(request.headers);
    if (!session) return new Response(null, { status: 401 });
    const { postId } = await params;
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(postId)) return new Response(null, { status: 404 });
    const isModerator = canModerate(session.user);
    const isRevealApprover = canApproveReveal(session.user);
    const { rows } = await getDatabase().query<{ bytes: Buffer }>(`
      SELECT i.bytes
      FROM spill_post_image i
      JOIN spill_post p ON p.id = i.post_id
      JOIN "user" u ON u.id = p.author_id
      WHERE p.id = $1
        AND (
          (
            p.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM spill_hidden_post h WHERE h.user_id = $2 AND h.post_id = p.id)
            AND (p.anonymous OR NOT EXISTS (SELECT 1 FROM spill_account_filter f WHERE f.user_id = $2 AND f.handle = u.name))
          )
          OR ($3::boolean AND EXISTS (SELECT 1 FROM spill_report r WHERE r.post_id = p.id))
          OR ($4::boolean AND p.anonymous = true AND EXISTS (SELECT 1 FROM spill_report r WHERE r.post_id = p.id AND r.reply_id IS NULL))
        )`, [postId, session.user.id, isModerator, isRevealApprover]);
    if (!rows.length) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(rows[0].bytes), { headers: {
      "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
