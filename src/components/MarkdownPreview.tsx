import { memo } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { cn } from "@/lib/utils";

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    a: [
      ...(defaultSchema.attributes?.a ?? []),
      "target",
      "rel",
    ],
  },
};

const markdownComponents: Components = {
  a({ href, children, ...props }) {
    return (
      <a
        {...props}
        href={href && href !== "" ? href : undefined}
        target="_blank"
        rel="noopener noreferrer"
        className="text-accent underline underline-offset-2 hover:text-accent/90"
      >
        {children}
      </a>
    );
  },
};

export const MarkdownPreview = memo(function MarkdownPreview({
  source,
  className,
}: {
  source: string;
  className?: string;
}) {
  const trimmed = source?.trim() ?? "";
  if (!trimmed) return null;

  return (
    <div
      className={cn(
        // Unconditional `prose-invert`, not the dark variant: the app is
        // dark-only via `:root` custom properties in `index.css`, and nothing
        // ever sets the class that `darkMode: ["class"]` requires, so the
        // variant would never activate and typography would render its light
        // palette on the dark card.
        "markdown-preview prose prose-sm max-w-none prose-invert",
        "prose-p:my-1 prose-ul:my-1 prose-ol:my-1 prose-li:my-0",
        "prose-headings:mb-1 prose-headings:mt-2 first:prose-headings:mt-0",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, sanitizeSchema]]}
        components={markdownComponents}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
});

MarkdownPreview.displayName = "MarkdownPreview";
