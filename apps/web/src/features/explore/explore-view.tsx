"use client";

import { useDeferredValue, useEffect } from "react";
import { ArrowUpRight, Search, Sparkles, TrendingUp } from "lucide-react";
import { PostCard } from "@/components/app/post-card";
import { PageHeading } from "@/components/ui/page-heading";
import { LoadMore } from "@/components/ui/load-more";
import { trendingTopics } from "@/data/mock-data";
import { isPostCategory } from "@/lib/post-topics";
import { useSpill } from "@/providers/spill-provider";
import styles from "./explore-view.module.css";

const communities = [
  { name: "Campus life", members: "12.8k voices", tone: "coral" },
  { name: "Small wins", members: "8.2k voices", tone: "lime" },
  { name: "Unsent thoughts", members: "6.7k voices", tone: "violet" },
];

export function ExploreView({
  initialTopic,
  initialCategory,
}: {
  initialTopic?: string;
  initialCategory?: string;
} = {}) {
  const { viewer, posts, search: query, setSearch: setQuery, liveTopics, topicFilter, setTopicFilter, storageReady, storageError } = useSpill();

  useEffect(() => {
    if (!viewer && initialTopic) {
      setQuery(initialTopic);
    }
  }, [initialTopic, setQuery, viewer]);

  useEffect(() => {
    if (viewer && isPostCategory(initialCategory)) {
      setTopicFilter(initialCategory);
    }
  }, [initialCategory, setTopicFilter, viewer]);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const activeTopic = liveTopics.find((item) => item.category === topicFilter);
  const results = viewer ? posts : deferredQuery
    ? posts.filter((post) =>
        `${post.author} ${post.topic} ${post.content}`.toLowerCase().includes(deferredQuery),
      )
    : posts.slice(0, 2);

  return (
    <div>
      <PageHeading
        title="Explore"
        description="Follow a thought, find your people, or wander somewhere unexpected."
      />

      <div className={styles.content}>
        <label className={styles.search}>
          <Search size={21} aria-hidden="true" />
          <span className="sr-only">Search Spill</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search spills, topics, or people…"
          />
        </label>

        {viewer && liveTopics.length > 0 ? (
          <section aria-labelledby="campus-topics-title" className={styles.campusTopics}>
            <div className={styles.sectionTitleRow}>
              <h2 id="campus-topics-title">Campus topics</h2>
              <span>{topicFilter ? "Tap again to show all" : "Filter by category"}</span>
            </div>
            <div className={styles.topicPills}>
              {liveTopics.map((item) => {
                const selected = topicFilter === item.category;
                return (
                  <button
                    type="button"
                    key={item.category}
                    className={selected ? `${styles.topicPill} ${styles.topicPillActive}` : styles.topicPill}
                    aria-pressed={selected}
                    onClick={() => setTopicFilter(selected ? null : item.category)}
                  >
                    <span>{item.label}</span>
                    <span className={styles.topicPillCount}>{item.count}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {!storageReady && viewer ? <p role="status">Searching spills…</p> : storageError && viewer ? <p role="alert">{storageError}</p> : deferredQuery ? (
          <section aria-labelledby="search-results" className={styles.results}>
            <div className={styles.sectionTitleRow}>
              <h2 id="search-results">Results for “{query}”</h2>
              <span>{results.length} shown</span>
            </div>
            {results.length ? (
              results.map((post) => <PostCard key={post.id} post={post} />)
            ) : (
              <div className={styles.empty}>
                <Sparkles size={26} aria-hidden="true" />
                <h3>No spills found yet.</h3>
                <p>Try a topic like “campus life” or a softer keyword.</p>
              </div>
            )}
          </section>
        ) : (
          <>
            {!viewer ? <section aria-labelledby="trending-title" className={styles.trending}>
              <div className={styles.sectionTitleRow}>
                <h2 id="trending-title">Happening now</h2>
                <TrendingUp size={21} aria-hidden="true" />
              </div>
              <div className={styles.topicList}>
                {trendingTopics.map((topic, index) => (
                  <button
                    type="button"
                    key={topic.label}
                    className={styles.topic}
                    onClick={() => setQuery(topic.label)}
                  >
                    <span className={styles.topicIndex} aria-hidden="true">0{index + 1}</span>
                    <span>
                      <strong>{topic.label}</strong>
                      <small>{topic.count}</small>
                    </span>
                    <ArrowUpRight size={19} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section> : null}

            {!viewer ? <section aria-labelledby="communities-title" className={styles.communities}>
              <div className={styles.sectionTitleRow}>
                <h2 id="communities-title">Find your corner</h2>
                <span>Communities for every kind of day</span>
              </div>
              <div className={styles.communityGrid}>
                {communities.map((community) => (
                  <button
                    type="button"
                    key={community.name}
                    className={styles.community}
                    onClick={() => setQuery(community.name)}
                  >
                    <span className={`${styles.swatch} ${styles[community.tone]}`} aria-hidden="true" />
                    <strong>{community.name}</strong>
                    <small>{community.members}</small>
                    <span className={styles.join}>Explore</span>
                  </button>
                ))}
              </div>
            </section> : null}

            <section aria-labelledby="conversation-title" className={styles.results}>
              <div className={styles.sectionTitleRow}>
                <h2 id="conversation-title">Conversations worth joining</h2>
                <span>{activeTopic ? activeTopic.label : "Fresh from your campus"}</span>
              </div>
              {results.map((post) => <PostCard key={post.id} post={post} />)}
              {!results.length ? <p>No spills to explore yet.</p> : null}
            </section>
          </>
        )}
        <LoadMore list="posts">Load more results</LoadMore>
      </div>
    </div>
  );
}

