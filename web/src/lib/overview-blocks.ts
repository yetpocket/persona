// Visibility toggles for Overview's page-level blocks outside the right-column drag list (views/Home.tsx): the top
// summary headline, Yesterday, Follow-ups, Today, Priority Top-N, Theme clusters and Attention savings. Stored in the
// same `overview` navigation preference list as `{ section: "<id>", hidden: true }` so every device syncs them through
// PUT /api/v1/navigation and Reset / Undo in Arrange Overview applies to them automatically. Because their ids are not
// in `SECTIONS`, `arrangeOverview` passes over them and `written` preserves them across card/section edits.
import { getOverviewPrefs, isSection, saveOverview, type OverviewEntry } from "./overview-cards";

const OVERVIEW_MOST = 256;

export const OVERVIEW_BLOCKS = [
  "headline",
  "yesterday",
  "follow",
  "today",
  "digest_top_n",
  "digest_clusters",
  "attention",
] as const;

export type OverviewBlockId = (typeof OVERVIEW_BLOCKS)[number];

/** Whether a page-level Overview block is hidden in `prefs` (all blocks show by default). */
export function isOverviewBlockHidden(prefs: readonly OverviewEntry[], id: OverviewBlockId): boolean {
  return prefs.some((e) => isSection(e) && e.section === id && e.hidden === true);
}

/** Returns `prefs` with page-level block `id` hidden or shown. When showing a block again in a list that holds cards
 *  and no other section, keeps `{ section: id }` (not hidden) so the server's `KeepSections` merge for card-only
 *  legacy clients does not resurrect the previously stored hidden entry. */
export function setOverviewBlockHidden(prefs: readonly OverviewEntry[], id: OverviewBlockId, hidden: boolean): OverviewEntry[] {
  const hasEntry = prefs.some((e) => isSection(e) && e.section === id);
  if (!hidden && !hasEntry) return [...prefs];
  const rest = prefs.filter((e) => !(isSection(e) && e.section === id));
  if (hidden) {
    return [...rest.slice(0, OVERVIEW_MOST - 1), { section: id, hidden: true }];
  }
  if (rest.length === 0 || rest.some(isSection)) return rest;
  return [...rest.slice(0, OVERVIEW_MOST - 1), { section: id }];
}

/** Updates and persists (local + hub) the hidden state of a page-level Overview block. */
export function saveOverviewBlockHidden(id: OverviewBlockId, hidden: boolean): void {
  saveOverview(setOverviewBlockHidden(getOverviewPrefs(), id, hidden));
}
