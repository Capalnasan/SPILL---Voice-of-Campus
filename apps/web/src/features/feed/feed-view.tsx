"use client";

import { Search } from "lucide-react";
import { useDeferredValue, useMemo } from "react";
import { PostCard } from "@/components/app/post-card";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadMore } from "@/components/ui/load-more";
import { navigateTabs } from "@/components/ui/tab-navigation";
import { useSpill, type FeedTab } from "@/providers/spill-provider";
import { QuickComposer } from "./quick-composer";
import styles from "./feed-view.module.css";

const tabs: Array<{ id: FeedTab; label: string }> = [
  { id: "for-you", label: "For you" },
  { id: "fresh", label: "Fresh" },
  { id: "following", label: "Following" },
];

const followingAuthors = new Set(["midnightlibrary", "northstar", "sunnysideup"]);

export function FeedView() {
  const { viewer, activeTab, posts, setActiveTab, storageReady, search: query, setSearch: setQuery, storageError } = useSpill();
  const deferredQuery = useDeferredValue(query.trim().toLocaleLowerCase());

  const visiblePosts = useMemo(() => {
    if (viewer) return posts;
    const tabPosts = activeTab === "following"
      ? posts.filter((post) => followingAuthors.has(post.author))
      : posts;

    if (!deferredQuery) {
      return tabPosts;
    }

    return tabPosts.filter((post) =>
      `${post.author} ${post.topic} ${post.content}`.toLocaleLowerCase().includes(deferredQuery),
    );
  }, [activeTab, deferredQuery, posts, viewer]);

  return (
    <section className={styles.feed} aria-labelledby="feed-title">
      <div className={styles.headingRow}>
        <h1 className="display-type" id="feed-title">Home</h1>
        <label className={styles.search}>
          <Search aria-hidden="true" />
          <span className="sr-only">Search spills, topics, or people</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search spills, topics, or people…"
          />
        </label>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Feed filters" onKeyDown={navigateTabs}>
        {tabs.filter((tab) => !viewer || tab.id !== "for-you").map((tab) => (
          <button
            id={`feed-tab-${tab.id}`}
            type="button"
            role="tab"
            key={tab.id}
            aria-selected={activeTab === tab.id}
            tabIndex={activeTab === tab.id ? 0 : -1}
            aria-controls="feed-posts"
            className={activeTab === tab.id ? styles.activeTab : ""}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <QuickComposer />

      <div
        className={styles.posts}
        id="feed-posts"
        role="tabpanel"
        aria-labelledby={`feed-tab-${activeTab}`}
      >
        {!storageReady ? (
          <div className={styles.skeletons} aria-label="Loading spills" aria-busy="true">
            {[0, 1, 2].map((item) => (
              <div className={styles.skeleton} key={item}>
                <i /><span><b /><b /><b /></span>
              </div>
            ))}
          </div>
        ) : storageError ? (
          <EmptyState title="Couldn’t load the feed." description={storageError} />
        ) : visiblePosts.length > 0 ? (
          visiblePosts.map((post) => <PostCard post={post} key={post.id} />)
        ) : (
          <EmptyState title="Nothing spilled here yet." description="Try another search or feed." />
        )}
        <LoadMore list="posts">Load more spills</LoadMore>
      </div>
    </section>
  );
}

