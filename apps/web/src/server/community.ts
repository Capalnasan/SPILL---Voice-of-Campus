import { appPath } from "@/lib/app-path";
import type { ActivityItem, ConversationReply, LiveTopicCount, Post } from "@/types/models";
import { postCategoryToTopic } from "@/lib/post-topics";
import { getDatabase } from "./db";

type PostRow = {
  id: string; author: string; content: string; anonymous: boolean; owned: boolean;
  created_at: Date; content_note: string | null; category: string; likes: number; reply_count: number;
  liked: boolean; saved: boolean; has_image: boolean; following: boolean; poll_options: string[] | null; votes: number[]; selected: number | null;
};

type ReplyRow = {
  id: string; post_id: string; parent_id: string | null; author: string; content: string;
  created_at: Date; deleted: boolean; owned: boolean; blocked: boolean;
  likes: number; liked: boolean;
};

export function relativeTime(date: Date) {
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
  if (minutes === 0) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

function serializePost(row: PostRow): Post {
  const total = row.votes.reduce((sum, count) => sum + count, 0);
  return {
    id: row.id, author: row.author, content: row.content, anonymous: row.anonymous,
    ownedByViewer: row.owned, time: relativeTime(row.created_at), topic: postCategoryToTopic(row.category),
    contentNote: row.content_note ?? undefined, likes: row.likes, replies: row.reply_count,
    liked: row.liked, saved: row.saved, avatar: row.anonymous ? "ghost" : "flower", avatarTone: "violet",
    image: row.has_image ? appPath(`/api/media/${row.id}`) : undefined,
    followingAuthor: row.anonymous ? undefined : row.following,
    poll: row.poll_options ? {
      votes: total, selectedOption: row.selected ?? undefined,
      options: row.poll_options.map((label, index) => ({
        label, votes: row.votes[index], percentage: total ? Math.round((row.votes[index] ?? 0) / total * 100) : 0,
      })),
    } : undefined,
  };
}

export type CommunityQuery = {
  postId: string | null;
  profile: boolean;
  scope: "all" | "saved" | "following";
  search: string;
  category: string | null;
  postBefore: string | null;
  replyAfter: string | null;
  activityBefore: string | null;
};

const pageSize = 25;

export async function loadCommunity(viewer: { id: string; name: string }, query: CommunityQuery) {
  const { postId, profile, scope, search, category, postBefore, replyAfter, activityBefore } = query;
  const db = getDatabase();
  const votes = db.engine === "mariadb"
    ? `(SELECT JSON_ARRAY(
        count(CASE WHEN option_index = 0 THEN 1 END), count(CASE WHEN option_index = 1 THEN 1 END),
        count(CASE WHEN option_index = 2 THEN 1 END), count(CASE WHEN option_index = 3 THEN 1 END)
      ) FROM spill_vote WHERE post_id = p.id)`
    : `ARRAY(SELECT (SELECT count(*)::int FROM spill_vote v WHERE v.post_id = p.id AND v.option_index = n)
          FROM generate_series(0, cardinality(p.poll_options) - 1) AS n ORDER BY n)`;
  const [posts, replies, preferences, filters, activity, mutedWords, topicCounts] = await Promise.all([
    db.query<PostRow>(`
      SELECT p.id, CASE WHEN p.anonymous THEN 'anonymous' ELSE u.name END AS author,
        p.content, p.anonymous, p.author_id = $1 AS owned, p.created_at, p.content_note, p.category, p.poll_options,
        (SELECT count(*)::int FROM spill_post_reaction r WHERE r.post_id = p.id) AS likes,
        (SELECT count(*)::int FROM spill_reply r WHERE r.post_id = p.id AND r.deleted_at IS NULL) AS reply_count,
        EXISTS(SELECT 1 FROM spill_post_reaction r WHERE r.post_id = p.id AND r.user_id = $1) AS liked,
        EXISTS(SELECT 1 FROM spill_bookmark b WHERE b.post_id = p.id AND b.user_id = $1) AS saved,
        EXISTS(SELECT 1 FROM spill_post_image i WHERE i.post_id = p.id) AS has_image,
        (NOT p.anonymous AND EXISTS(SELECT 1 FROM spill_follow f WHERE f.author_id = p.author_id AND f.follower_id = $1)) AS following,
        ${votes} AS votes,
        (SELECT option_index FROM spill_vote v WHERE v.post_id = p.id AND v.user_id = $1) AS selected
      FROM spill_post p JOIN "user" u ON u.id = p.author_id
      WHERE p.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM spill_hidden_post h WHERE h.post_id = p.id AND h.user_id = $1)
      AND ($2::uuid IS NULL OR p.id = $2)
      AND ($3::uuid IS NULL OR (p.created_at, p.id) < (SELECT created_at, id FROM spill_post WHERE id = $3))
      AND ($4 = 'all' OR ($4 = 'saved' AND EXISTS (SELECT 1 FROM spill_bookmark b WHERE b.user_id = $1 AND b.post_id = p.id))
        OR ($4 = 'following' AND NOT p.anonymous AND EXISTS (SELECT 1 FROM spill_follow f WHERE f.follower_id = $1 AND f.author_id = p.author_id)))
      AND ($5::boolean = false OR p.author_id = $1 OR EXISTS (SELECT 1 FROM spill_reply r WHERE r.post_id = p.id AND r.author_id = $1 AND r.deleted_at IS NULL))
      AND ($6 = '' OR strpos(lower(concat_ws(' ', p.content, p.content_note, p.category, replace(p.category, '_', ' '),
        CASE WHEN p.category = 'community' THEN 'campus life' WHEN p.category = 'exams_and_grading' THEN 'exams & grading' ELSE '' END,
        CASE WHEN p.anonymous THEN 'anonymous' ELSE u.name END)), lower($6)) > 0)
      AND ($7::text IS NULL OR p.category = $7)
      AND (p.anonymous OR NOT EXISTS (SELECT 1 FROM spill_account_filter f WHERE f.user_id = $1 AND f.handle = u.name))
      AND ($2::uuid IS NOT NULL OR p.author_id = $1 OR NOT EXISTS (SELECT 1 FROM spill_muted_word m
        WHERE m.user_id = $1 AND strpos(lower(concat_ws(' ', p.content, p.content_note)), m.word) > 0))
      ORDER BY p.created_at DESC, p.id DESC LIMIT ${pageSize + 1}`, [viewer.id, postId, postBefore, scope, profile, search, category]),
    postId || profile ? db.query<ReplyRow>(`
      SELECT r.id, r.post_id, r.parent_id, CASE WHEN r.deleted_at IS NULL AND blocked_user.user_id IS NULL THEN u.name ELSE '' END AS author,
        CASE WHEN r.deleted_at IS NULL AND blocked_user.user_id IS NULL THEN r.content ELSE '' END AS content,
        r.created_at, r.deleted_at IS NOT NULL AS deleted, r.author_id = $1 AS owned, blocked_user.user_id IS NOT NULL AS blocked,
        (SELECT count(*)::int FROM spill_reply_reaction like_ WHERE like_.reply_id = r.id) AS likes,
        EXISTS(SELECT 1 FROM spill_reply_reaction like_ WHERE like_.reply_id = r.id AND like_.user_id = $1) AS liked
      FROM spill_reply r JOIN "user" u ON u.id = r.author_id JOIN spill_post p ON p.id = r.post_id
      JOIN "user" post_author ON post_author.id = p.author_id
      LEFT JOIN spill_account_filter blocked_user
        ON blocked_user.user_id = $1 AND blocked_user.handle = u.name AND blocked_user.kind = 'blocked'
      WHERE p.deleted_at IS NULL AND (r.post_id = $2 OR ($3::boolean AND r.author_id = $1 AND NOT p.anonymous AND r.deleted_at IS NULL))
      AND NOT EXISTS (SELECT 1 FROM spill_hidden_post h WHERE h.user_id = $1 AND h.post_id = p.id)
      AND (p.anonymous OR NOT EXISTS (SELECT 1 FROM spill_account_filter f WHERE f.user_id = $1 AND f.handle = post_author.name))
      AND ($4::uuid IS NULL OR (r.created_at, r.id) < (SELECT created_at, id FROM spill_reply WHERE id = $4))
      ORDER BY r.created_at DESC, r.id DESC LIMIT ${pageSize + 1}`, [viewer.id, postId, profile, replyAfter]) : null,
    db.query<{ anonymous_by_default: boolean; display_name: string | null; bio: string; reaction_notifications: boolean; reply_notifications: boolean }>(
      `SELECT anonymous_by_default, display_name, bio, reaction_notifications, reply_notifications FROM spill_preference WHERE user_id = $1`, [viewer.id]),
    db.query<{ kind: "muted" | "blocked"; handle: string }>(
      `SELECT kind, handle FROM spill_account_filter WHERE user_id = $1 ORDER BY handle`, [viewer.id]),
    db.query<{ id: string; kind: "reply" | "like" | "safety"; actor: string; content: string; post_id: string | null; href: string | null; unread: boolean; created_at: Date }>(`
      SELECT n.id, n.kind,
        CASE WHEN n.kind = 'safety' THEN 'Spill Safety' ELSE u.name END AS actor,
        coalesce(nullif(n.message, ''), r.content, p.content, '') AS content,
        n.post_id, n.href, n.read_at IS NULL AS unread, n.created_at
      FROM spill_notification n
      JOIN "user" u ON u.id = n.actor_id
      LEFT JOIN spill_post p ON p.id = n.post_id
      LEFT JOIN spill_reply r ON r.id = n.reply_id
      WHERE n.user_id = $1
        AND (
          n.kind = 'safety'
          OR (
            p.id IS NOT NULL
            AND p.deleted_at IS NULL
            AND (n.reply_id IS NULL OR r.deleted_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM spill_account_filter f WHERE f.user_id = $1 AND f.handle = u.name AND f.kind = 'blocked')
          )
        )
        AND ($2::uuid IS NULL OR (n.created_at, n.id) < (SELECT created_at, id FROM spill_notification WHERE id = $2 AND user_id = $1))
      ORDER BY n.created_at DESC, n.id DESC LIMIT ${pageSize + 1}`, [viewer.id, activityBefore]),
    db.query<{ word: string }>(`SELECT word FROM spill_muted_word WHERE user_id = $1 ORDER BY word`, [viewer.id]),
    db.query<{ category: string; count: number }>(`
      SELECT p.category, count(*)::int AS count
      FROM spill_post p JOIN "user" u ON u.id = p.author_id
      WHERE p.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM spill_hidden_post h WHERE h.post_id = p.id AND h.user_id = $1)
      AND (p.anonymous OR NOT EXISTS (SELECT 1 FROM spill_account_filter f WHERE f.user_id = $1 AND f.handle = u.name))
      AND (p.author_id = $1 OR NOT EXISTS (SELECT 1 FROM spill_muted_word m
        WHERE m.user_id = $1 AND strpos(lower(concat_ws(' ', p.content, p.content_note)), m.word) > 0))
      GROUP BY p.category
      ORDER BY count DESC, category ASC`, [viewer.id]),
  ]);
  const replyRows = replies?.rows ?? [];
  const cursor = (rows: { id: string }[]) => rows.length > pageSize ? rows[pageSize - 1].id : null;
  return {
    posts: posts.rows.slice(0, pageSize).map(serializePost),
    cursors: { posts: cursor(posts.rows), replies: cursor(replyRows), activity: cursor(activity.rows) },
    anonymousByDefault: preferences.rows[0]?.anonymous_by_default ?? true,
    reactionNotifications: preferences.rows[0]?.reaction_notifications ?? true,
    replyNotifications: preferences.rows[0]?.reply_notifications ?? true,
    mutedWords: mutedWords.rows.map(({ word }) => word),
    topics: topicCounts.rows.map((row): LiveTopicCount => ({
      category: row.category,
      label: postCategoryToTopic(row.category),
      count: row.count,
    })),
    profile: { displayName: preferences.rows[0]?.display_name ?? viewer.name, bio: preferences.rows[0]?.bio ?? "" },
    filters: {
      muted: filters.rows.filter((row) => row.kind === "muted").map((row) => row.handle),
      blocked: filters.rows.filter((row) => row.kind === "blocked").map((row) => row.handle),
    },
    replies: replyRows.slice(0, pageSize).map((row): ConversationReply => ({
      id: row.id, postId: row.post_id, parentId: row.parent_id ?? undefined, author: row.author, content: row.content,
      createdAt: row.created_at.getTime(), time: relativeTime(row.created_at), deleted: row.deleted,
      ownedByViewer: row.owned, avatar: "flower", avatarTone: "violet", hiddenByBlock: row.blocked,
      likes: row.deleted || row.blocked ? 0 : row.likes, liked: !row.deleted && !row.blocked && row.liked, depth: 0,
    })),
    activity: activity.rows.slice(0, pageSize).map((row): ActivityItem => ({
      id: row.id,
      type: row.kind,
      actor: row.kind === "safety" ? "Spill Safety" : row.actor,
      text: row.kind === "safety" ? "safety notice" : row.kind === "reply" ? "replied to your spill" : "felt your spill",
      preview: row.content,
      time: relativeTime(row.created_at),
      unread: row.unread,
      href: row.kind === "safety"
        ? (row.href || (row.post_id ? `/post/${row.post_id}` : "/community-rules"))
        : `/post/${row.post_id}`,
    })),
  };
}
