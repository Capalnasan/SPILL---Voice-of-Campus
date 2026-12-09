import type { Metadata } from "next";
import { IssuesView } from "@/features/issues/issues-view";
import { isIssueCategory } from "@/lib/campus-issues";

export const metadata: Metadata = { title: "Campus issues" };

export default async function IssuesPage({
  searchParams,
}: {
  searchParams: Promise<{ desk?: string; category?: string; sensitive?: string }>;
}) {
  const params = await searchParams;
  const validCategory = isIssueCategory(params.category) ? params.category : undefined;
  return (
    <IssuesView
      desk={params.desk === "1"}
      initialCategory={validCategory}
      initialSensitive={params.sensitive === "1"}
    />
  );
}
