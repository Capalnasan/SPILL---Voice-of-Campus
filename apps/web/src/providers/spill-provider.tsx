"use client";

import { appPath } from "@/lib/app-path";
import {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { localPostRepository, type AccountFilters } from "@/repositories/post-repository";
import { usePathname } from "next/navigation";
import { changeCommunity, CommunityError, type PublicationResult } from "@/lib/community-client";
import {
  defaultPreferences,
  localActivityRepository,
  localPreferencesRepository,
  seedActivity,
} from "@/repositories/local-preferences-repository";
import type { ActivityItem, ConversationReply, LiveTopicCount, LocalProfile, Post, SpillPreferences } from "@/types/models";

export type FeedTab = "for-you" | "fresh" | "following";
export type CommunityList = "posts" | "replies" | "activity";
type Cursors = Record<CommunityList, string | null>;
type CommunityData = ReturnType<typeof localPostRepository.initial> & {
  anonymousByDefault: boolean; reactionNotifications: boolean; replyNotifications: boolean;
  mutedWords: string[]; activity: ActivityItem[]; cursors: Cursors; topics?: LiveTopicCount[];
};
const emptyCursors: Cursors = { posts: null, replies: null, activity: null };
const cursorParams: Record<CommunityList, string> = { posts: "postBefore", replies: "replyAfter", activity: "activityBefore" };

export type AddPostInput = {
  content: string;
  anonymous?: boolean;
  image?: string;
  contentNote?: string;
  pollOptions?: string[];
};

type SpillContextValue = {
  viewer?: { name: string; email: string; moderator?: boolean; revealApprover?: boolean };
  posts: Post[];
  replies: ConversationReply[];
  profile: LocalProfile;
  preferences: SpillPreferences;
  accountFilters: AccountFilters;
  activity: ActivityItem[];
  unreadActivityCount: number;
  storageError: string;
  activeTab: FeedTab;
  composerOpen: boolean;
  storageReady: boolean;
  notice: string;
  search: string;
  setSearch: (value: string) => void;
  liveTopics: LiveTopicCount[];
  topicFilter: string | null;
  setTopicFilter: (category: string | null) => void;
  cursors: Cursors;
  paging: boolean;
  loadMore: (list: CommunityList) => Promise<void>;
  mutedWords: string[];
  updateMutedWord: (word: string, enabled: boolean) => Promise<boolean>;
  setActiveTab: (tab: FeedTab) => void;
  toggleLike: (postId: string) => void;
  toggleSaved: (postId: string) => void;
  addPost: (input: AddPostInput | string) => PublicationResult | Promise<PublicationResult>;
  updatePost: (postId: string, content: string) => PublicationResult | Promise<PublicationResult>;
  voteInPoll: (postId: string, optionIndex: number) => void;
  addReply: (postId: string, content: string, parentId?: string) => PublicationResult | Promise<PublicationResult>;
  toggleReplyLike: (replyId: string) => void;
  removeReply: (replyId: string) => void;
  updateProfile: (profile: LocalProfile) => boolean | Promise<boolean>;
  updatePreference: <Key extends keyof SpillPreferences>(key: Key, value: SpillPreferences[Key]) => void;
  markActivityRead: (activityId: string) => void;
  markAllActivityRead: () => void;
  removePost: (postId: string) => void | Promise<boolean>;
  hidePost: (postId: string) => void;
  followAuthor: (author: string, enabled: boolean) => void;
  blockAuthor: (author: string) => void;
  muteAuthor: (author: string) => void;
  restoreAuthor: (filter: keyof AccountFilters, author: string) => void;
  openComposer: () => void;
  closeComposer: () => void;
  showNotice: (message: string) => void;
};

const SpillContext = createContext<SpillContextValue | null>(null);

export function SpillProvider({ children, viewer }: { children: ReactNode; viewer?: SpillContextValue["viewer"] }) {
  const pathname = usePathname();
  const postIdFromPath = pathname?.startsWith("/post/") ? pathname.slice(6).split("/")[0] || null : null;
  const isProfile = pathname === "/profile";
  const live = Boolean(viewer);
  const [feedState, setFeedState] = useState(() => viewer ? {
    posts: [], replies: [], profile: { displayName: viewer.name, bio: "" }, filters: { blocked: [], muted: [] },
  } : localPostRepository.initial());
  const { posts: storedPosts, replies: storedReplies, profile, filters: accountFilters } = feedState;
  const posts = useMemo(() => {
    const hidden = new Set([...accountFilters.blocked, ...accountFilters.muted]);
    if (!hidden.size) return storedPosts;
    const blocked = new Set(accountFilters.blocked);
    const hiddenCounts = new Map<string, number>();
    for (const reply of storedReplies) {
      if (!reply.deleted && blocked.has(reply.author)) hiddenCounts.set(reply.postId, (hiddenCounts.get(reply.postId) ?? 0) + 1);
    }
    return storedPosts.filter((post) => post.anonymous || !hidden.has(post.author)).map((post) => {
      const count = hiddenCounts.get(post.id);
      return count ? { ...post, replies: Math.max(0, post.replies - count) } : post;
    });
  }, [accountFilters, storedPosts, storedReplies]);
  const replies = useMemo(() => {
    const blocked = new Set(accountFilters.blocked);
    return blocked.size ? storedReplies.map((reply) => blocked.has(reply.author)
      ? { ...reply, author: "", hiddenByBlock: true, content: "", likes: 0, liked: false }
      : reply) : storedReplies;
  }, [accountFilters.blocked, storedReplies]);
  const [storageError, setStorageError] = useState("");
  const [preferences, setPreferences] = useState<SpillPreferences>(defaultPreferences);
  const [activity, setActivity] = useState<ActivityItem[]>(() => live ? [] : seedActivity);
  const noticeTimer = useRef<number | null>(null);
  const setPosts = useCallback((update: (posts: Post[]) => Post[]) => {
    setFeedState((current) => ({ ...current, posts: update(current.posts) }));
  }, []);
  const [activeTab, setActiveTab] = useState<FeedTab>(() => live ? "fresh" : "for-you");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  const [liveTopics, setLiveTopics] = useState<LiveTopicCount[]>([]);
  const [topicFilter, setTopicFilter] = useState<string | null>(null);
  const activeTopicFilter = pathname === "/explore" ? topicFilter : null;
  const [cursors, setCursors] = useState<Cursors>(emptyCursors);
  const [mutedWords, setMutedWords] = useState<string[]>([]);
  const [paging, setPaging] = useState(false);
  const pagingLock = useRef(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const [notice, setNotice] = useState("");
  const fetchId = useRef(0);
  const activeEndpoint = useRef("");
  const loadedPages = useRef<Record<CommunityList, number>>({ posts: 1, replies: 1, activity: 1 });

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 2400);
  }, []);

  const refreshCommunity = useCallback(async (endpoint: string, signal?: AbortSignal, preservePages = false) => {
    const id = ++fetchId.current;
    try {
      const response = await fetch(endpoint, { signal, cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 401 ? "Log in again to continue." : "Spill data could not be loaded.");
      const { anonymousByDefault, reactionNotifications, replyNotifications, mutedWords: words,
        activity: latestActivity, cursors: nextCursors, topics, ...data }: CommunityData = await response.json();
      if (id !== fetchId.current || activeEndpoint.current !== endpoint || signal?.aborted) return;

      const mergedCursors = { ...nextCursors };
      let mergedActivity = latestActivity;
      const mergedData = { ...data, posts: [...data.posts], replies: [...data.replies] };

      if (preservePages) {
        for (const list of ["posts", "replies", "activity"] as const) {
          const targetPages = loadedPages.current[list];
          for (let page = 1; page < targetPages; page += 1) {
            const cursor = mergedCursors[list];
            if (!cursor) break;
            const url = new URL(endpoint, window.location.origin);
            url.searchParams.set(cursorParams[list], cursor);
            const extraResponse = await fetch(url, { signal, cache: "no-store" });
            if (!extraResponse.ok) break;
            const extraData: CommunityData = await extraResponse.json();
            if (id !== fetchId.current || activeEndpoint.current !== endpoint || signal?.aborted) return;
            if (list === "activity") {
              mergedActivity = [
                ...mergedActivity,
                ...extraData.activity.filter((item) => !mergedActivity.some(({ id: itemId }) => itemId === item.id)),
              ];
            } else if (list === "posts") {
              mergedData.posts = [
                ...mergedData.posts,
                ...extraData.posts.filter((item) => !mergedData.posts.some(({ id: itemId }) => itemId === item.id)),
              ];
            } else {
              mergedData.replies = [
                ...mergedData.replies,
                ...extraData.replies.filter((item) => !mergedData.replies.some(({ id: itemId }) => itemId === item.id)),
              ];
            }
            mergedCursors[list] = extraData.cursors[list];
            if (mergedCursors[list] === cursor) break;
          }
        }
      }

      setFeedState(mergedData);
      setPreferences((current) => ({ ...current, anonymousByDefault, reactionNotifications, replyNotifications }));
      setMutedWords(words);
      setActivity(mergedActivity);
      setCursors(mergedCursors);
      setLiveTopics(topics ?? []);
      setStorageError("");
    } catch (error) {
      if (id !== fetchId.current || activeEndpoint.current !== endpoint || signal?.aborted) return;
      setStorageError(error instanceof Error ? error.message : "Spill data could not be loaded.");
    } finally {
      if (id === fetchId.current && activeEndpoint.current === endpoint && !signal?.aborted) setStorageReady(true);
    }
  }, []);

  const loadMore = useCallback(async (list: CommunityList) => {
    const cursor = cursors[list];
    const endpoint = activeEndpoint.current;
    if (!cursor || !endpoint || pagingLock.current) return;
    const version = fetchId.current;
    const url = new URL(endpoint, window.location.origin);
    url.searchParams.set(cursorParams[list], cursor);
    pagingLock.current = true;
    setPaging(true);
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error("Couldn’t load more. Try again.");
      const data: CommunityData = await response.json();
      if (fetchId.current !== version || activeEndpoint.current !== endpoint) return;
      if (list === "activity") setActivity((current) => [...current, ...data.activity.filter((item) => !current.some(({ id }) => id === item.id))]);
      else if (list === "posts") setFeedState((current) => ({ ...current, posts: [...current.posts, ...data.posts.filter((item) => !current.posts.some(({ id }) => id === item.id))] }));
      else setFeedState((current) => ({ ...current, replies: [...current.replies, ...data.replies.filter((item) => !current.replies.some(({ id }) => id === item.id))] }));
      loadedPages.current[list] += 1;
      setCursors((current) => ({ ...current, [list]: data.cursors[list] }));
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Couldn’t load more. Try again.");
    } finally {
      pagingLock.current = false;
      setPaging(false);
    }
  }, [cursors, showNotice]);

  const mutateInPlace = useCallback(async (
    body: Record<string, unknown>,
    apply: () => void,
    success?: string,
  ) => {
    try {
      await changeCommunity(body);
      apply();
      if (success) showNotice(success);
      return true;
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "This change could not be saved.");
      return false;
    }
  }, [showNotice]);

  const saveLiveChange = useCallback(async (body: Record<string, unknown>, success?: string) => {
    try {
      await changeCommunity(body);
      await refreshCommunity(activeEndpoint.current, undefined, true);
      if (success) showNotice(success);
      return true;
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "This change could not be saved.");
      return false;
    }
  }, [refreshCommunity, showNotice]);

  const savePublication = useCallback(async (body: Record<string, unknown>, success?: string): Promise<PublicationResult> => {
    try {
      await changeCommunity(body);
      await refreshCommunity(activeEndpoint.current, undefined, true);
      if (success) showNotice(success);
      return { ok: true };
    } catch (error) {
      return error instanceof CommunityError
        ? {
            ok: false,
            message: error.message,
            decision: error.decision,
            suggestedRewrite: error.suggestedRewrite,
            urgency: error.urgency,
            category: error.category,
          }
        : { ok: false, message: "The draft could not be published. Try again." };
    }
  }, [refreshCommunity, showNotice]);

  const updateMutedWord = useCallback((word: string, enabled: boolean) =>
    saveLiveChange({ action: "mutedWord", word, enabled }), [saveLiveChange]);

  useEffect(() => {
    if (!live) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (postIdFromPath) params.set("postId", postIdFromPath);
    if (isProfile) params.set("profile", "1");
    if (pathname === "/saved") params.set("scope", "saved");
    if (pathname === "/feed" && activeTab === "following") params.set("scope", "following");
    if ((pathname === "/feed" || pathname === "/explore") && deferredSearch) params.set("q", deferredSearch);
    if (pathname === "/explore" && activeTopicFilter) params.set("category", activeTopicFilter);
    const endpoint = appPath(`/api/community?${params}`);
    activeEndpoint.current = endpoint;
    const frame = window.requestAnimationFrame(() => {
      loadedPages.current = { posts: 1, replies: 1, activity: 1 };
      setStorageReady(false);
      setCursors(emptyCursors);
      void refreshCommunity(endpoint, controller.signal);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      controller.abort();
    };
  }, [activeTab, activeTopicFilter, deferredSearch, isProfile, live, pathname, postIdFromPath, refreshCommunity]);

  useEffect(() => {
    if (pathname === "/explore" || topicFilter === null) return;
    const frame = window.requestAnimationFrame(() => setTopicFilter(null));
    return () => window.cancelAnimationFrame(frame);
  }, [pathname, topicFilter]);

  useEffect(() => () => {
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
  }, []);

  useEffect(() => {
    if (live) return;
    const frame = window.requestAnimationFrame(() => {
      const savedState = localPostRepository.load();

      if (savedState) setFeedState(savedState);
      setPreferences(localPreferencesRepository.load());
      setActivity(localActivityRepository.load());
      setStorageReady(true);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [live]);

  useEffect(() => {
    if (live || !storageReady) {
      return;
    }

    const result = localPostRepository.save(feedState);
    const frame = window.requestAnimationFrame(() => setStorageError(result.ok ? "" : result.message));
    return () => window.cancelAnimationFrame(frame);
  }, [feedState, live, storageReady]);

  useEffect(() => {
    if (live || !storageReady) return;
    const preferencesResult = localPreferencesRepository.save(preferences);
    const activityResult = localActivityRepository.save(activity);
    const failed = [preferencesResult, activityResult].find((result) => !result.ok);
    const frame = window.requestAnimationFrame(() => setStorageError(failed && !failed.ok ? failed.message : ""));
    return () => window.cancelAnimationFrame(frame);
  }, [activity, live, preferences, storageReady]);

  const toggleLike = useCallback((postId: string) => {
    if (live) {
      const target = posts.find((post) => post.id === postId);
      if (!target) return;
      const nextLiked = !target.liked;
      void mutateInPlace(
        { action: "reaction", postId, enabled: nextLiked },
        () => setPosts((currentPosts) =>
          currentPosts.map((post) =>
            post.id === postId
              ? {
                  ...post,
                  liked: nextLiked,
                  likes: post.liked === nextLiked ? post.likes : Math.max(0, post.likes + (nextLiked ? 1 : -1)),
                }
              : post,
          ),
        ),
      );
      return;
    }
    setPosts((currentPosts) =>
      currentPosts.map((post) =>
        post.id === postId
          ? {
              ...post,
              liked: !post.liked,
              likes: Math.max(0, post.likes + (post.liked ? -1 : 1)),
            }
          : post,
      ),
    );
  }, [live, mutateInPlace, posts, setPosts]);

  const toggleSaved = useCallback((postId: string) => {
    if (live) {
      const target = posts.find((post) => post.id === postId);
      if (!target) return;
      const nextSaved = !target.saved;
      void mutateInPlace(
        { action: "bookmark", postId, enabled: nextSaved },
        () => setPosts((currentPosts) =>
          currentPosts.map((post) => (post.id === postId ? { ...post, saved: nextSaved } : post)),
        ),
      );
      return;
    }
    setPosts((currentPosts) =>
      currentPosts.map((post) =>
        post.id === postId ? { ...post, saved: !post.saved } : post,
      ),
    );
  }, [live, mutateInPlace, posts, setPosts]);

  const addPost = useCallback((input: AddPostInput | string): PublicationResult | Promise<PublicationResult> => {
    const nextInput = typeof input === "string" ? { content: input } : input;
    if (live) {
      return (async () => {
        const result = await savePublication(
          { ...nextInput, anonymous: nextInput.anonymous ?? true, action: "createPost" },
          "Your spill is live.",
        );
        if (result.ok) setActiveTab("fresh");
        return result;
      })();
    }
    const newPost: Post = {
      id: `spill-${crypto.randomUUID()}`,
      author: nextInput.anonymous ? "anonymous" : "sunflower",
      time: "now",
      topic: "campus life",
      content: nextInput.content.trim(),
      likes: 0,
      replies: 0,
      liked: false,
      saved: false,
      anonymous: nextInput.anonymous,
      image: nextInput.image,
      contentNote: nextInput.contentNote?.trim() || undefined,
      poll: nextInput.pollOptions?.length
        ? {
            options: nextInput.pollOptions.map((label) => ({ label, percentage: 0 })),
            votes: 0,
          }
        : undefined,
      avatar: nextInput.anonymous ? "ghost" : "spark",
      avatarTone: nextInput.anonymous ? "violet" : "lime",
    };

    setPosts((currentPosts) => [newPost, ...currentPosts]);
    setActiveTab("for-you");
    showNotice("Your spill is live.");
    return { ok: true };
  }, [live, savePublication, setPosts, showNotice]);

  const updatePost = useCallback((postId: string, content: string): PublicationResult | Promise<PublicationResult> => {
    const nextContent = content.trim();
    if (!nextContent) return { ok: false, message: "Write something before saving." };
    if (live) return savePublication({ action: "editPost", postId, content: nextContent });
    setPosts((currentPosts) =>
      currentPosts.map((post) => (post.id === postId ? { ...post, content: nextContent } : post)),
    );
    return { ok: true };
  }, [live, savePublication, setPosts]);

  const voteInPoll = useCallback((postId: string, optionIndex: number) => {
    if (live) {
      void saveLiveChange({ action: "vote", postId, option: optionIndex });
      return;
    }
    setPosts((current) => current.map((post) => {
      const poll = post.poll;
      if (post.id !== postId || !poll || poll.selectedOption !== undefined
        || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= poll.options.length) return post;
      // Convert the fixture percentages to counts once; subsequent votes use exact counts.
      const counts = poll.options.map((option) => option.votes ?? Math.round(option.percentage * poll.votes / 100));
      const roundingDifference = poll.votes - counts.reduce((sum, count) => sum + count, 0);
      const largestIndex = counts.indexOf(Math.max(...counts));
      counts[largestIndex] += roundingDifference;
      counts[optionIndex] += 1;
      const votes = poll.votes + 1;
      const percentages = counts.map((count) => Math.floor(count * 100 / votes));
      const byRemainder = counts.map((count, index) => ({ index, remainder: (count * 100 / votes) % 1 }))
        .sort((a, b) => b.remainder - a.remainder);
      const missing = 100 - percentages.reduce((sum, percentage) => sum + percentage, 0);
      for (let index = 0; index < missing; index += 1) percentages[byRemainder[index].index] += 1;
      return { ...post, poll: { votes, selectedOption: optionIndex,
        options: poll.options.map((option, index) => ({ ...option, votes: counts[index], percentage: percentages[index] })) } };
    }));
  }, [live, saveLiveChange, setPosts]);

  const addReply = useCallback((postId: string, content: string, parentId?: string): PublicationResult | Promise<PublicationResult> => {
    const text = content.trim();
    const parent = parentId ? replies.find((item) => item.id === parentId && item.postId === postId && !item.deleted && !item.hiddenByBlock) : undefined;
    if (!storageReady || !text || text.length > 280 || !posts.some((post) => post.id === postId) || (parentId && !parent)) {
      return { ok: false, message: "This reply couldn’t be published. Check the conversation and try again." };
    }
    if (live) return savePublication({ action: "reply", postId, content: text, parentId }, "Reply added to the conversation.");
    const reply: ConversationReply = {
      id: `reply-${crypto.randomUUID()}`, postId, parentId, content: text,
      author: "sunflower", time: "now", likes: 0, liked: false,
      depth: parent ? Math.min(parent.depth + 1, 3) : 0,
      createdAt: Date.now(), avatar: "spark", avatarTone: "lime",
    };
    setFeedState((current) => ({ ...current,
      replies: [...current.replies, reply],
      posts: current.posts.map((post) => post.id === postId ? { ...post, replies: post.replies + 1 } : post),
    }));
    showNotice("Reply added to the conversation.");
    return { ok: true };
  }, [live, posts, replies, savePublication, showNotice, storageReady]);

  const toggleReplyLike = useCallback((replyId: string) => {
    if (live) {
      const reply = replies.find((item) => item.id === replyId && !item.deleted && !item.hiddenByBlock);
      if (!reply) return;
      const nextLiked = !reply.liked;
      void mutateInPlace(
        { action: "replyReaction", postId: reply.postId, replyId, enabled: nextLiked },
        () => setFeedState((current) => ({
          ...current,
          replies: current.replies.map((item) =>
            item.id === replyId && !item.deleted
              ? {
                  ...item,
                  liked: nextLiked,
                  likes: item.liked === nextLiked ? item.likes : Math.max(0, item.likes + (nextLiked ? 1 : -1)),
                }
              : item,
          ),
        })),
      );
      return;
    }
    setFeedState((current) => ({ ...current,
      replies: current.replies.map((reply) => reply.id === replyId && !reply.deleted
        ? { ...reply, liked: !reply.liked, likes: Math.max(0, reply.likes + (reply.liked ? -1 : 1)) } : reply),
    }));
  }, [live, mutateInPlace, replies]);

  const removeReply = useCallback((replyId: string) => {
    if (live) {
      const reply = replies.find((item) => item.id === replyId);
      if (reply) void saveLiveChange({ action: "deleteReply", postId: reply.postId, replyId }, "Your reply was deleted.");
      return;
    }
    setFeedState((current) => {
      const reply = current.replies.find((item) => item.id === replyId);
      if (!reply || reply.author !== "sunflower" || reply.deleted) return current;
      return { ...current,
        replies: current.replies.map((item) => item.id === replyId
          ? { ...item, deleted: true, content: "", liked: false, likes: 0 } : item),
        posts: current.posts.map((post) => post.id === reply.postId
          ? { ...post, replies: Math.max(0, post.replies - 1) } : post),
      };
    });
    showNotice("Your reply was deleted.");
  }, [live, replies, saveLiveChange, showNotice]);

  const updateProfile = useCallback((next: LocalProfile) => {
    if (!next.displayName.trim()) return false;
    const trimmed = { displayName: next.displayName.trim().slice(0, 40), bio: next.bio.trim().slice(0, 160) };
    if (live) {
      return mutateInPlace(
        { ...next, action: "profile" },
        () => setFeedState((current) => ({ ...current, profile: trimmed })),
        "Your profile was updated.",
      );
    }
    setFeedState((current) => ({ ...current, profile: trimmed }));
    showNotice("Your profile was updated.");
    return true;
  }, [live, mutateInPlace, showNotice]);

  const updatePreference = useCallback(<Key extends keyof SpillPreferences>(key: Key, nextValue: SpillPreferences[Key]) => {
    if (live) {
      if (key === "anonymousByDefault") {
        void mutateInPlace(
          { action: "anonymousDefault", enabled: nextValue },
          () => setPreferences((current) => ({ ...current, [key]: nextValue })),
          "Preference saved.",
        );
      }
      if (key === "reactionNotifications" || key === "replyNotifications") {
        void mutateInPlace(
          {
            action: "notificationPreference",
            preference: key === "reactionNotifications" ? "reactions" : "replies",
            enabled: nextValue,
          },
          () => setPreferences((current) => ({ ...current, [key]: nextValue })),
          "Preference saved.",
        );
      }
      return;
    }
    setPreferences((current) => ({ ...current, [key]: nextValue }));
    showNotice("Preference saved.");
  }, [live, mutateInPlace, showNotice]);

  const markActivityRead = useCallback((activityId: string) => {
    if (live) {
      void mutateInPlace(
        { action: "readActivity", notificationId: activityId },
        () => setActivity((items) => items.map((item) => (item.id === activityId ? { ...item, unread: false } : item))),
      );
      return;
    }
    setActivity((items) => items.map((item) => item.id === activityId ? { ...item, unread: false } : item));
  }, [live, mutateInPlace]);

  const markAllActivityRead = useCallback(() => {
    if (live) {
      void mutateInPlace(
        { action: "readActivity" },
        () => setActivity((items) => items.map((item) => (item.unread ? { ...item, unread: false } : item))),
        "All activity marked as read.",
      );
      return;
    }
    setActivity((items) => items.map((item) => item.unread ? { ...item, unread: false } : item));
    showNotice("All activity marked as read.");
  }, [live, mutateInPlace, showNotice]);

  const removePost = useCallback((postId: string) => {
    if (live) {
      return mutateInPlace(
        { action: "deletePost", postId },
        () => setFeedState((current) => ({
          ...current,
          posts: current.posts.filter((post) => post.id !== postId),
          replies: current.replies.filter((reply) => reply.postId !== postId),
        })),
        "Your spill was deleted.",
      );
    }
    setFeedState((current) => ({ ...current,
      posts: current.posts.filter((post) => post.id !== postId),
      replies: current.replies.filter((reply) => reply.postId !== postId),
    }));
  }, [live, mutateInPlace]);

  const hidePost = useCallback((postId: string) => {
    if (live) {
      void mutateInPlace(
        { action: "hidePost", postId },
        () => setFeedState((current) => ({
          ...current,
          posts: current.posts.filter((post) => post.id !== postId),
          replies: current.replies.filter((reply) => reply.postId !== postId),
        })),
      );
      return;
    }
    void removePost(postId);
  }, [live, mutateInPlace, removePost]);

  const followAuthor = useCallback((author: string, enabled: boolean) => {
    void saveLiveChange({ action: "follow", handle: author, enabled }, enabled ? `Following @${author}.` : `Unfollowed @${author}.`);
  }, [saveLiveChange]);

  const addAccountFilter = useCallback((filter: keyof AccountFilters, author: string) => {
    setFeedState((current) => current.filters[filter].includes(author) ? current : {
      ...current, filters: { ...current.filters, [filter]: [...current.filters[filter], author] },
    });
  }, []);

  const blockAuthor = useCallback((author: string) => {
    if (live) {
      void saveLiveChange({ action: "accountFilter", kind: "blocked", handle: author, enabled: true }, `@${author} blocked.`);
      return;
    }
    addAccountFilter("blocked", author);
    showNotice(`@${author} blocked.`);
  }, [addAccountFilter, live, saveLiveChange, showNotice]);

  const muteAuthor = useCallback((author: string) => {
    if (live) {
      void saveLiveChange({ action: "accountFilter", kind: "muted", handle: author, enabled: true }, `@${author} muted.`);
      return;
    }
    addAccountFilter("muted", author);
    showNotice(`@${author} muted.`);
  }, [addAccountFilter, live, saveLiveChange, showNotice]);

  const restoreAuthor = useCallback((filter: keyof AccountFilters, author: string) => {
    const message = filter === "blocked" ? `@${author} unblocked.` : `@${author} unmuted.`;
    if (live) {
      void saveLiveChange({ action: "accountFilter", kind: filter, handle: author, enabled: false }, message);
      return;
    }
    setFeedState((current) => ({
      ...current, filters: { ...current.filters, [filter]: current.filters[filter].filter((item) => item !== author) },
    }));
    showNotice(message);
  }, [live, saveLiveChange, showNotice]);

  const openComposer = useCallback(() => setComposerOpen(true), []);
  const closeComposer = useCallback(() => setComposerOpen(false), []);

  const value = useMemo<SpillContextValue>(
    () => ({
      viewer,
      posts,
      replies,
      profile,
      preferences,
      accountFilters,
      activity,
      unreadActivityCount: activity.filter((item) => item.unread).length,
      storageError,
      activeTab,
      composerOpen,
      storageReady,
      notice,
      search,
      setSearch,
      liveTopics,
      topicFilter,
      setTopicFilter,
      cursors,
      paging,
      loadMore,
      mutedWords,
      updateMutedWord,
      setActiveTab,
      toggleLike,
      toggleSaved,
      addPost,
      updatePost,
      voteInPoll,
      addReply,
      toggleReplyLike,
      removeReply,
      updateProfile,
      updatePreference,
      markActivityRead,
      markAllActivityRead,
      removePost,
      hidePost,
      followAuthor,
      blockAuthor,
      muteAuthor,
      restoreAuthor,
      openComposer,
      closeComposer,
      showNotice,
    }),
    [
      viewer,
      posts,
      replies,
      profile,
      preferences,
      accountFilters,
      activity,
      storageError,
      activeTab,
      composerOpen,
      storageReady,
      notice,
      search,
      liveTopics,
      topicFilter,
      cursors,
      paging,
      loadMore,
      mutedWords,
      updateMutedWord,
      toggleLike,
      toggleSaved,
      addPost,
      updatePost,
      voteInPoll,
      addReply,
      toggleReplyLike,
      removeReply,
      updateProfile,
      updatePreference,
      markActivityRead,
      markAllActivityRead,
      removePost,
      hidePost,
      followAuthor,
      blockAuthor,
      muteAuthor,
      restoreAuthor,
      openComposer,
      closeComposer,
      showNotice,
    ],
  );

  return <SpillContext.Provider value={value}>{children}</SpillContext.Provider>;
}

export function useSpill() {
  const context = useContext(SpillContext);

  if (!context) {
    throw new Error("useSpill must be used inside SpillProvider");
  }

  return context;
}

