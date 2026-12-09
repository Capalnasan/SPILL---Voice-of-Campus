"use client";

import { useSpill, type CommunityList } from "@/providers/spill-provider";
import styles from "./load-more.module.css";

export function LoadMore({ list, children }: { list: CommunityList; children: string }) {
  const { cursors, loadMore, paging, storageReady } = useSpill();
  if (!storageReady || !cursors[list]) return null;
  return <button className={styles.button} type="button" disabled={paging} onClick={() => loadMore(list)}>
    {paging ? "Loading…" : children}
  </button>;
}
