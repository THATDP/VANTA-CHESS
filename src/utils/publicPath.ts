const configuredBasePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");

/** Prefix a file served from /public for a GitHub Pages project site. */
export function publicAssetPath(path: string): string {
  const normalized = `/${path.replace(/^\/+/, "")}`;
  return `${configuredBasePath}${normalized}`;
}
