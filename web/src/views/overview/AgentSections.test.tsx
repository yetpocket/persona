// The overview ("Overview") rendered statically (#2320): a waiting card is something to do, and "Mark all as seen" is there whenever
// an agent is unread, though its tab is filed under "Stuck, take a look" or "Working".
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Interaction, Machine, Session } from "../../lib/types";
import type { Todo } from "../../lib/todos";

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const kept = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
});

vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  createPortal: (children: React.ReactNode) => children,
}));

const fake = vi.hoisted(() => ({ loaded: true, sessions: [] as Session[], interactions: [] as Interaction[], machines: [] as Machine[], todos: [] as Todo[], answered: {} as Record<string, unknown>, conn: undefined as "connecting" | "online" | "offline" | undefined, list: "loaded" as "loaded" | "loading" | "failed", partial: false }));

vi.mock("../../lib/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/store")>();
  return { ...real, useStore: <T,>(select: (s: ReturnType<typeof real.getState>) => T) => select({ ...real.getState(), loaded: fake.loaded, machines: fake.machines, interactions: fake.interactions, todos: fake.todos, answered: fake.answered as ReturnType<typeof real.getState>["answered"], ...(fake.conn ? { conn: fake.conn } : {}) }) };
});
vi.mock("../../lib/sessions", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/sessions")>();
  return { ...real, useAgentSessions: () => fake.sessions, useCounts: () => ({ ...real.stateCounts(fake.sessions, fake.interactions), interactions: fake.interactions.length }), useAgentListStatus: () => ({ status: fake.list, whole: fake.list === "loaded" && !fake.partial }) };
});

// the extensions' overview cards are not this test's
// Overview draws its cards through OverviewBody, a row where the hub has cards (#10905): none unless a test gives some
const slots = vi.hoisted(() => ({ cards: [] as { extension: string; id: string; title: string; placement: string }[] }));
vi.mock("../../lib/extension-slots", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../lib/extension-slots")>()), useExtensionSlot: (slot: string) => (slot === "overview_card" ? slots.cards : []) }));
vi.mock("../extensions/ExtensionSlots", () => ({ OverviewCards: () => <section data-overview-cards="" />, OverviewArrangeButton: () => null, OverviewArranging: () => null }));
// a card's answer stays on its way until the test lets it end
const op = vi.hoisted(() => ({ finish: (_: unknown) => {} }));
vi.mock("../../lib/ops", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../lib/ops")>()), apiOp: () => new Promise((done) => { op.finish = done; }) }));

const { AgentSections: Home } = await import("./AgentSections");
const { t } = await import("../../i18n");
const { hideRecentlyViewed } = await import("../../lib/recently-viewed-hide");

const mac: Machine = { id: "mac", name: "Mac", online: true };
let n = 0;
const agent = (slot: number, pane: number, state: Session["state"], o: Partial<Session> = {}): Session => ({
  machine_id: "mac",
  session_id: `s${++n}`,
  title: `agent ${n}`,
  cwd: "/code",
  status: "idle",
  state,
  space_kind: "herdr",
  space_id: "w1",
  space_name: "app",
  slot_id: `w1:t${slot}`,
  slot_index: slot,
  pane_id: `w1:p${pane}`,
  pane_index: pane,
  ...o,
});
// Preserve fake.loaded unless explicitly provided so tests can set the loading state themselves.
const render = (sessions: Session[], interactions: Interaction[] = [], { machines = [mac], loaded }: { machines?: Machine[]; loaded?: boolean } = {}) => {
  Object.assign(fake, { sessions, interactions, machines }, loaded === undefined ? {} : { loaded });
  return renderToStaticMarkup(<Home onNewAgent={() => {}} />);
};
// where a group's heading is in the page (-1: not there)
const heading = (html: string, title: string) => {
  const plain = html.indexOf(`>${title}</h2>`);
  if (plain >= 0) return plain;
  const m = new RegExp(`<h2\\b[^>]*><button\\b[^>]*><span>${title}</span>`).exec(html);
  return m ? m.index : -1;
};
const buttonLabels = (html: string) => (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []).map((button) => button.replace(/<[^>]*>/g, ""));

describe("a card the task's supervisor holds (lib/supervisor-held.ts)", () => {
  const dialog = { question: "Do you want to proceed?", detail: "rmdir build", options: [{ key: "1", label: "Yes" }, { key: "2", label: "No" }] };
  const screen = (sid: string, o: Partial<Interaction> = {}) => ({ id: `screen-${sid}`, machine_id: "mac", session_id: sid, kind: "screen", dialog, ...o }) as Interaction;
  const needsCount = (html: string) => html.match(/>需要你<\/h2><span[^>]*>(\d+)</)?.[1];

  it("is neither listed nor counted in Needs you, and offers no Yes / No; its agent is listed Working", () => {
    const a = agent(1, 0, "needs_you", { title: "清理构建目录" });
    const html = render([a], [screen(a.session_id, { delegating: true })]);
    // the held card is neither listed nor counted, so Needs you stays hidden when nothing else needs the user
    expect(html).not.toContain("rmdir build");
    expect(buttonLabels(html)).not.toContain("Yes");
    expect(buttonLabels(html)).not.toContain("No");
    expect(html).not.toContain("1 个 Agent 需要你");
    expect(heading(html, "需要你")).toBe(-1);
    expect(needsCount(html)).toBeUndefined();
    // waiting on the supervisor, not stuck on the user: no Stuck row, and its agent is the Working row (the state the
    // main chat and the sidebar show it in)
    expect(heading(html, "卡住了，要你去看")).toBe(-1);
    expect(heading(html, "进行中")).toBeGreaterThan(-1);
    expect(html).toContain("清理构建目录");
  });

  it("leaves the agent's other card in Needs you, counted once", () => {
    const a = agent(1, 0, "needs_you");
    const html = render([a], [screen(a.session_id, { delegating: true }), { id: "p", kind: "permission", machine_id: "mac", session_id: a.session_id, tool_name: "Bash", tool_input: { command: "swift test" } } as Interaction]);
    expect(needsCount(html)).toBe("1");
    expect(html).toContain("swift test");
    expect(html).not.toContain("rmdir build");
  });

  it("an unheld terminal dialog is listed, counted and answered on its row as before", () => {
    const a = agent(1, 0, "needs_you");
    const html = render([a], [screen(a.session_id)]);
    expect(needsCount(html)).toBe("1");
    expect(html).toContain("rmdir build");
    expect(buttonLabels(html)).toEqual(expect.arrayContaining(["Yes", "No"]));
  });
});



it("lets a card's kicker yield to its title on a phone, its words whole in its tooltip (#11442)", () => {
  const a = agent(1, 0, "needs_you");
  const html = render([a], [{ id: "p", kind: "permission", machine_id: "mac", session_id: a.session_id, tool_name: "Bash", tool_input: { command: "swift test" } } as Interaction]);
  const words = t("todos.kicker_permission");
  const m = new RegExp(`<span title="${words}" class="([^"]*)"><span class="truncate">${words}</span></span>`).exec(html);
  expect(m, "the kicker pill").toBeTruthy();
  const classes = m![1]!.split(" ");
  // on a phone it grows from an equal start with the title, only up to its words; wider, it stays its words' width
  expect(classes).toEqual(expect.arrayContaining(["shrink-0", "max-sm:min-w-0", "max-sm:flex-1", "max-sm:max-w-max"]));
  expect(classes.filter((c) => /^(?:flex-|grow|basis-|max-w-|min-w-)/.test(c))).toEqual([]);
});

// The × on a "Recently viewed" row takes the row out of that section only (#12603): it must not archive or close the
// agent, which is what the same × does in every other section.
it("the Recently viewed × says it removes the row, not that it closes the agent", () => {
  const seen = new Date(Date.now() - 10 * 60_000).toISOString();
  const html = render([agent(1, 0, "idle", { seen_at: seen })]);
  const remove = t("home.recently_viewed_remove");
  const close = t("home.close_agent");
  const buttons = (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []).filter((b) => b.includes(remove) || b.includes(close));
  expect(buttons.length, "one × on the row").toBe(1);
  expect(buttons[0]).toContain(`title="${remove}"`);
  expect(buttons[0]).not.toContain(close);
});

it("leaves out a row the user took out of Recently viewed", () => {
  const seen = new Date(Date.now() - 10 * 60_000).toISOString();
  const a = agent(1, 0, "idle", { seen_at: seen });
  expect(render([a])).toContain(t("home.recently_viewed"));
  hideRecentlyViewed(a);
  expect(render([a])).not.toContain(t("home.recently_viewed"));
});

// This fork's sections on Overview (the morning glance above them is upstream's): Awaiting your reply apart from
// Unread, the open tasks inside Working, and Needs you / Awaiting your reply hidden when empty.
it("draws Awaiting your reply apart from Unread, for an idle agent that stopped on a question", () => {
  const asking = agent(1, 0, "idle", { view: { phase: "done", reason: { kind: "asks", unseen: false } } as Session["view"] });
  const html = render([asking]);
  expect(heading(html, "待你回复")).toBeGreaterThan(-1);
  expect(heading(html, "完成未看")).toBe(-1);
});

it("hides Needs you and Awaiting your reply when empty, and shows them when they have content", () => {
  const emptyHtml = render([]);
  expect(heading(emptyHtml, "需要你")).toBe(-1);
  expect(heading(emptyHtml, "待你回复")).toBe(-1);

  const a = agent(1, 0, "needs_you");
  const withNeeds = render([a], [{ id: "p", kind: "permission", machine_id: "mac", session_id: a.session_id, tool_name: "Bash", tool_input: { command: "ls" } } as Interaction]);
  expect(heading(withNeeds, "需要你")).toBeGreaterThan(-1);
  expect(heading(withNeeds, "待你回复")).toBe(-1);

  const asking = agent(2, 0, "idle", { view: { phase: "done", reason: { kind: "asks", unseen: false } } as Session["view"] });
  const withReply = render([asking]);
  expect(heading(withReply, "需要你")).toBe(-1);
  expect(heading(withReply, "待你回复")).toBeGreaterThan(-1);
});

it("puts the open tasks' cards above Working's agents, and no section of their own", () => {
  fake.todos = [{ id: "a", title: "Ship the release", stage: "working", owner: "me", updated_at: new Date().toISOString() } as unknown as Todo];
  const html = render([agent(1, 0, "working")]);
  fake.todos = [];
  const working = heading(html, "进行中");
  expect(working).toBeGreaterThan(-1);
  expect(html.indexOf('data-task="a"')).toBeGreaterThan(working);
});

it("places All clear above Working and Recently viewed at the very bottom with mt-auto", () => {
  const seen = new Date(Date.now() - 5 * 60_000).toISOString();
  const quietHtml = render([agent(1, 0, "idle", { seen_at: seen })]);
  const quietPos = quietHtml.indexOf("data-overview-quiet");
  const workingPos = heading(quietHtml, "进行中");
  const recentPos = heading(quietHtml, t("home.recently_viewed"));
  expect(quietPos).toBeGreaterThan(-1);
  expect(workingPos).toBeGreaterThan(quietPos);
  expect(recentPos).toBeGreaterThan(workingPos);
  expect(quietHtml).toMatch(/<section class="mt-auto" data-overview-section="recently_viewed">/);

  // When Unread and Working are both present, Recently viewed still comes last.
  const activeHtml = render([
    agent(1, 0, "working"),
    agent(2, 0, "unread"),
    agent(3, 0, "idle", { seen_at: seen }),
  ]);
  const activeWorking = heading(activeHtml, "进行中");
  const activeUnread = heading(activeHtml, "完成未看");
  const activeRecent = heading(activeHtml, t("home.recently_viewed"));
  expect(activeWorking).toBeGreaterThan(-1);
  expect(activeUnread).toBeGreaterThan(activeWorking);
  expect(activeRecent).toBeGreaterThan(activeUnread);
});

it("honors the stored collapsed state for Recently viewed", () => {
  const seen = new Date(Date.now() - 5 * 60_000).toISOString();
  const a = agent(1, 0, "idle", { title: "Recently checked agent", seen_at: seen });
  localStorage.setItem("fold:overview:recently_viewed", "1");
  try {
    const foldedHtml = render([a]);
    expect(heading(foldedHtml, t("home.recently_viewed"))).toBeGreaterThan(-1);
    expect(foldedHtml).toContain('aria-expanded="false"');
    expect(foldedHtml).not.toContain("Recently checked agent");
  } finally {
    localStorage.removeItem("fold:overview:recently_viewed");
  }
  const openHtml = render([a]);
  expect(openHtml).toContain('aria-expanded="true"');
  expect(openHtml).toContain("Recently checked agent");
});
