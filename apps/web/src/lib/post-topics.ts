import type { CampusIssue } from "@/lib/campus-issues";
import type { Topic } from "@/types/models";

export const postCategories = [
  "teaching_quality",
  "exams_and_grading",
  "administration",
  "infrastructure",
  "safety",
  "communication",
  "community",
] as const;

export type PostCategory = (typeof postCategories)[number];

export function isPostCategory(value: unknown): value is PostCategory {
  return typeof value === "string" && (postCategories as readonly string[]).includes(value);
}

const categoryToTopicMap: Record<PostCategory, Topic> = {
  teaching_quality: "teaching quality",
  exams_and_grading: "exams & grading",
  administration: "administration",
  infrastructure: "infrastructure",
  safety: "safety",
  communication: "communication",
  community: "campus life",
};

export function postCategoryToTopic(category: string | null | undefined): Topic {
  return isPostCategory(category) ? categoryToTopicMap[category] : "campus life";
}

const categoryToIssueCategoryMap: Partial<Record<PostCategory, CampusIssue["category"]>> = {
  teaching_quality: "Teaching quality",
  exams_and_grading: "Exams and grading",
  administration: "Administration",
  infrastructure: "Infrastructure",
  safety: "Safety",
  communication: "Communication",
};

export function postCategoryToIssueCategory(
  category: string | null | undefined,
): CampusIssue["category"] | undefined {
  return isPostCategory(category) ? categoryToIssueCategoryMap[category] : undefined;
}
