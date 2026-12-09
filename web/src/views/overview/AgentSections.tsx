// Overview's agent sections (this fork's): under the morning glance (views/Home.tsx, upstream's own Overview), what
// needs the owner now — Needs you, Stuck, Awaiting your reply, All clear, Working, Unread, Recently viewed (anchored
// at the very bottom) — drawn with the task rows the main chat and the sidebar use, so the fork's Overview still
// answers "what is waiting on me?" in one glance. The morning glance keeps its own arranged sections above
// (lib/overview-cards.ts, SECTIONS); these follow it, always in this fixed order, not part of that arrangement.
import { useEffect, useMemo, useRef, useState } from "react";
import { homeKey } from "../../lib/folded-rows";
import { activityOf, ago, backgroundWaiting, interactionCanAnswer, sessionCan, sessionPreview, shortDuration, sourceSubtitle, sessionTitle, tabLabel } from "../../lib/format";
import { usePendingLine } from "../../lib/card-answer";
import { cardState, requestRoute } from "../../lib/card-focus";
import { interactionAsk } from "../../lib/inbox";
import { interactionKicker } from "../../lib/row-line";
import { answerLines, type Resolution } from "../../lib/answered";
import { quickAnswers, withHeld, type HeldRow, type QuickChoice } from "../../lib/quick-answers";
import { cardTapKey } from "../../lib/card-tap-key";
import { currentViewId, TapGuardSurface, useTapGuard, useTapGuardView } from "../../lib/tap-guard";
import { optionDisplay, permissionDetail } from "../../lib/tool-detail";
import { cardToolName } from "../../lib/turns";
import { plainMarkdown } from "../../lib/plain-markdown";
import { homeOverview, paneRoute, recentlyViewed, type TabGroup } from "../../lib/herdr-tree";
import { hideRecentlyViewed, recentlyViewedHidden, recentlyViewedNotes } from "../../lib/recently-viewed-hide";
import { useFolded } from "../../lib/use-folded";
import { heldAsWorking, userCards } from "../../lib/supervisor-held";
import { agentLabel } from "../../lib/mentions";
import { hubLabel, machineWithHub } from "../../lib/mesh";
import { isPending, machineErrorText } from "../../lib/add-computer";
import { machineDeployment } from "../../lib/machine-deploy";
import { classifyConnection } from "../../lib/connection-failure";
import { href, navigate, onLinkClick, type Route } from "../../lib/router";
import { useScopedAgentListStatus, useScopedAgentSessions, useScopedInteractions, useScopedMachines, useScopedTodos } from "../../lib/current-assistant";
import { getSession, getState, useStore, withTaskRows } from "../../lib/store";
import { checkOutbox, discardOutbox, entryReason, heldOnComputer, outboxEntry, queueToSession, retryOutbox, retryOutboxEntry } from "../../lib/outbox";
import { homeTasks, type HomeTask } from "../../lib/home-tasks";
import { overviewActions, type ActionableComputer, type ActionableOutbox } from "../../lib/overview-actions";
import { useRoster } from "../../lib/managers";
import { sessionLauncher } from "../../lib/model-switch";
import { effortTitle } from "../../lib/session-actions";
import { modelList, pillView, useModelLists } from "../../lib/session-models";
import { heldDelivery, makeSessionLookup, orphanedLine, TODO_TONE_CLASS } from "../../lib/todos";
import { todoLook } from "../../lib/todo-wait-reason";
import { BUSY_MOTION, spinStyle } from "../../lib/busy-motion";
import type { AgentState, Interaction, Machine, Session } from "../../lib/types";
import { Button, Collapse, cx, EASE, toast, useNow } from "../../ui/atoms";
import { RecommendedTag } from "../../ui/RecommendedTag";
import { Tag } from "../assistant/parts";
import { StatusMark } from "../../ui/StatusMark";
import { Icon } from "../../ui/icons";
import { MarkSeenDialog } from "../AgentMenus";
import { openCloseAgent } from "../../lib/close-agent";
import { closeOffer } from "../../lib/agent-archives";
import { DeleteSessionDialog, preloadSessionDialogs } from "../chat/SessionDialogs";
import { answeredLookup, answeredSessions } from "../assistant/answered-lookup";
import { resolve } from "../chat/Interactions";
import { deleteFailed } from "../chat/OutboxBubbles";
import { TodoStageBar } from "../TodoStageBar";
import { t } from "../../i18n";
import { markAllSeenLabel, STATE_LABEL, stateName } from "../../lib/state-labels";


// Marks every unread agent seen, after the dialog says how many (MarkSeenDialog).
function MarkAllSeen({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title={t("home.mark_all_seen_title", { count })} className="flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-control px-1.5 text-[12px] text-ink-3 transition-colors hover:bg-hover hover:text-ink-2">
      <Icon name="check" size={12} stroke={2.4} />
      {markAllSeenLabel()}
    </button>
  );
}

// `grid`: its rows go two, then three to a line as the page gets wider; "cards" (rows with buttons, read before
// answering) only once each still has room for its question and buttons.
const GRID = {
  rows: "grid grid-cols-1 items-start gap-1.5 @min-[60rem]:grid-cols-2 @min-[100rem]:grid-cols-3",
  // task cards differ in height (a stage bar or not): a row stretches them to one height, the agent line at the bottom
  tasks: "grid grid-cols-1 items-stretch gap-1.5 @min-[60rem]:grid-cols-2 @min-[100rem]:grid-cols-3",
  cards: "grid grid-cols-1 items-start gap-1.5 @min-[84rem]:grid-cols-2 @min-[120rem]:grid-cols-3",
};

function Group({ title, count, children, right, hint, empty, grid, className, dataSection, folded = false, onToggle }: { title: string; count: number; children: React.ReactNode; right?: React.ReactNode; hint?: string; /** said in the rows' place when there are none (the sections that always show) */ empty?: string; grid?: true | "cards" | "tasks"; className?: string; dataSection?: string; folded?: boolean; onToggle?: () => void }) {
  const body = empty !== undefined && count === 0 ? (
    // the dashed line Todos' empty groups use: a place, not a row that can be opened
    <p className="rounded-control border border-dashed border-line px-3 py-3 text-center text-[12.5px] text-ink-3">{empty}</p>
  ) : (
    <div className={grid ? GRID[grid === true ? "rows" : grid] : "flex flex-col gap-1.5"}>{children}</div>
  );
  if (onToggle) {
    return (
      <section className={className} data-overview-section={dataSection}>
        <div className="flex items-center gap-2">
          <h2 className="text-[13px] font-medium text-ink">
            <button
              type="button"
              aria-expanded={!folded}
              onClick={onToggle}
              className="touch-hit group -ml-1.5 inline-flex items-center gap-1.5 rounded-control px-1.5 py-0.5 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span>{title}</span>
              <span className="text-[12px] font-normal text-ink-3 tabular-nums">{count}</span>
              <Icon
                name="chevron"
                size={11}
                stroke={2.4}
                className="shrink-0 text-ink-3 transition-transform duration-150 group-hover:text-ink-2"
                style={{ transform: folded ? "rotate(-90deg)" : "none" }}
              />
            </button>
          </h2>
          <span className="flex-1" />
          {right}
        </div>
        <Collapse open={!folded} lazy unclipped>
          <div className="pt-2.5">
            {hint && count > 0 && <p className="mb-2.5 text-[12.5px] leading-[1.5] text-ink-2">{hint}</p>}
            {body}
          </div>
        </Collapse>
      </section>
    );
  }
  return (
    <section className={className} data-overview-section={dataSection}>
      <div className={cx("flex items-baseline gap-2", hint && count > 0 ? "mb-1" : "mb-2.5")}>
        <h2 className="text-[13px] font-medium text-ink">{title}</h2>
        <span className="text-[12px] text-ink-3 tabular-nums">{count}</span>
        <span className="flex-1" />
        {right}
      </div>
      {/* what the section is and why its rows are here, for a name that does not say it alone */}
      {hint && count > 0 && <p className="mb-2.5 text-[12.5px] leading-[1.5] text-ink-2">{hint}</p>}
      {body}
    </section>
  );
}

/** Who works on a task (#10904): its lead agent's computer, then the model and effort as that agent's model pill names
 *  them (its list's name once the pill has read the list, else the short form of the id; no effort, none said), and how
 *  many other agents it has. With no row of its agents read, how many there are (the Tasks page's words). */
function taskAgentLine({ agents, lead }: Pick<HomeTask, "agents" | "lead">, machine: (mid: string) => string): { who: string; more: number } {
  if (!lead) return { who: agents > 0 ? t("todos.agent_count", { count: agents }) : "", more: 0 };
  const view = pillView(lead, modelList(lead.machine_id, sessionLauncher(lead)));
  return { who: [machine(lead.machine_id), view.model, view.effort && effortTitle(view.effort)].filter(Boolean).join(" · "), more: agents - 1 };
}

// One task on the overview: its title (opens the task), its status, the stage bar with its PR, and what holds its
// delivery, then who works on it (taskAgentLine). The PR link is beside the title link, not inside it. On a touch
// screen the title link's overlay spans the card, so a tap anywhere on it opens the task; the PR link sits above it.
function TaskCard({ task, machine }: { task: HomeTask; machine: (mid: string) => string }) {
  const { todo, status } = task;
  // its state word and tone; a waiting one's say what it waits on, attention only on the owner (#11090)
  const look = todoLook(todo, status, task.wait, status);
  useModelLists(); // a model list the pill reads later names the model here too
  const to: Route = { name: "todos", id: todo.id };
  const held = heldDelivery(todo);
  const orphan = status !== "needs_you" ? orphanedLine(todo) : undefined;
  const { who, more } = taskAgentLine(task, machine);
  const line = [held && t(`todos.delivery_${held.state}`), who].filter(Boolean).join(" · ");
  return (
    <div className="flex h-full flex-col gap-2 rounded-card bg-surface px-3 py-2.5 shadow-card pointer-coarse:relative pointer-coarse:isolate" data-task={todo.id}>
      <div className="flex min-w-0 items-center gap-2">
        <a href={href(to)} onClick={(e) => onLinkClick(e, to)} className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink hover:underline pointer-coarse:after:absolute pointer-coarse:after:inset-0 pointer-coarse:after:z-[1] pointer-coarse:after:content-['']">
          {todo.title}
        </a>
        {todo.kind === "concern" && <Tag><span data-testid="todo-concern">{t("todos.concern")}</span></Tag>}
        <span className={cx("inline-flex h-5 shrink-0 items-center rounded-full bg-field px-1.5 text-[11px] font-medium whitespace-nowrap", TODO_TONE_CLASS[look.tone])} data-testid="task-status">{look.label}</span>
      </div>
      <TodoStageBar stage={todo.stage} stageKind={todo.stage_kind} prURL={todo.pr_url} done={todo.stage_done} />
      {/* the lines under the stage bar sit at the card's bottom, so a row of cards of one height lines up */}
      {(line || orphan) && (
        <div className="mt-auto flex flex-col gap-2">
          {/* the other agents' count stays when the line is cut short */}
          {line && (
            <p data-task-agents className={cx("flex min-w-0 gap-1 text-[11.5px]", held ? "text-orange" : "text-ink-3")}>
              <span className="truncate">{line}</span>
              {more > 0 && <span className="shrink-0 tabular-nums">{t("home.task_agents_more", { count: more })}</span>}
            </p>
          )}
          {/* nobody is working on it (#3618): the hub's finding and why; a card that waits for the user says that instead */}
          {orphan && (
            <p data-orphaned-line className="truncate text-[11.5px] text-ink-3">
              <span className="font-medium text-orange">{orphan.lead}</span>
              {orphan.reason && <> · {orphan.reason}</>}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// On a phone's width the pill and the title share what the row leaves them, the pill never wider than its words: its
// words are cut only where they are wider than the title would be (the full words stay its tooltip and the link's name).
function Pill({ children }: { children: string }) {
  return (
    <span title={children} className="inline-flex h-5 shrink-0 items-center rounded-full bg-field px-1.5 text-[11px] font-medium whitespace-nowrap text-attention max-sm:min-w-0 max-sm:flex-1 max-sm:max-w-max">
      <span className="truncate">{children}</span>
    </span>
  );
}

/** When a row last changed or how long it has worked: quiet text, its badge already says the state. */
function When({ children }: { children: React.ReactNode }) {
  return <span className="shrink-0 text-[11.5px] whitespace-nowrap text-ink-3 tabular-nums">{children}</span>;
}

/** How long a row has been in its state, on its own 5 s clock: the page around it does not re-render with each tick. */
function Since({ iso }: { iso?: string }) {
  const now = useNow(5000, Boolean(iso));
  return <When>{iso ? shortDuration(now - Date.parse(iso)) : ""}</When>;
}

/** When a finished row last changed, read at each render and moved on by its own half-minute clock, as `Since` is. */
function Ago({ iso }: { iso?: string }) {
  useNow(30_000, Boolean(iso));
  return <When>{ago(iso) || stateName("done")}</When>;
}

/** A row's place as small tags, without one that only repeats the title: a tab is often named after its agent's first
 *  words, and the title is not said twice. A short name repeats it only when equal ("app" is not "app store"'s). */
export function rowTags(title: string, parts: (string | false | null | undefined)[]): string[] {
  const norm = (x: string) => x.replace(/[.…\s]+$/u, "").trim().toLowerCase();
  const head = norm(title);
  const repeats = (x: string) => {
    const tag = norm(x);
    if (tag === head) return true;
    const [short, long] = tag.length < head.length ? [tag, head] : [head, tag];
    return short.length >= 8 && long.startsWith(short);
  };
  const kept = parts.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim());
  return [...new Set(kept)].filter((x) => !repeats(x));
}

function SessionTask({ s, i, machine, pill, footer, onClose, closeLabel }: { s: Session; i: number; machine: string; pill: React.ReactNode; footer?: React.ReactNode; onClose?: () => void; closeLabel?: string }) {
  const title = sessionTitle(s);
  // the source is a tag once, not again in front of the latest words
  // the latest words are Markdown: one line of them reads without its marks, as the sidebar's row line does (#10939)
  return <TaskRow i={i} state={activityOf(s)} waiting={backgroundWaiting(s)} to={{ name: "session", mid: s.machine_id, sid: s.session_id }} title={title} tags={rowTags(title, [sourceSubtitle(s), machine, s.space_name, tabLabel(s)])} detail={plainMarkdown(sessionPreview(s))} pill={pill} footer={footer} onClose={onClose} closeLabel={closeLabel} />;
}

/** The × a card carries (TaskRow): close the agent it is about. Every agent the app can close has one, running or not:
 *  "Close…" says what a busy one interrupts and closes it anyway (lib/close-agent.ts), so the cards that a delete could
 *  not offer — working, waiting in the background, asking — have one too. A tab of several panes is several sessions
 *  with one close each, so its row has none: one × would quietly leave the rest of the tab. */
function cardClose(s: Session, canClose: (s: Session) => boolean): (() => void) | undefined {
  return canClose(s) ? () => openCloseAgent(s) : undefined;
}

/** Whether a card's × is drawn: the app has a way to close the agent (the assistant's conversations do not, and a row
 *  from an older node that cannot say still closes as its menus do). `closeOffer` reads the hub's features as it goes. */
function closeable(s: Session): boolean {
  return closeOffer(s, getState().features) !== "no";
}

// One tab's agents as one row (#2320): the "Lead"'s title (the first pane's when the panes are peers), the most urgent
// one's latest words and state, and how many there are; it opens the tab on that most urgent pane.
function GroupTask({ g, i, machine, pill, footer, onDelete, closeLabel }: { g: TabGroup; i: number; machine: string; pill: React.ReactNode; footer?: React.ReactNode; onDelete?: (s: Session) => void; closeLabel?: string }) {
  if (g.sessions.length === 1) return <SessionTask s={g.lead} i={i} machine={machine} pill={pill} footer={footer} onClose={onDelete ? () => onDelete(g.lead) : cardClose(g.lead, closeable)} closeLabel={onDelete ? closeLabel : undefined} />;
  const head = g.launcher ?? g.sessions[0]!;
  const s = g.lead;
  const preview = plainMarkdown(sessionPreview(s));
  return (
    <TaskRow
      i={i}
      state={activityOf(g.lead)}
      waiting={backgroundWaiting(s)}
      to={paneRoute(s)}
      title={sessionTitle(head)}
      tags={rowTags(sessionTitle(head), [machine, s.space_name, tabLabel(s)])}
      detail={s === head ? preview : agentLabel(s) && preview ? t("home.agent_preview", { agent: agentLabel(s), preview }) : agentLabel(s) || preview}
      pill={
        <>
          <span className="flex shrink-0 items-center gap-1 text-[11.5px] whitespace-nowrap text-ink-3 tabular-nums" title={g.sessions.map((x) => `${agentLabel(x)} · ${sessionTitle(x)} · ${backgroundWaiting(x) ? stateName("bg_waiting") : STATE_LABEL[activityOf(x)]}`).join("\n")}>
            <span aria-hidden className="flex items-center gap-0.5">
              {g.sessions.map((x) => <StatusMark key={x.session_id} state={activityOf(x)} size="sm" waiting={backgroundWaiting(x)} />)}
            </span>
            <span className="max-sm:sr-only">{t("home.machine_agents", { count: g.sessions.length })}</span>
          </span>
          {pill}
        </>
      }
      footer={footer}
      onClose={onDelete ? () => onDelete(g.lead) : undefined}
      closeLabel={onDelete ? closeLabel : undefined}
    />
  );
}

// A finished agent handed its next piece of work from its row (#6449, the web side of the Lark bot's "reply to the done
// card to go on", #5438): one line, sent the way the chat page sends and kept in its outbox, so the chat shows the same
// message (and, when it did not go, the same reason and Retry). Sent, the agent starts working and its row moves to
// Working with the hub's next push. The agent is the one the row named when the line was opened: in a tab of several,
// the row's lead can change while the user types.
function ContinueAction({ s, title, several }: { s: Session; title: string; several: boolean }) {
  const [to, setTo] = useState<Session | null>(null);
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const [failed, setFailed] = useState<{ id: string; why: string } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const attempt = useRef(0);
  useEffect(() => {
    if (!to && refocus.current) {
      refocus.current = false;
      wrap.current?.querySelector("button")?.focus(); // back where the keyboard was, not the page's top
    }
  }, [to]);
  const close = () => {
    refocus.current = true;
    setTo(null);
  };
  const send = async () => {
    const words = text.trim();
    if (!to || !words || phase === "sending") return;
    const { machine_id: mid, session_id: sid } = to;
    const attempted = attempt.current;
    setPhase("sending");
    // the line again after a failure is the outbox's Retry of that message (same id while the hub never answered, so
    // it goes in once); changed, the old one is dropped and this one goes as new
    const prev = failed && outboxEntry(mid, sid, failed.id);
    if (prev && prev.text !== words) discardOutbox(mid, sid, prev.id);
    const r = prev?.state === "failed" && prev.text === words ? retryOutboxEntry(mid, sid, prev.id) : queueToSession(mid, sid, { text: words });
    const ok = await r.sent;
    if (attempted !== attempt.current) return;
    if (ok) {
      setFailed(null);
      setText("");
      setPhase("sent");
      close();
    } else {
      setFailed({ id: r.id, why: outboxEntry(mid, sid, r.id)?.error ?? "" });
      setPhase("failed");
    }
  };
  const who = to && several ? agentLabel(to) || sessionTitle(to) : "";
  return (
    <div ref={wrap} className="flex flex-col gap-1 px-3 pb-2 pl-10.5" data-continue>
      {to ? (
        <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <input
            autoFocus
            value={text}
            readOnly={phase === "sending"}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // the Enter that picks an input-method candidate is the input method's, not a send (#2733, Safari #4667)
              if (e.nativeEvent.isComposing || e.keyCode === 229) {
                if (e.key === "Enter") e.preventDefault();
                return;
              }
              if (e.key === "Escape") close();
            }}
            aria-label={who ? t("home.continue_placeholder_to", { agent: who }) : t("home.continue_placeholder")}
            placeholder={who ? t("home.continue_placeholder_to", { agent: who }) : t("home.continue_placeholder")}
            className="min-w-0 flex-1 rounded-control bg-field px-2.5 py-1.5 text-[13px] text-ink outline-none placeholder:text-ink-3"
          />
          <Button tone="primary" type="submit" busy={phase === "sending"} disabled={!text.trim() || phase === "sending"}>{t("home.continue_send")}</Button>
        </form>
      ) : (
        <div className="flex">
          <Button tone="secondary" icon="send" onClick={() => { attempt.current++; setTo(s); setPhase("idle"); }}>
            {t("home.continue")}
            {/* every row has one: the row's title tells them apart to a screen reader */}
            <span className="sr-only">{t("home.continue_label", { title })}</span>
          </Button>
        </div>
      )}
      {/* always there, so screen readers read what it comes to say */}
      <span role="status" className={cx("truncate text-[12px]", phase === "failed" ? "text-red" : "text-ink-3")}>
        {phase === "sent" ? t("home.continue_sent") : phase === "failed" && to ? (failed?.why ? t("home.continue_failed", { why: failed.why }) : t("home.continue_failed_plain")) : ""}
      </span>
    </div>
  );
}

const ANSWERED_HOLD_MS = 1600;

/** The overview's rows share one guard surface (#8161): opening Overview exempts its first rows for this grace. */
const overviewTapSurface = new TapGuardSurface(1000);

/** Tests: the module-level surface outlives any one render, so each test starts with a freshly opened overview. */
export function resetOverviewTapGuardForTest(): void {
  overviewTapSurface.reset();
}

/** A row's one-tap answers (lib/quick-answers.ts), under its words; the one being sent spins, the others wait. An answer
 *  on its way from anywhere (this row, the chat's card, a notification) holds them all too, also after leaving Overview
 *  and coming back, and the row says which one, as the chat's card does (#2793). */
function QuickAnswers({ ix, choices, sending, onPick }: { ix: Interaction; choices: QuickChoice[]; sending?: string; onPick: (c: QuickChoice) => void }) {
  const { pending, line } = usePendingLine(ix);
  const { ref } = useTapGuard(overviewTapSurface, `${ix.id}${cardTapKey(ix)}`, currentViewId(), "button");
  return (
    <div ref={ref} className="flex flex-wrap gap-1.5 px-3 pb-2 pl-10.5">
      {line && <p data-row-pending role="status" className="basis-full truncate text-[12px] text-ink-2">{line}</p>}
      {choices.map((c) => {
        const shown = optionDisplay(c.label);
        return (
          <Button key={c.key} tone={c.primary ? "primary" : "secondary"} busy={sending === c.key} disabled={sending !== undefined || pending} title={c.hint || shown.text} onClick={() => onPick(c)} className="max-w-full">
            <span className="min-w-0 truncate">{shown.text}</span>
            {shown.recommended && <RecommendedTag />}
          </Button>
        );
      })}
    </div>
  );
}

/** In an answered row the buttons' place: "Answered" and the answer, a button's height, for a moment before it folds. */
function AnsweredLine({ ix, body }: { ix: Interaction; body: Resolution }) {
  // the hub may say it was answered already, elsewhere: what took effect, as the chat's answered card shows it
  const done = useStore((s) => s.answered[ix.id]);
  const answer = answerLines(ix, done?.resolution ?? body).map((l) => optionDisplay(l.answer).text).join(t("lib-answered.separator"));
  return (
    <div className="px-3 pb-2 pl-10.5">
      <p role="status" className="flex h-8 min-w-0 items-center gap-1.5 text-[12.5px] font-medium text-green" style={{ animation: `fade-in 200ms ${EASE} both` }}>
        <Icon name="check" size={13} stroke={2.6} className="shrink-0" />
        <span className="truncate">{t("home.answered", { answer })}</span>
      </p>
    </div>
  );
}

/** A failed message is its own action, beside the Agent's request cards. The title opens the same session as chat;
 * the buttons call the very operations its bubble uses, including Check for an uncertain send and Delete's Undo toast. */
function FailedOutboxRow({ item, i, machine }: { item: ActionableOutbox; i: number; machine: string }) {
  const { mid, sid, session, entry } = item;
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = async (action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const reason = entryReason(entry) || t("home.outbox_reason_unknown");
  const title = sessionTitle(session);
  return (
    <div data-actionable-outbox={`${mid}/${sid}/${entry.id}`}>
      <TaskRow
        i={i}
        state="needs_you"
        to={{ name: "session", mid, sid }}
        title={title}
        tags={rowTags(title, [machine, session.space_name, tabLabel(session)])}
        detail={t(entry.inDoubt ? "home.outbox_uncertain" : "home.outbox_failed", { reason })}
        pill={<Pill>{t(entry.inDoubt ? "chat-outboxbubbles.check" : "home.not_sent")}</Pill>}
        actions={
          <div className="flex flex-wrap gap-1.5 px-3 pb-2 pl-10.5">
            {entry.inDoubt ? (
              <Button testId="outbox-check" busy={busy} onClick={() => void run(async () => {
                if (await checkOutbox(mid, sid, entry.id) === "unknown") toast(t(heldOnComputer(entry) ? "lib-outbox.still_held" : "lib-outbox.still_unknown"), "info");
              })}>{t("chat-outboxbubbles.check")}</Button>
            ) : (
              <>
                {entry.clearable !== undefined && <Button testId="outbox-clear" busy={busy} onClick={() => void run(() => retryOutbox(mid, sid, entry.id, entry.clearable))}>{t("chat-outboxbubbles.clear_and_send")}</Button>}
                <Button testId="outbox-retry" busy={busy} onClick={() => void run(() => retryOutbox(mid, sid, entry.id))}>{t("chat-outboxbubbles.retry")}</Button>
              </>
            )}
            <Button testId="outbox-delete" tone="quiet" disabled={busy} onClick={() => deleteFailed(mid, sid, entry.id)}>{t("chat-outboxbubbles.delete")}</Button>
          </div>
        }
      />
    </div>
  );
}

/** The computer's existing setup or detail page owns confirmation, connection instructions and Reconnect. This row only
 * explains why the computer is here and opens that page; it never reconnects on Overview's behalf. */
function ComputerActionRow({ item, i, machines }: { item: ActionableComputer; i: number; machines: Machine[] }) {
  const { machine: m, setup } = item;
  const to: Route = setup ? { name: "machines" } : { name: "machine", mid: m.id };
  const reason = machineErrorText(m.error_code) || classifyConnection(m)?.title || t("home.offline");
  return (
    <div data-actionable-computer={m.id}>
      <TaskRow
        i={i}
        state="needs_you"
        to={to}
        title={m.name}
        tags={rowTags(m.name, [hubLabel(m, machines)])}
        detail={setup ? t("home.computer_setup_detail") : t("home.computer_offline_detail", { reason })}
        pill={<Pill>{setup ? t("home.setup_needed") : t("home.offline")}</Pill>}
        actions={<div className="flex px-3 pb-2 pl-10.5"><Button testId="computer-open" onClick={() => navigate(to)}>{t("home.open_setup")}</Button></div>}
      />
    </div>
  );
}

// One Task Rows capsule, compact: status badge, the title alone on its line (it is what tells rows apart), then
// where it runs as small tags and the latest words; when on the right. With `actions` (a card's one-tap answers) they
// sit under it in the same capsule, outside the link, and its words take up to three lines: read before answering.
function TaskRow({ i, state, waiting, done, to, title, tags, detail, pill, entry, actions, footer, onClose, closeLabel }: { i: number; state: AgentState; /** Working, but only waiting in the background: the clock, not the spinner. */ waiting?: boolean; done?: boolean; to: Route; title: string; tags: string[]; detail?: string; pill: React.ReactNode; entry?: Record<string, unknown>; actions?: React.ReactNode; /** Under the row, the row itself drawn as without it (Continue, #6449). */ footer?: React.ReactNode; /** The × beside the row, outside the link: closes it (cardClose), or deletes it (the Awaiting your reply section). */ onClose?: () => void; /** What the × says to a screen reader: "Close" (default) or "Delete" (the Awaiting your reply section). */ closeLabel?: string }) {
  const below = actions ?? footer;
  const enter = { animation: `fade-up 420ms ${EASE} ${Math.min(i, 8) * 50}ms both` };
  const link = (
    <a
      href={href(to)}
      onClick={(e) => onLinkClick(e, to, entry)}
      title={[title, ...tags].join(" · ")}
      className={cx("group flex min-w-0 items-center gap-2.5 rounded-card px-3 py-2 transition-[background-color,transform] duration-150", !below && "bg-surface shadow-card hover:bg-inset active:scale-[0.995]")}
      style={below ? undefined : enter}
    >
      {done ? (
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-field text-green" aria-label={t("chat-interactions.answered")}>
          <Icon name="check" size={11} stroke={3.2} />
        </span>
      ) : (
        <Badge state={state} waiting={waiting} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] leading-[18px] font-medium text-ink">{title}</span>
        {(detail || tags.length > 0) && (
          <span className={cx("mt-0.5 flex min-w-0 gap-1.5 text-[12.5px] leading-[18px] text-ink-2", actions ? "flex-col items-start gap-0.5" : "items-center")}>
            {tags.length > 0 && (
              <span className="hidden shrink-0 items-center gap-1 sm:flex" data-row-tags>
                {tags.map((x) => (
                  <span key={x} className="max-w-[12em] truncate rounded-chip bg-field px-1.5 text-[11px] leading-[17px] text-ink-3">{x}</span>
                ))}
              </span>
            )}
            {detail && <span className={cx("min-w-0", actions ? "line-clamp-3 w-full [overflow-wrap:anywhere]" : "flex-1 truncate")} title={actions ? detail : undefined}>{detail}</span>}
          </span>
        )}
      </span>
      {pill}
      <Icon name="chevronRight" size={13} stroke={2.2} className={cx("shrink-0 text-ink-3 transition-transform duration-150 group-hover:translate-x-0.5", onClose && "group-hover/close:opacity-0")} />
    </a>
  );
  const close = onClose && (
    <button
      type="button"
      onClick={onClose}
      aria-label={closeLabel ?? t("home.close_agent")}
      title={closeLabel ?? t("home.close_agent")}
      className="absolute top-1.5 right-1.5 z-10 flex size-6 items-center justify-center rounded-[6px] text-ink-3 opacity-0 transition-opacity duration-150 hover:bg-hover hover:text-ink focus-visible:opacity-100 group-hover/close:opacity-100 [@media(hover:none)]:opacity-100"
    >
      <Icon name="x" size={12} stroke={2.2} />
    </button>
  );
  if (!below) return (
    <div className="group/close relative">
      {link}
      {close}
    </div>
  );
  return (
    // the capsule shades while the link part is hovered, not while a button is
    <div className="group/close relative rounded-card bg-surface shadow-card transition-colors duration-150 has-[>a:hover]:bg-inset" style={enter}>
      {link}
      {below}
      {close}
    </div>
  );
}

function Badge({ state, waiting = false }: { state: AgentState; waiting?: boolean }) {
  if (state === "working" && !waiting) {
    const size = 20,
      stroke = 2,
      r = (size - stroke) / 2,
      c = 2 * Math.PI * r;
    return (
      <span className="relative inline-flex size-5 shrink-0 items-center justify-center" aria-label={STATE_LABEL[state]}>
        <svg width={size} height={size} className={`absolute inset-0 ${BUSY_MOTION}`} style={spinStyle(1100)}>
          <circle cx={10} cy={10} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
          <circle cx={10} cy={10} r={r} fill="none" stroke="var(--orange)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${c * 0.28} ${c * 0.72}`} />
        </svg>
      </span>
    );
  }
  if (state === "unread")
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-green-tint text-green" aria-label={STATE_LABEL[state]}>
        <Icon name="check" size={11} stroke={3.2} />
      </span>
    );
  if (state === "needs_you")
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-field text-attention" aria-label={STATE_LABEL[state]}>
        <Icon name="hand" size={13} stroke={2.2} />
      </span>
    );
  return (
    <span className="flex size-5 shrink-0 items-center justify-center">
      <StatusMark state={state} waiting={waiting} />
    </span>
  );
}

/** An offline computer's line on the overview, read in the machines page's order (#4038): waiting to be confirmed, the
 * hub's error_code in our words, a planned restart, then the plain reason from the error text (#3633); else the raw
 * error or "Offline". */
export function offlineLine(m: Machine): string {
  if (isPending(m)) return t("machines.never_connected");
  const coded = machineErrorText(m.error_code);
  if (coded) return coded;
  if (machineDeployment(m).expectedDisconnect) return t("machines.waiting_node");
  return classifyConnection(m)?.title ?? (m.error || t("home.offline"));
}

/** The fork's agent sections under the morning glance: Needs you (with the outbox and computers that need setup), Stuck,
 *  Awaiting your reply, All clear (above Working), Working (with the open tasks' cards), Unread, and Recently viewed
 *  at the very bottom. `onNewAgent` is the page's New agent action (the quiet card's, when there is nothing to do). */
export function AgentSections({ onNewAgent }: { onNewAgent?: () => void }) {
  // stamp the opened overview before its first rows are read: a row arriving later is judged against the open-grace
  useTapGuardView(overviewTapSurface, currentViewId());
  // with several assistants, the current one's computers, cards, agents and tasks (docs/assistant/managers.md "Clients")
  const machines = useScopedMachines();
  const scopedCards = useScopedInteractions();
  // the cards that are the user's: one a task's supervisor holds is its until it passes it up (lib/supervisor-held.ts),
  // so Needs you neither lists nor counts it, and its agent, waiting on nothing else, is listed Working (as the counts say)
  const interactions = useMemo(() => userCards(scopedCards), [scopedCards]);
  const answered = useStore((s) => s.answered);
  // a card answered here moves its agent out of "Stuck" at once, not at the hub's next push (#4286)
  const agentSessions = useScopedAgentSessions();
  const sessions = useMemo(() => heldAsWorking(answeredSessions(agentSessions, interactions, answered), scopedCards), [agentSessions, interactions, scopedCards, answered]);
  const outbox = useStore((s) => s.outbox);
  const roster = useRoster();
  const actionable = useMemo(() => overviewActions({ outbox, sessions: agentSessions, machines, roster }), [outbox, agentSessions, machines, roster]);
  const needsCount = interactions.length + actionable.count;
  const loaded = useStore((s) => s.loaded);
  const { status: list } = useScopedAgentListStatus();

  // the agents of one herdr tab are one row (#2320), filed under the most urgent of them; a card waiting counts as
  // something to do, and "Mark all as seen" marks every unread agent, wherever its tab is filed
  const { groups, unread, markAllAt, quiet } = useMemo(() => homeOverview(sessions, interactions), [sessions, interactions]);
  // every open task with where it stands (#6450, the web side of the Lark bot's /tasks)
  const todos = useScopedTodos();
  const taskRows = useStore((s) => s.taskRows);
  // read as the Tasks page reads them: a card answered here moves its task at once too
  const tasks = useMemo(() => homeTasks(todos, answeredLookup(withTaskRows(makeSessionLookup(agentSessions), taskRows), scopedCards, answered)), [todos, agentSessions, taskRows, scopedCards, answered]);
  const name = (mid: string) => machineWithHub(mid, machines);
  const [confirmSeen, setConfirmSeen] = useState<Session[] | null>(null);
  const markAll = <MarkAllSeen count={unread.length} onClick={() => setConfirmSeen(unread)} />;
  // "Awaiting your reply" rows carry a × that deletes the agent from the list (not closes it): the dialog asks first
  const [deleting, setDeleting] = useState<Session | null>(null);
  useEffect(() => {
    // the × is there whenever the section is, so its dialog is loaded before the click (#10382)
    if (groups.reply.length) preloadSessionDialogs();
  }, [groups.reply.length]);
  // the quiet sessions looked at within the last hour (herdr-tree.ts recentlyViewed): a row that went from Unread to
  // Seen still has its place here for a while, so it does not vanish between one look and the next. The window rolls
  // forward on a minute clock, so a row falls off an hour after it was looked at without a reload.
  const recentNow = useNow(60_000);
  // the × on a row here takes it out of this section alone (lib/recently-viewed-hide.ts): not archived, not closed
  const [recentHidden, setRecentHidden] = useState(() => recentlyViewedNotes());
  const [recentFolded, toggleRecentFolded] = useFolded("overview:recently_viewed", false, { all: false });
  const recent = useMemo(
    () => recentlyViewed(sessions, recentNow).filter((s) => !recentlyViewedHidden(s, recentHidden)),
    [sessions, recentNow, recentHidden],
  );

  // A card answered on its row (#4090) stays in its slot while it is sent and, answered, says so for a moment before
  // it folds away: the next row does not slide under the pointer and take a second click meant for this one.
  const [held, setHeld] = useState<HeldRow[]>([]);
  const answer = async (ix: Interaction, index: number, before: string | undefined, c: QuickChoice) => {
    const phase = (p: HeldRow["phase"]) => setHeld((h) => h.map((x) => (x.ix.id === ix.id ? { ...x, phase: p } : x)));
    setHeld((h) => [...h.filter((x) => x.ix.id !== ix.id), { ix, index, before, phase: "sending", pick: c.key, body: c.body }]);
    if (!(await resolve(ix, c.body))) return setHeld((h) => h.filter((x) => x.ix.id !== ix.id)); // it said why (toast)
    phase("done");
    setTimeout(() => phase("leaving"), ANSWERED_HOLD_MS);
    setTimeout(() => setHeld((h) => h.filter((x) => x.ix.id !== ix.id)), ANSWERED_HOLD_MS + 400);
  };

  // with nothing to do, shown above Working: all is quiet, or how to add a computer
  const noMachines = loaded && machines.length === 0;
  const quietCard = loaded && quiet && needsCount === 0 && held.length === 0 && (noMachines || list === "loaded") && (
    <div data-overview-quiet className="flex flex-col items-start gap-3 rounded-card bg-surface p-4 shadow-card">
      <span className={cx("flex size-8 items-center justify-center rounded-full", noMachines ? "bg-field text-ink-2" : "bg-green-tint text-green")}>
        <Icon name={noMachines ? "machine" : "check"} size={15} stroke={noMachines ? undefined : 2.6} />
      </span>
      <div>
        <p className="text-[13.5px] font-medium text-ink">{noMachines ? t("home.no_machines") : t("home.all_set")}</p>
        <p className="mt-0.5 text-[12.5px] text-ink-2">{noMachines ? t("home.no_machines_hint") : t("home.all_set_hint")}</p>
      </div>
      <Button tone="primary" icon={noMachines ? "machine" : "plus"} onClick={noMachines ? () => navigate({ name: "machines" }) : onNewAgent}>
        {noMachines ? t("home.open_machines") : t("home.new_agent")}
      </Button>
    </div>
  );

  return (
    <>
      {/* Needs you: each visible request, failed send or unavailable computer once; hidden when empty */}
      {loaded && (needsCount > 0 || held.length > 0) && (
        <Group title={stateName("needs_you")} count={needsCount} hint={new Set(interactions.map(homeKey)).size < interactions.length ? t("home.needs_you_hint") : undefined} grid="cards">
          {withHeld(interactions, held).map(({ ix, held: h }, i, rows) => {
            const s = sessions.find((x) => x.machine_id === ix.machine_id && x.session_id === ix.session_id);
            const title = ix.session_title || (s ? sessionTitle(s) : ix.cwd || t("home.session"));
            // what the row answers in one tap, as iOS's "Needs you" cards; the rest (plans, forms, typing) opens the chat
            const quick = interactionCanAnswer(ix, s ?? getSession(ix.machine_id, ix.session_id)) ? quickAnswers(ix) : null;
            // allowed in one tap, a permission says the tool and what it runs or touches (iOS: "Bash: swift test"),
            // not the agent's description of it
            const tool = quick && ix.kind === "permission" ? cardToolName(ix) : "";
            // and a terminal dialog what it is about (the command under its question), as iOS's card does. Both
            // as they are: read as Markdown, `ls **/*.ts` lost its stars and `a <in >out` its redirections
            const about = quick && ix.kind === "screen" ? [ix.dialog?.question, ix.dialog?.detail].filter(Boolean).join(" · ") : "";
            const raw = (tool && permissionDetail(ix.tool_name, ix.tool_input)?.fields[0]?.value) || about;
            const ask = (ix.kind === "plan" ? t("home.plan_ready") : raw || plainMarkdown(interactionAsk(ix))).replace(/\s+/g, " ").trim();
            const done = h !== undefined && h.phase !== "sending";
            return (
              <Collapse key={ix.id} open={h?.phase !== "leaving"} className="-m-2">
                <div className="p-2">
                  <TaskRow
                    i={i}
                    state="needs_you"
                    done={done}
                    to={requestRoute(ix)}
                    title={title}
                    tags={rowTags(title, [name(ix.machine_id), s?.space_name, s && tabLabel(s)])}
                    detail={(tool && ask && ask !== tool ? t("home.permission_detail", { tool, what: ask }) : ask) || undefined}
                    pill={!done && <Pill>{interactionKicker(ix)}</Pill>}
                    entry={cardState(ix.id)}
                    actions={done ? <AnsweredLine ix={ix} body={h.body} /> : quick && <QuickAnswers ix={ix} choices={quick} sending={h?.pick} onPick={(c) => void answer(ix, i, rows[i + 1]?.ix.id, c)} />}
                  />
                </div>
              </Collapse>
            );
          })}
          {actionable.outbox.map((item, i) => <FailedOutboxRow key={item.key} item={item} i={interactions.length + i} machine={name(item.mid)} />)}
          {actionable.computers.map((item, i) => <ComputerActionRow key={item.key} item={item} i={interactions.length + actionable.outbox.length + i} machines={machines} />)}
        </Group>
      )}
      {loaded && groups.needs.length > 0 && (
        <Group title={t("home.waiting_on_computer")} count={groups.needs.length} hint={t("home.waiting_on_computer_hint")} grid>
          {groups.needs.map((g, i) => (
            <GroupTask key={g.key} g={g} i={i} machine={name(g.lead.machine_id)} pill={<Pill>{stateName("needs_you")}</Pill>} />
          ))}
        </Group>
      )}
      {/* An agent that stopped to ask the owner something (awaits_reply): its own section, apart from Unread's "done, not
          seen yet", so an agent waiting for an answer is always noticed; hidden when empty. Its rows carry the same × as the rest
          (cardClose): an agent the owner does not mean to answer is deleted from the list, its transcript staying on its
          computer (hub/deleted_sessions.go). */}
      {loaded && groups.reply.length > 0 && (
        <Group title={stateName("awaits_reply")} count={groups.reply.length} grid>
          {groups.reply.map((g, i) => (
            <GroupTask key={g.key} g={g} i={i} machine={name(g.lead.machine_id)} pill={<Ago iso={g.lead.updated_at} />} footer={sessionCan(g.lead, "send") ? <ContinueAction s={g.lead} title={sessionTitle(g.launcher ?? g.sessions[0]!)} several={g.sessions.length > 1} /> : undefined} onDelete={setDeleting} closeLabel={t("home.delete_agent")} />
          ))}
        </Group>
      )}
      {/* with nothing to do: all is quiet, or how to add a computer, placed above Working */}
      {quietCard}
      {/* Working, with the open tasks' cards above its agents (#6450): a task's card says where the task stands, the rows
          under it the agents doing the work, so both sides of "what is running" are one section. It keeps its place when
          empty (the `empty` line), so "nothing is running" is said where it would be. Those only waiting on background
          commands (#6045) stay apart, as the sidebar's quick filters and By status have them, timed from when the wait
          began (#10938); placed and hidden with Working. */}
      {loaded && (
        <>
          <Group
            title={stateName("working")}
            count={groups.working.length}
            empty={groups.working.length + tasks.total === 0 && groups.waiting.length === 0 ? t("home.empty_working") : undefined}
            right={tasks.total > tasks.rows.length && <a href={href({ name: "todos" })} onClick={(e) => onLinkClick(e, { name: "todos" })} className="touch-hit text-[12px] text-ink-3 hover:text-ink-2">{t("home.tasks_all")}</a>}
            grid
          >
            {tasks.rows.length > 0 && (
              <div className={cx("col-span-full", GRID.tasks)}>
                {tasks.rows.map((r) => (
                  <TaskCard key={r.todo.id} task={r} machine={name} />
                ))}
              </div>
            )}
            {groups.working.map((g, i) => (
              <GroupTask key={g.key} g={g} i={i} machine={name(g.lead.machine_id)} pill={<Since iso={g.lead.state_since} />} />
            ))}
          </Group>
          {groups.waiting.length > 0 && (
            <Group title={stateName("bg_waiting")} count={groups.waiting.length} grid>
              {groups.waiting.map((g, i) => (
                <GroupTask key={g.key} g={g} i={i} machine={name(g.lead.machine_id)} pill={<Since iso={g.lead.state_since} />} />
              ))}
            </Group>
          )}
        </>
      )}
      {loaded && groups.unread.length > 0 && (
        <Group title={stateName("unread")} count={groups.unread.length} right={markAllAt === "section" && markAll} grid>
          {groups.unread.map((g, i) => (
            <GroupTask key={g.key} g={g} i={i} machine={name(g.lead.machine_id)} pill={<Ago iso={g.lead.updated_at} />} footer={sessionCan(g.lead, "send") ? <ContinueAction s={g.lead} title={sessionTitle(g.launcher ?? g.sessions[0]!)} several={g.sessions.length > 1} /> : undefined} />
          ))}
        </Group>
      )}
      {loaded && recent.length > 0 && (
        <Group title={t("home.recently_viewed")} count={recent.length} grid className="mt-auto" dataSection="recently_viewed" folded={recentFolded} onToggle={toggleRecentFolded}>
          {recent.map((s, i) => (
            <SessionTask
              key={s.machine_id + "/" + s.session_id}
              s={s}
              i={i}
              machine={name(s.machine_id)}
              pill={<Ago iso={s.seen_at} />}
              // the × here is "take this row out of Recently viewed", not "close the agent" (#12603): the agent is left
              // exactly as it is, so this section never archives or closes one by accident
              onClose={() => {
                hideRecentlyViewed(s);
                setRecentHidden(recentlyViewedNotes());
              }}
              closeLabel={t("home.recently_viewed_remove")}
            />
          ))}
        </Group>
      )}
      <MarkSeenDialog list={confirmSeen} onClose={() => setConfirmSeen(null)} />
      {deleting && <DeleteSessionDialog open session={deleting} machineName={name(deleting.machine_id)} onClose={() => setDeleting(null)} />}
    </>
  );
}
