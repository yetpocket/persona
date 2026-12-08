// @vitest-environment jsdom
// Settings › Appearance › "Persona chats in the sidebar" (lib/sidebar-persona-chats.ts): shown by default;
// turning it off hides the entire Persona chats section from the sidebar while keeping the compact home icon in the
// top header so the main chat stays one click away.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
});
import { t } from "../i18n";
import { setSidebarCollapsed } from "../lib/layout";
import { setSidebarPersonaChatsShown } from "../lib/sidebar-persona-chats";
import { refresh, reset } from "../lib/store";
import type { AssistantInfo, Session } from "../lib/types";
import { Sidebar } from "./Sidebar";
import { SidebarPersonaChatsRow } from "./settings/LookSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
};

const conv = (id: string, title: string): Session => ({
  machine_id: "hub",
  session_id: id,
  title,
  cwd: "/",
  status: "idle",
  state: "idle",
  assistant: true,
});
const assistant: AssistantInfo = {
  machine_id: "hub",
  main: "main",
  conversations: [conv("main", "Persona"), conv("c1", "整理周报")],
};

beforeEach(async () => {
  localStorage.clear();
  setSidebarCollapsed(false);
  setSidebarPersonaChatsShown(true);
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    const body = new URL(url, "http://x").pathname === "/api/v1/assistant" ? assistant : {};
    return Promise.resolve(new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }));
  }));
  history.replaceState(null, "", "/");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(() => refresh());
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  reset();
  localStorage.clear();
  setSidebarPersonaChatsShown(true);
  vi.unstubAllGlobals();
});

const personaSectionButton = () =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t("sidebar.persona_chats"));
const mainRow = () => host.querySelector<HTMLAnchorElement>("[data-main-chat-row]");
const headerHomeLink = () =>
  [...host.querySelectorAll<HTMLAnchorElement>('a[aria-description="Persona 主对话"]')].find((a) => !a.hasAttribute("data-main-chat-row"));

describe("hiding Persona chats in the sidebar", () => {
  it("shows Persona chats by default and hides the whole section when toggled off in Settings, keeping the header home icon", async () => {
    act(() => root.render(
      <>
        <Sidebar route={{ name: "home" }} onSearch={() => {}} onNewAgent={() => {}} />
        <SidebarPersonaChatsRow />
      </>,
    ));
    await flush();

    // Default: Persona chats section and its pinned Main chat row are visible; no duplicate header home icon on desktop.
    expect(personaSectionButton()).toBeDefined();
    expect(mainRow()).not.toBeNull();
    expect(headerHomeLink()).toBeUndefined();
    expect(host.textContent).toContain("整理周报");

    // Toggle off via the Settings switch.
    const sw = host.querySelector<HTMLButtonElement>('[data-settings-row="sidebar-persona-chats"] [role="switch"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await act(async () => sw.click());
    await flush();

    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(personaSectionButton()).toBeUndefined();
    expect(mainRow()).toBeNull();
    expect(host.textContent).not.toContain("整理周报");
    // Compact home icon stays in the top header so Main chat remains one click away.
    expect(headerHomeLink()).toBeDefined();
    expect(headerHomeLink()!.getAttribute("href")).toBe("/persona");

    // Toggle back on: Persona chats section returns cleanly.
    await act(async () => sw.click());
    await flush();

    expect(personaSectionButton()).toBeDefined();
    expect(mainRow()).not.toBeNull();
    expect(headerHomeLink()).toBeUndefined();
    expect(host.textContent).toContain("整理周报");
  });

  it("follows cross-tab storage changes immediately", async () => {
    act(() => root.render(<Sidebar route={{ name: "home" }} onSearch={() => {}} onNewAgent={() => {}} />));
    await flush();
    expect(personaSectionButton()).toBeDefined();

    localStorage.setItem("persona.sidebar-persona-chats", "false");
    await act(async () => {
      dispatchEvent(new StorageEvent("storage", { key: "persona.sidebar-persona-chats" }));
    });
    await flush();

    expect(personaSectionButton()).toBeUndefined();
    expect(headerHomeLink()).toBeDefined();

    localStorage.removeItem("persona.sidebar-persona-chats");
    await act(async () => {
      dispatchEvent(new StorageEvent("storage", { key: "persona.sidebar-persona-chats" }));
    });
    await flush();

    expect(personaSectionButton()).toBeDefined();
    expect(headerHomeLink()).toBeUndefined();
  });
});
