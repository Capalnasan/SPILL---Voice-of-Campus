import type { Metadata } from "next";
import { ExploreView } from "@/features/explore/explore-view";

export const metadata: Metadata = {
  title: "Explore",
  description: "Find conversations, topics, and people on Spill.",
};

export default async function ExplorePage({
  searchParams,
}: {
  searchParams: Promise<{ topic?: string; category?: string }>;
}) {
  const params = await searchParams;
  return <ExploreView initialTopic={params.topic} initialCategory={params.category} />;
}

