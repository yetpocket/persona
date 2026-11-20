// The × on Overview's "Recently viewed" row (#12603): it takes that one row out of this section only, for this
// browser. Nothing else happens to the agent — it is not archived, not closed, not deleted, and stays wherever else
// it is listed (the sidebar, Sessions, the Archived list if it was archived there). The row is not "unseen" either:
// seen_at stays as the hub has it, so a later look at the agent puts it back.
//
// Kept by this browser, not the account: "I am done looking at this one" is about this screen, and another device
// that never saw the row has nothing to hide. A note names the agent and the seen_at it was made for: a new look
// (a newer seen_at) is a new row and shows again, without the note having to be cleaned up.
//
// The same shape as the fork's other per-browser switches (lib/agent-open.ts).

const KEY = "home.recentlyViewed.hidden";

/** How many notes are kept: the section holds at most an hour of looks, so old ones can go without being missed. */
const MAX_NOTES = 200;

/** "machine/session id" → the seen_at (ms) the row was hidden for; 0 for one hidden before any look is recorded. */
export type Notes = Record<string, number>;

/** Every note this browser keeps, as it stands now: read once per render (Home), not once per row. */
export function recentlyViewedNotes(): Notes {
  return read();
}

function read(): Notes {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Notes = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {}; // storage unavailable or a note another version wrote: no notes is the safe reading
  }
}

function write(notes: Notes): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(notes));
  } catch {
    // storage unavailable: the row shows again on the next load, which is what it did before this existed
  }
}

/** The note a row of s is looked up by: its agent, and the look the row stands for. */
export function recentlyViewedKey(machine: string, session: string): string {
  return `${machine}/${session}`;
}

/** Whether the user took this row out of "Recently viewed": a note for this agent, made for this same look. A newer
 *  look (seen_at past the note's) is a new row and is not hidden. */
export function recentlyViewedHidden(s: { machine_id: string; session_id: string; seen_at?: string }, notes: Notes = read()): boolean {
  const at = notes[recentlyViewedKey(s.machine_id, s.session_id)];
  if (at === undefined) return false;
  const seen = s.seen_at ? Date.parse(s.seen_at) : NaN;
  return !Number.isFinite(seen) || seen <= at;
}

/** Takes this row out of "Recently viewed" (the section's ×). Only the section: the agent itself is left as it is. */
export function hideRecentlyViewed(s: { machine_id: string; session_id: string; seen_at?: string }): void {
  const notes = read();
  const seen = s.seen_at ? Date.parse(s.seen_at) : NaN;
  notes[recentlyViewedKey(s.machine_id, s.session_id)] = Number.isFinite(seen) ? seen : 0;
  const keys = Object.keys(notes);
  if (keys.length > MAX_NOTES) {
    // the oldest notes first; a note's time is the look it hid, so the newest looks are the ones kept
    for (const k of keys.sort((a, b) => notes[a]! - notes[b]!).slice(0, keys.length - MAX_NOTES)) delete notes[k];
  }
  write(notes);
}
