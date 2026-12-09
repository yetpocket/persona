// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverviewEntry } from "../lib/overview-cards";
import type { Machine } from "../lib/types";

const mocks = vi.hoisted(() => ({
  digest: vi.fn(),
  attentionMounted: 0,
  loaded: true,
  machines: [] as Machine[],
}));

vi.mock("../lib/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/store")>();
  return {
    ...real,
    useStore: <T,>(select: (s: ReturnType<typeof real.getState>) => T) =>
      select({ ...real.getState(), loaded: mocks.loaded, machines: mocks.machines, interactions: [], todos: [] }),
  };
});

vi.mock("../lib/sessions", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/sessions")>();
  return { ...real, useAgentSessions: () => [] };
});

vi.mock("../lib/extension-slots", () => ({
  useExtensionSlot: () => [],
  useExtensionPlace: () => undefined,
}));

vi.mock("../lib/start-page", () => ({ useStartPageSynced: () => true }));

vi.mock("../lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/api")>();
  return { ...real, api: vi.fn(() => Promise.resolve({ tasks: [] })) };
});

vi.mock("./overview/MorningSystem", () => ({
  Computers: () => <div data-test-system="computers" />,
  Tokens: () => <div data-test-system="tokens" />,
  Knowledge: () => <div data-test-system="knowledge" />,
  PersonaRunning: () => <div data-test-system="persona" />,
}));

vi.mock("./overview/AgentSections", () => ({
  AgentSections: () => <div data-test-agent-sections="" />,
}));

vi.mock("./overview/attention/AttentionCard.lazy", () => ({
  AttentionCard: () => {
    mocks.attentionMounted++;
    return <section data-test-attention="" />;
  },
}));

vi.mock("./overview/digest/digest-client", () => ({
  fetchOverviewDigest: (...args: unknown[]) => mocks.digest(...args),
}));

vi.mock("./overview/digest/DigestCharts", () => ({
  DigestClusterCharts: () => null,
}));

import { t } from "../i18n";
import { loadPages } from "../lib/lazy-page";
import { noteOverviewKept, onOverviewSaved, saveOverview } from "../lib/overview-cards";
import { OVERVIEW_BLOCKS } from "../lib/overview-blocks";
import { Toasts } from "../ui/atoms";
import { Home } from "./Home";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let saved: OverviewEntry[][];

const flush = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

beforeAll(() => loadPages());

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("persona.token", "test-token");
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
  saved = [];
  onOverviewSaved((p) => saved.push(p));
  noteOverviewKept(true);
  mocks.attentionMounted = 0;
  mocks.loaded = true;
  mocks.machines = [];
  mocks.digest.mockReset();
  mocks.digest.mockResolvedValue({
    axis: "category",
    top_n: [{ id: "t1", kind: "todo", title: "Top priority item", score: 10, reasons: [] }],
    clusters: [{ key: "cat_a", label: "Cluster A", total: 2, open: 1 }],
    totals: { waiting_on_owner: 1, top_n: 1, clusters: 1 },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const clickLabel = (label: string) => {
  const el = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  expect(el, `missing control with aria-label="${label}"`).not.toBeNull();
  act(() => el!.click());
};

const clickButtonText = (text: string) => {
  const btn = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
  expect(btn, `missing button "${text}"`).toBeDefined();
  act(() => btn!.click());
};

describe("Home Arrange Overview page section switches", () => {
  it("lists all page-level Overview sections in Arrange Overview and hides them cleanly when toggled off", async () => {
    act(() => root.render(<><Home onToggleSidebar={() => {}} /><Toasts /></>));
    await flush();

    // All blocks visible by default
    expect(host.querySelector("h1")).not.toBeNull();
    expect(host.textContent).toContain(t("overview-morning.yesterday"));
    expect(host.textContent).toContain(t("overview-morning.follow"));
    expect(host.textContent).toContain(t("overview-morning.today"));
    expect(host.textContent).toContain("Top priority item");
    expect(host.textContent).toContain("Cluster A");
    expect(host.querySelector("[data-test-attention]")).not.toBeNull();

    // Open Arrange Overview
    clickLabel(t("home.arrange"));
    await flush();

    // Every page-level block has a switch bar inside Arrange Overview
    for (const id of OVERVIEW_BLOCKS) {
      const bar = host.querySelector<HTMLElement>(`[data-overview-block="${id}"]`);
      expect(bar, `missing switch bar for ${id}`).not.toBeNull();
      expect(bar!.querySelector('[role="switch"]')).not.toBeNull();
    }

    // Hide all page-level blocks + all right-column system sections
    const titlesToHide = [
      t("extensions-overviewarrange.block_headline"),
      t("overview-morning.yesterday"),
      t("overview-morning.follow"),
      t("overview-morning.today"),
      t("overview-digest.title"),
      t("overview-digest.clusters_title"),
      t("overview-attention.title"),
      t("overview-morning.computers"),
      t("overview-morning.tokens"),
      t("overview-morning.knowledge"),
      t("overview-morning.persona"),
    ];
    for (const name of titlesToHide) {
      clickLabel(t("extensions-overviewarrange.show", { name }));
    }
    await flush();

    // Finish arranging
    clickButtonText(t("extensions-overviewarrange.done"));
    await flush();

    // Headline, morning story, digest, and attention card are gone; agent sections stay without leading top margin
    expect(host.querySelector("h1")).toBeNull();
    expect(host.textContent).not.toContain(t("overview-morning.yesterday_empty"));
    expect(host.textContent).not.toContain(t("overview-morning.follow_empty"));
    expect(host.textContent).not.toContain(t("overview-morning.today_empty"));
    expect(host.querySelector("[data-overview-digest]")).toBeNull();
    expect(host.querySelector("[data-test-attention]")).toBeNull();
    const agentWrap = host.querySelector<HTMLElement>("[data-overview-agent-sections]");
    expect(agentWrap).not.toBeNull();
    expect(agentWrap!.className).not.toContain("mt-10");
    expect(agentWrap!.className).toContain("flex-1");
    expect(agentWrap!.parentElement!.className).toContain("min-h-full");

    // Re-open Arrange Overview and hit Reset -> all blocks return
    clickLabel(t("home.arrange"));
    await flush();
    clickButtonText(t("extensions-overviewarrange.reset"));
    await flush();
    expect(saved.at(-1)).toEqual([]);
    expect(host.querySelector("h1")).not.toBeNull();
    expect(host.querySelector("[data-overview-digest]")).not.toBeNull();
    const attention = host.querySelector("[data-test-attention]");
    expect(attention).not.toBeNull();
    expect(attention!.compareDocumentPosition(agentWrap!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("does not mount digest or attention card on initial render when pre-hidden in preferences", async () => {
    saveOverview([
      { section: "digest_top_n", hidden: true },
      { section: "digest_clusters", hidden: true },
      { section: "attention", hidden: true },
    ]);
    act(() => root.render(<Home onToggleSidebar={() => {}} />));
    await flush();
    expect(mocks.digest).not.toHaveBeenCalled();
    expect(mocks.attentionMounted).toBe(0);
    expect(host.querySelector("[data-overview-digest]")).toBeNull();
    expect(host.querySelector("[data-test-attention]")).toBeNull();
  });
});

describe("Home header New agent button", () => {
  const headerNewAgent = () =>
    [...host.querySelectorAll<HTMLButtonElement>("header button")].find((b) => b.textContent?.trim() === t("home.new_agent"));

  it("renders New agent in the top-right header when computers exist and invokes onNewAgent", async () => {
    mocks.machines = [{ id: "m1", name: "Studio", online: true }];
    const onNewAgent = vi.fn();
    act(() => root.render(<Home onToggleSidebar={() => {}} onNewAgent={onNewAgent} />));
    await flush();

    const btn = headerNewAgent();
    expect(btn).toBeDefined();
    act(() => btn!.click());
    expect(onNewAgent).toHaveBeenCalledTimes(1);
  });

  it("shows New agent while still loading and hides it when loaded with no computers", async () => {
    mocks.loaded = false;
    mocks.machines = [];
    const onNewAgent = vi.fn();
    act(() => root.render(<Home onToggleSidebar={() => {}} onNewAgent={onNewAgent} />));
    await flush();
    expect(headerNewAgent()).toBeDefined();

    mocks.loaded = true;
    act(() => root.render(<Home onToggleSidebar={() => {}} onNewAgent={onNewAgent} />));
    await flush();
    expect(headerNewAgent()).toBeUndefined();
  });

  it("omits the header New agent button when onNewAgent is not passed", async () => {
    mocks.machines = [{ id: "m1", name: "Studio", online: true }];
    act(() => root.render(<Home onToggleSidebar={() => {}} />));
    await flush();
    expect(headerNewAgent()).toBeUndefined();
  });
});
