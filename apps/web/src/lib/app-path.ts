export const appBasePath = process.env.NEXT_PUBLIC_SPILL_BASE_PATH || "";

// Next.js prefixes Link and router destinations. Browser APIs and image sources need the public path.
export function appPath(path: `/${string}`) {
  return `${appBasePath}${path}`;
}
