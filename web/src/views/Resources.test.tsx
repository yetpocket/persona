// @vitest-environment jsdom
// Resources page (/resources): today's tokens summary, subscription quotas summary, TokenSection and UsagePanel,
// with resourcesSection scroll-into-view and without computer cards (computers live on /machines).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../i18n";
import type { Machine } from "../lib/types";

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  HTMLElement.prototype.scrollTo ??= () => {};
});

const fake = vi.hoisted(() => ({ machines: [] as Machine[], loaded: true }));
vi.mock("../lib/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/store")>();
  return { ...real, useStore: <T,>(select: (s: ReturnType<typeof real.getState>) => T) => select({ ...real.getState(), loaded: fake.loaded, machines: fake.machines }) };
});

const { Resources } = await import("./Resources");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

beforeEach(() => {
  fake.machines = [{ id: "m1", name: "Computer A", online: true }];
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { headers: { "Content-Type": "application/json" } }))));
  history.replaceState(null, "", "/resources");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Resources page", () => {
  it("renders title, summary cards, token usage and subscription quotas without computer cards", async () => {
    act(() => root.render(<Resources onToggleSidebar={() => {}} />));
    await act(async () => { await vi.dynamicImportSettled(); });
    await flush();

    expect(host.querySelector("h1")?.textContent).toBe(t("app.title_resources"));
    expect(host.querySelector("[data-resources-summary]")).not.toBeNull();
    expect(host.querySelector(".rs-today")).not.toBeNull();
    expect(host.querySelector(".rs-computers")).toBeNull();
    expect(host.querySelector("#resources-tokens h2")?.textContent).toBe(t("tokencalendar.title"));
    expect(host.querySelector("#resources-quotas h2")?.textContent).toBe(t("machines.res_quotas"));
    expect(host.querySelector("#resources-computers")).toBeNull();
    expect(host.querySelector("[data-machine-card]")).toBeNull();
  });

  it("scrolls to the requested resourcesSection from history.state and clears it", async () => {
    const scrolled: string[] = [];
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    const origRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    }) as typeof requestAnimationFrame;
    try {
      history.replaceState({ resourcesSection: "quotas" }, "", "/resources");
      act(() => root.render(<Resources onToggleSidebar={() => {}} />));
      await flush();

      expect(scrolled).toEqual(["resources-quotas"]);
      expect(history.state?.resourcesSection).toBeUndefined();
    } finally {
      Element.prototype.scrollIntoView = orig;
      globalThis.requestAnimationFrame = origRaf;
    }
  });
});
