import { NOTES_FIELD_CANDIDATES } from "./bookmark-schema";

export type PageContextType =
  | "linkedin-profile"
  | "linkedin-post"
  | "twitter-profile"
  | "tweet"
  | "youtube-video"
  | "video-platform"
  | "newsletter";

export interface PageContext {
  type: PageContextType;
  browserUrl: string;
  title: string;
  hostname: string;
  sourceName: string;
  sourceDetail: string;
  sourceBadge: string;
  favicon: string;
  initialTags: string[];
  existingFields?: Record<string, string[]>;
  existingNotes?: string;
  /** Set when editing an existing Airtable row (curation / duplicate flow). */
  existingRecordId?: string;
  /** `url_field` from airtable_config.json (column holding bookmark URL). */
  airtableUrlFieldName?: string;
}

const PAGE_CONTEXTS: Record<PageContextType, PageContext> = {
  "linkedin-profile": {
    type: "linkedin-profile",
    browserUrl: "https://www.linkedin.com/in/alex-morgan-product/",
    title: "Alex Morgan — Product Design Leader | LinkedIn",
    hostname: "linkedin.com",
    sourceName: "People CRM",
    sourceDetail: "Existing tags loaded from LinkedIn profile enrichment.",
    sourceBadge: "Profile tags",
    favicon: "https://www.google.com/s2/favicons?domain=linkedin.com&sz=32",
    initialTags: ["Design", "Hiring", "B2B SaaS", "Warm intro"],
  },
  "linkedin-post": {
    type: "linkedin-post",
    browserUrl: "https://www.linkedin.com/feed/update/urn:li:activity:7347654321987654321/",
    title: "Scaling design systems across product teams",
    hostname: "linkedin.com",
    sourceName: "Social listening feed",
    sourceDetail: "Existing tags loaded from the post engagement stream.",
    sourceBadge: "Post tags",
    favicon: "https://www.google.com/s2/favicons?domain=linkedin.com&sz=32",
    initialTags: ["Design systems", "Comment later", "Thought leader"],
  },
  "twitter-profile": {
    type: "twitter-profile",
    browserUrl: "https://x.com/vercel",
    title: "Vercel (@vercel) / X",
    hostname: "x.com",
    sourceName: "Creator graph",
    sourceDetail: "Existing tags loaded from the social profile dataset.",
    sourceBadge: "Profile tags",
    favicon: "https://www.google.com/s2/favicons?domain=x.com&sz=32",
    initialTags: ["Frontend", "Infra", "Follow up"],
  },
  tweet: {
    type: "tweet",
    browserUrl: "https://x.com/dan_abramov/status/1898765432109876543",
    title: "Hot take on React compiler ergonomics",
    hostname: "x.com",
    sourceName: "Post archive",
    sourceDetail: "Existing tags loaded from saved tweet conversations.",
    sourceBadge: "Tweet tags",
    favicon: "https://www.google.com/s2/favicons?domain=x.com&sz=32",
    initialTags: ["React", "Insight", "Reply later"],
  },
  "youtube-video": {
    type: "youtube-video",
    browserUrl: "https://www.youtube.com/watch?v=Z4n1T8K9g7Q",
    title: "Advanced TypeScript Patterns for UI Engineers",
    hostname: "youtube.com",
    sourceName: "Watch history sync",
    sourceDetail: "Existing tags loaded from your saved YouTube knowledge base.",
    sourceBadge: "Video tags",
    favicon: "https://www.google.com/s2/favicons?domain=youtube.com&sz=32",
    initialTags: ["TypeScript", "Deep dive", "Watch again"],
  },
  "video-platform": {
    type: "video-platform",
    browserUrl: "https://vimeo.com/123456789",
    title: "Brand Story Reel — Motion References",
    hostname: "vimeo.com",
    sourceName: "Video catalog",
    sourceDetail: "Existing tags loaded from the external video ingestion source.",
    sourceBadge: "Video tags",
    favicon: "https://www.google.com/s2/favicons?domain=vimeo.com&sz=32",
    initialTags: ["Motion", "Reference", "Storytelling"],
  },
  newsletter: {
    type: "newsletter",
    browserUrl: "https://www.notboring.co/p/the-future-of-search",
    title: "The Future of Search — Not Boring by Packy McCormick",
    hostname: "notboring.co",
    sourceName: "Reading inbox",
    sourceDetail: "Existing tags loaded from newsletter issue history.",
    sourceBadge: "Newsletter tags",
    favicon: "https://www.google.com/s2/favicons?domain=notboring.co&sz=32",
    initialTags: ["Newsletter", "AI", "Long read"],
  },
};

const FALLBACK_CONTEXT = PAGE_CONTEXTS["linkedin-profile"];

export const ALL_TAGS = [
  "AI",
  "Architecture",
  "B2B SaaS",
  "Comment later",
  "Deep dive",
  "Design",
  "Design systems",
  "Follow up",
  "Frontend",
  "Hiring",
  "Infra",
  "Insight",
  "Long read",
  "Motion",
  "Newsletter",
  "Performance",
  "Productivity",
  "React",
  "Reference",
  "Reply later",
  "Research",
  "Storytelling",
  "Thought leader",
  "Tools",
  "TypeScript",
  "Warm intro",
  "Watch again",
];

export const PAGE_CONTEXT_OPTIONS = [
  { label: "LinkedIn profile", value: PAGE_CONTEXTS["linkedin-profile"].browserUrl },
  { label: "LinkedIn post", value: PAGE_CONTEXTS["linkedin-post"].browserUrl },
  { label: "Twitter profile", value: PAGE_CONTEXTS["twitter-profile"].browserUrl },
  { label: "Tweet", value: PAGE_CONTEXTS.tweet.browserUrl },
  { label: "YouTube video", value: PAGE_CONTEXTS["youtube-video"].browserUrl },
  { label: "Other video platform", value: PAGE_CONTEXTS["video-platform"].browserUrl },
  { label: "Newsletter", value: PAGE_CONTEXTS.newsletter.browserUrl },
] as const;

export function detectPageContext(rawUrl: string): PageContext {
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.replace(/^www\./, "");
    const path = url.pathname;

    if (hostname === "linkedin.com") {
      if (path.startsWith("/in/")) return PAGE_CONTEXTS["linkedin-profile"];
      if (path.startsWith("/feed/update/") || path.includes("/posts/")) return PAGE_CONTEXTS["linkedin-post"];
    }

    if (hostname === "x.com" || hostname === "twitter.com") {
      const segments = path.split("/").filter(Boolean);
      if (segments.length === 1) return PAGE_CONTEXTS["twitter-profile"];
      if (segments.length >= 3 && segments[1] === "status") return PAGE_CONTEXTS.tweet;
    }

    if (hostname === "youtube.com" || hostname === "youtu.be") {
      return PAGE_CONTEXTS["youtube-video"];
    }

    if (["vimeo.com", "loom.com", "wistia.com"].includes(hostname)) {
      return PAGE_CONTEXTS["video-platform"];
    }

    return PAGE_CONTEXTS.newsletter;
  } catch {
    return FALLBACK_CONTEXT;
  }
}

/** Normalize Airtable cell values to the string[][] shape DataCatalogDrawer expects. */
function airtableValueToStrings(value: unknown): string[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === "boolean") return [value ? "true" : "false"];
  return [String(value)];
}

/**
 * Build a PageContext for the Chrome extension popup from the active tab URL/title
 * and an optional existing Airtable record (duplicate / edit flow).
 */
export function pageContextForExtension(
  rawUrl: string,
  tabTitle: string,
  existingRecord:
    | { id?: string; fields: Record<string, unknown> }
    | null
    | undefined,
  airtableUrlFieldName: string = "Link"
): PageContext {
  const template = detectPageContext(rawUrl || "https://example.com/");
  const fields = existingRecord?.fields;

  let existingNotes: string | undefined;
  if (fields) {
    for (const name of NOTES_FIELD_CANDIDATES) {
      const v = fields[name];
      if (v == null) continue;
      existingNotes = Array.isArray(v) ? v.map(String).join("\n") : String(v);
      break;
    }
  }

  const existingFields =
    fields && Object.keys(fields).length > 0
      ? Object.fromEntries(
          Object.entries(fields).map(([k, v]) => [k, airtableValueToStrings(v)])
        )
      : undefined;

  return {
    ...template,
    browserUrl: rawUrl || template.browserUrl,
    title: (tabTitle || template.title).slice(0, 500),
    existingFields,
    existingNotes,
    existingRecordId:
      existingRecord?.id != null && String(existingRecord.id).trim() !== ""
        ? String(existingRecord.id)
        : undefined,
    airtableUrlFieldName: airtableUrlFieldName.trim() || "Link",
  };
}
