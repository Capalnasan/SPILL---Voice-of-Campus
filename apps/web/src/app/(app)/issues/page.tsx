import type { Metadata } from "next";
import { IssuesView } from "@/features/issues/issues-view";

export const metadata: Metadata = { title: "Campus issues" };

export default async function IssuesPage({ searchParams }: { searchParams: Promise<{ desk?: string }> }) {
  return <IssuesView desk={(await searchParams).desk === "1"} />;
}
