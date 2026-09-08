import { useMemo, useState } from "react";
import { UserRound, MoonStar } from "lucide-react";
import { DataCatalogDrawer } from "@/components/DataCatalogDrawer";
import { detectPageContext, PAGE_CONTEXT_OPTIONS } from "@/lib/page-context";

const Index = () => {
  const [isOpen, setIsOpen] = useState(true);
  const [browserUrl, setBrowserUrl] = useState(PAGE_CONTEXT_OPTIONS[0].value);
  const pageContext = useMemo(() => detectPageContext(browserUrl), [browserUrl]);

  return (
    <main className="min-h-screen bg-background px-6 py-10 text-foreground">
      <div className="mx-auto grid min-h-[calc(100vh-5rem)] max-w-[min(100%,120rem)] gap-10 lg:grid-cols-1 xl:grid-cols-[minmax(0,1fr)_600px] xl:items-start">
        <section className="space-y-6">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
              <UserRound size={12} />
              Chrome extension popup preview
            </div>
            <h1 className="max-w-[12ch] text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
              Data Catalog adapts to the page you open.
            </h1>
            <p className="max-w-xl text-sm leading-6 text-muted-foreground sm:text-base">
              On boot, the extension detects the current browser URL, picks the right bookmark layout, and preloads tags from that page type&apos;s data source.
            </p>
          </div>

          <div className="rounded-[28px] border border-border bg-card/80 p-5 shadow-sm backdrop-blur">
            <div className="mb-4 flex items-center gap-2 text-sm font-medium text-foreground">
              <MoonStar size={16} />
              Friendly dark-mode preview surface
            </div>
            <label htmlFor="browser-url" className="mb-2 block text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Simulated current browser URL
            </label>
            <select
              id="browser-url"
              value={browserUrl}
              onChange={(event) => setBrowserUrl(event.target.value)}
              className="w-full rounded-2xl border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/20"
            >
              {PAGE_CONTEXT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="mt-3 text-sm text-muted-foreground">
              Detected <span className="font-medium text-foreground">{pageContext.type.replace(/-/g, " ")}</span> from <span className="font-medium text-foreground">{pageContext.hostname}</span>.
            </p>
          </div>
        </section>

        <div className="mx-auto w-full max-w-[600px] rounded-[32px] border border-border bg-panel p-3 shadow-[var(--shadow-stage)]">
          <div className="relative h-[670px] overflow-hidden rounded-[24px] border border-border bg-card">
            <DataCatalogDrawer
              isOpen={isOpen}
              onClose={() => setIsOpen(false)}
              variant="popup"
              pageContext={pageContext}
            />

            {!isOpen && (
              <div className="flex h-full flex-col items-center justify-center gap-4 bg-card p-6 text-center">
                <p className="max-w-[22ch] text-sm text-muted-foreground">
                  Popup closed. Reopen it to continue tagging this bookmark.
                </p>
                <button
                  onClick={() => setIsOpen(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors duration-100 hover:opacity-90"
                >
                  <UserRound size={14} />
                  Reopen popup
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};

export default Index;
