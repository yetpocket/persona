// Resources (/resources): token usage (today's pace, history and breakdowns) and subscription quotas in one place.
// Computers live on their own Machines page (/machines).
import { lazy, Suspense, useEffect, useRef } from "react";
import { t } from "../i18n";
import { useScopedMachines } from "../lib/current-assistant";
import { useMachineMetrics } from "../lib/machine-metrics";
import { useRoute } from "../lib/router";
import { useScrollMemory } from "../lib/scroll-memory";
import { IconButton, Loading } from "../ui/atoms";
import { scrollBehavior } from "../ui/stream/motion";
import { ResourcesSummary, type ResourcesSection } from "./machines/ResourcesSummary";

// the page's sections under the cards: in chunks of their own, read when the page opens
const TokenSection = lazy(() => import("./machines/TokenSection"));
const UsagePanel = lazy(() => import("./UsagePopover").then((m) => ({ default: m.UsagePanel })));
const NOOP = () => {};

/** Brings a section of the page into view (a card's title, or a link from elsewhere with `resourcesSection`). */
function showSection(s: ResourcesSection) {
  document.getElementById(`resources-${s}`)?.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
}

export function Resources({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const machines = useScopedMachines();
  const { metrics } = useMachineMetrics();
  const route = useRoute();
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollMemory(scrollRef, "resources");

  // a link that opens a section (the token calendar's line, the quota popover's "View in Resources"): once laid out
  useEffect(() => {
    const asked = route.name === "resources" ? (history.state?.resourcesSection as ResourcesSection | undefined) : undefined;
    if (!asked) return;
    const id = requestAnimationFrame(() => showSection(asked));
    history.replaceState({ ...history.state, resourcesSection: undefined }, "");
    return () => cancelAnimationFrame(id);
  }, [route.name]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3 sm:px-4">
        <IconButton icon="sidebar" label={t("app.sidebar")} onClick={onToggleSidebar} className="lg:hidden" />
        <h1 className="text-[14px] font-semibold text-ink">{t("app.title_resources")}</h1>
      </header>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1560px] px-5 pt-4 pb-10 sm:px-8">
          <ResourcesSummary machines={machines} metrics={metrics ?? undefined} onSection={showSection} />
          <div className="rs-section" id="resources-tokens">
            <h2>{t("tokencalendar.title")}</h2>
          </div>
          <Suspense fallback={<Loading />}><TokenSection /></Suspense>
          <div className="rs-section" id="resources-quotas">
            <h2>{t("machines.res_quotas")}</h2>
          </div>
          <div className="rounded-card bg-surface p-3 shadow-card">
            <Suspense fallback={<Loading />}><UsagePanel inPage onClose={NOOP} /></Suspense>
          </div>
        </div>
      </div>
    </div>
  );
}
