import { beforeEach, describe, expect, it, vi } from "vitest";
import { hideRecentlyViewed, recentlyViewedHidden, recentlyViewedNotes } from "./recently-viewed-hide";

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const row = (o: Partial<{ machine_id: string; session_id: string; seen_at: string }> = {}) => ({
  machine_id: "mac",
  session_id: "s1",
  seen_at: "2026-11-23T12:16:14Z",
  ...o,
});

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});

describe("recentlyViewedHidden / hideRecentlyViewed", () => {
  it("hides the row it was called for, and only that row", () => {
    const s = row();
    expect(recentlyViewedHidden(s, recentlyViewedNotes())).toBe(false);
    hideRecentlyViewed(s);
    expect(recentlyViewedHidden(s, recentlyViewedNotes())).toBe(true);
    expect(recentlyViewedHidden(row({ session_id: "s2" }), recentlyViewedNotes())).toBe(false);
    expect(recentlyViewedHidden(row({ machine_id: "box" }), recentlyViewedNotes())).toBe(false);
  });

  // The note is about the look, not the agent: looking at it again is a new row.
  it("shows the agent again after a newer look", () => {
    hideRecentlyViewed(row());
    expect(recentlyViewedHidden(row({ seen_at: "2026-11-23T12:30:00Z" }), recentlyViewedNotes())).toBe(false);
    expect(recentlyViewedHidden(row(), recentlyViewedNotes())).toBe(true);
  });

  it("hides a row with no seen_at at all", () => {
    const s = { machine_id: "mac", session_id: "s1" };
    hideRecentlyViewed(s);
    expect(recentlyViewedHidden(s, recentlyViewedNotes())).toBe(true);
  });

  it("keeps at most 200 notes, dropping the oldest looks first", () => {
    for (let i = 0; i < 210; i++) {
      const minute = String(i % 60).padStart(2, "0");
      hideRecentlyViewed(row({ session_id: `s${i}`, seen_at: `2026-11-23T12:${minute}:00Z` }));
    }
    expect(Object.keys(recentlyViewedNotes()).length).toBe(200);
  });

  it("reads nothing from a corrupt note rather than throwing", () => {
    localStorage.setItem("home.recentlyViewed.hidden", "not json");
    expect(recentlyViewedNotes()).toEqual({});
    localStorage.setItem("home.recentlyViewed.hidden", "[1,2]");
    expect(recentlyViewedNotes()).toEqual({});
  });
});
