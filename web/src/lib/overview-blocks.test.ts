import { describe, expect, it } from "vitest";
import { isOverviewBlockHidden, OVERVIEW_BLOCKS, setOverviewBlockHidden } from "./overview-blocks";
import { arrangeOverview, type OverviewEntry } from "./overview-cards";
import { changeEntry, entriesOf, OVERVIEW_MOST, written } from "./overview-edit";

describe("overview-blocks", () => {
  it("uses valid server navprefs section ids that do not collide with right-column sections", () => {
    const valid = /^[a-z][a-z0-9_]{0,31}$/;
    for (const id of OVERVIEW_BLOCKS) {
      expect(valid.test(id)).toBe(true);
    }
    expect(new Set(OVERVIEW_BLOCKS).size).toBe(OVERVIEW_BLOCKS.length);
  });

  it("shows every block by default and reports hidden only when hidden: true", () => {
    expect(OVERVIEW_BLOCKS.every((id) => !isOverviewBlockHidden([], id))).toBe(true);
    const prefs: OverviewEntry[] = [{ section: "yesterday", hidden: true }, { section: "today" }];
    expect(isOverviewBlockHidden(prefs, "yesterday")).toBe(true);
    expect(isOverviewBlockHidden(prefs, "today")).toBe(false);
    expect(isOverviewBlockHidden(prefs, "follow")).toBe(false);
  });

  it("toggles blocks cleanly and preserves server KeepSections semantics", () => {
    // Empty -> hide -> show returns to []
    const hidden = setOverviewBlockHidden([], "yesterday", true);
    expect(hidden).toEqual([{ section: "yesterday", hidden: true }]);
    expect(setOverviewBlockHidden(hidden, "yesterday", false)).toEqual([]);

    // With another section present -> show removes the entry cleanly
    const withSection: OverviewEntry[] = [{ section: "computers", hidden: true }, { section: "follow", hidden: true }];
    expect(setOverviewBlockHidden(withSection, "follow", false)).toEqual([{ section: "computers", hidden: true }]);

    // With cards only and no other sections -> show keeps an explicit shown section entry so the server's
    // KeepSections merge does not resurrect the previously stored hidden entry.
    const cardsOnly: OverviewEntry[] = [{ extension: "ext-a", id: "card" }];
    expect(setOverviewBlockHidden(cardsOnly, "digest_top_n", false)).toEqual(cardsOnly);
    const cardAndHidden = setOverviewBlockHidden(cardsOnly, "digest_top_n", true);
    expect(cardAndHidden).toEqual([{ extension: "ext-a", id: "card" }, { section: "digest_top_n", hidden: true }]);
    const cardAndShown = setOverviewBlockHidden(cardAndHidden, "digest_top_n", false);
    expect(cardAndShown).toEqual([{ extension: "ext-a", id: "card" }, { section: "digest_top_n" }]);
    expect(isOverviewBlockHidden(cardAndShown, "digest_top_n")).toBe(false);
  });

  it("stays within OVERVIEW_MOST and survives right-column OverviewArrange edits", () => {
    const many: OverviewEntry[] = Array.from({ length: OVERVIEW_MOST }, (_, i) => ({ extension: `ext-${i}`, id: "c" }));
    const capped = setOverviewBlockHidden(many, "headline", true);
    expect(capped).toHaveLength(OVERVIEW_MOST);
    expect(isOverviewBlockHidden(capped, "headline")).toBe(true);

    // Editing a right-column section preserves hidden page-level blocks.
    const prefs: OverviewEntry[] = [{ section: "yesterday", hidden: true }, { section: "digest_clusters", hidden: true }];
    const items = arrangeOverview([], prefs);
    const next = written(items, changeEntry(entriesOf(items), "section:tokens", { hidden: true }), prefs);
    expect(isOverviewBlockHidden(next, "yesterday")).toBe(true);
    expect(isOverviewBlockHidden(next, "digest_clusters")).toBe(true);
    expect(next.find((e) => "section" in e && e.section === "tokens")).toEqual({ section: "tokens", hidden: true });
  });
});
