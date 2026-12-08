// Settings › Appearance › "Persona chats in the sidebar": browser-local preference (default on) controlling whether
// the sidebar draws its "Persona chats" section. When off, the section is hidden and the sidebar header keeps the
// compact home icon for opening the main chat. Syncs across tabs via storage events.
import { useSyncExternalStore } from "react";

const KEY = "persona.sidebar-persona-chats";
let fallback = true;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function sidebarPersonaChatsShown(): boolean {
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(KEY);
    return raw !== "false" && raw !== "0";
  } catch {
    return fallback;
  }
}

export function setSidebarPersonaChatsShown(shown: boolean): void {
  fallback = shown;
  try {
    if (typeof localStorage !== "undefined") {
      if (shown) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, "false");
    }
  } catch {
    // Keep fallback in memory when storage is unavailable.
  }
  notify();
}

if (typeof window !== "undefined") {
  addEventListener("storage", (e) => {
    if (e.key === null || e.key === KEY) notify();
  });
}

export const useSidebarPersonaChatsShown = () =>
  useSyncExternalStore(subscribe, sidebarPersonaChatsShown, sidebarPersonaChatsShown);
