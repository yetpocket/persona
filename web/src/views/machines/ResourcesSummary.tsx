// The Resources page's first screen (#21789, docs/web/web.md "Resources"): two cards that say at a glance how much is
// being used. Today's tokens: so far, the day's projection and today against a usual day at this time of day (the hub's
// `pace` on GET /api/v1/usage/hours, #21788; without it, today's tokens alone), drawn as a curve of today so far,
// dashed on to the projection, over the usual day's. Subscription quotas: each account's windows left, in their tones,
// a reset time only on the ones running low (below the alert level). Each card's title goes to its section below. In
// the Resources page's chunk; its styles are in ResourcesSummary.css (utility classes new to the app would land on
// every first screen).
import { useEffect, useMemo, useState } from "react";
import { formatNumber, t } from "../../i18n";
import { useUsageAlertAt } from "../../lib/sidebar-usage";
import { addTokens, formatTokens, hitRate, totalTokens, type UsageTokens } from "../../lib/tokens";
import type { Machine, MachineMetrics } from "../../lib/types";
import { fetchUsageHours, type UsageHours } from "../../lib/usage-history";
import {
  isBalanceAccount,
  liveAccounts,
  protectReserve,
  remainingPercent,
  remainingTone,
  resetLabel,
  sampleAge,
  tightestRemaining,
  useUsageWindows,
  windowMinutes,
  type UsageAccount,
  type UsageWindow,
} from "../../lib/usage-windows";
import { useWidth } from "../../lib/use-width";
import { documentPage, visiblePoll } from "../../lib/visible-poll";
import "./ResourcesSummary.css";

/** The sections below the cards, each card's title going to its own. */
export type ResourcesSection = "tokens" | "quotas";

/** How many accounts the quota card lists before it says how many more there are. */
const QUOTA_ACCOUNTS = 4;

export function ResourcesSummary({ machines, metrics, onSection }: {
  machines: Machine[];
  metrics?: MachineMetrics[];
  onSection: (s: ResourcesSection) => void;
}) {
  const accounts = useQuotaAccounts();
  return (
    <div className="rs-cards" data-resources-summary data-quotas={accounts.length > 0 || undefined}>
      <TodayCard machines={machines} metrics={metrics} onSection={onSection} />
      {accounts.length > 0 && <QuotaCard accounts={accounts} onSection={onSection} />}
    </div>
  );
}

function CardTitle({ id, title, section, onSection, end }: { id?: string; title: string; section: ResourcesSection; onSection: (s: ResourcesSection) => void; end?: React.ReactNode }) {
  return (
    <div className="rs-head">
      <button type="button" id={id} className="rs-title" onClick={() => onSection(section)}>{title}</button>
      {end}
    </div>
  );
}

// ---------- Today's tokens ----------

/** The last week by the hour with today's pace, read when the page opens, when it comes back to the front and each
 *  minute while it is in front (the hub's sums move as the computers report). */
function useHours(): UsageHours | null {
  const [hours, setHours] = useState<UsageHours | null>(null);
  useEffect(() => {
    let live = true;
    const stop = visiblePoll(() => fetchUsageHours(7).then((h) => live && setHours(h), () => {}), 60_000, documentPage);
    return () => {
      live = false;
      stop();
    };
  }, []);
  return hours;
}

/** Today's tokens on each computer's card, added up: the count before the hours come (and from a hub without them). */
function cardsToday(machines: Machine[], metrics?: MachineMetrics[]): { tokens: UsageTokens; perMinute: number; known: boolean } {
  const ids = new Set(machines.map((m) => m.id));
  let tokens: UsageTokens = {};
  let perMinute = 0;
  let any = false;
  for (const x of metrics ?? []) {
    if (!ids.has(x.machine_id) || !x.usage) continue;
    any = true;
    tokens = addTokens(tokens, x.usage.today);
    perMinute += x.usage.per_minute ?? 0;
  }
  return { tokens, perMinute, known: any };
}

function TodayCard({ machines, metrics, onSection }: { machines: Machine[]; metrics?: MachineMetrics[]; onSection: (s: ResourcesSection) => void }) {
  const hours = useHours();
  const cards = cardsToday(machines, metrics);
  const pace = hours?.pace;
  const day = hours?.hours.at(-1)?.date;
  const today = useMemo(() => (hours ? hours.hours.filter((h) => h.date === day) : []), [hours, day]);
  const fromHours = today.reduce((s, h) => s + totalTokens(h), 0);
  const used = pace?.today ?? (hours ? fromHours : totalTokens(cards.tokens));
  const ahead = pace && pace.usual_by_now > 0 ? Math.round((pace.today / pace.usual_by_now - 1) * 100) : undefined;
  const hits = hitRate(cards.tokens);
  return (
    <section className="rs-card rs-today" aria-labelledby="rs-today-title">
      <div className="rs-head">
        <button type="button" id="rs-today-title" className="rs-title" onClick={() => onSection("tokens")}>{t("machines-usage.today_title")}</button>
        <button type="button" className="rs-link" onClick={() => onSection("tokens")}>{t("machines.res_details")} ›</button>
      </div>
      <div className="rs-kpis">
        <div>
          <div className="rs-kpi-label">{t("machines.res_used")}</div>
          <div className="rs-big" data-rs-used>{formatTokens(used)}</div>
        </div>
        {pace && (
          <div>
            <div className="rs-kpi-label">{t("machines.res_projected")}</div>
            <div className="rs-mid" data-rs-projected>≈ {formatTokens(pace.projected)}</div>
          </div>
        )}
        {ahead !== undefined && ahead !== 0 && (
          <span className="rs-chip" data-rs-ahead={ahead}>
            <span aria-hidden className={ahead > 0 ? "text-orange" : "text-green"}>{ahead > 0 ? "↑" : "↓"}</span>
            {t(ahead > 0 ? "machines.res_more_than_usual" : "machines.res_less_than_usual", { percent: formatNumber(Math.abs(ahead) / 100, { style: "percent" }) })}
          </span>
        )}
      </div>
      {hours && <TodayChart hours={hours} today={today} used={used} />}
      <div className="rs-foot">
        <div>
          <div className="rs-foot-value">
            {cards.known && <i aria-hidden className="rs-live" />}
            {cards.known ? formatTokens(cards.perMinute) : "—"}
          </div>
          <div className="rs-foot-label">{t("machines.res_per_minute")}</div>
        </div>
        <div>
          <div className="rs-foot-value">{hits === undefined ? "—" : formatNumber(hits, { style: "percent" })}</div>
          <div className="rs-foot-label">{t("machines.res_hits")}</div>
        </div>
        <div>
          <div className="rs-foot-value">{cards.known ? formatNumber(cards.tokens.req ?? 0) : "—"}</div>
          <div className="rs-foot-label">{t("machines.res_requests")}</div>
        </div>
      </div>
    </section>
  );
}

/** Today so far as a curve over the day's 24 hours, the hours on the clock it has drawn, with the hub's pace: the usual
 *  day's curve (dotted) and today's on from now to the projection (dashed), shaped as the usual rest of the day. */
function TodayChart({ hours, today, used }: { hours: UsageHours; today: UsageHours["hours"]; used: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const pace = hours.pace;
  const height = 112;
  const last = today.at(-1);
  // where now is in the day: the hour under way and how much of it has passed (this device's clock against its start)
  const now = last ? Math.min(last.hour + 1, last.hour + Math.max(0, Date.now() / 1000 - last.t) / 3600) : 0;
  const sumHours = today.reduce((s, h) => s + totalTokens(h), 0);
  const scale = sumHours > 0 ? used / sumHours : 1; // the curve ends at the count the card says
  const usualAt = (h: number) => {
    if (!pace) return 0;
    let s = 0;
    for (let i = 0; i < 24 && i < h; i++) s += (pace.usual_hours[i] ?? 0) * Math.min(1, h - i);
    return s;
  };
  const usualDay = usualAt(24);
  const top = Math.max(1, used, pace?.projected ?? 0, usualDay) * 1.12;
  const x = (h: number) => (h / 24) * width;
  const y = (v: number) => height - (v / top) * height;
  const path = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? "L" : "M"}${x(a).toFixed(1)},${y(b).toFixed(1)}`).join("");
  // today: the sum at each hour's start, then now
  const todayPts: [number, number][] = [[0, 0]];
  let run = 0;
  for (const h of today) {
    if (h.hour + 1 > now) break;
    run += totalTokens(h) * scale;
    todayPts.push([h.hour + 1, run]);
  }
  todayPts.push([now, used]);
  const usualPts: [number, number][] = pace ? Array.from({ length: 25 }, (_, h) => [h, usualAt(h)]) : [];
  const rest = usualDay - usualAt(now);
  const projPts: [number, number][] = pace
    ? Array.from({ length: 25 - Math.ceil(now) }, (_, i) => Math.ceil(now) + i).map((h) => [h, used + (rest > 0 ? ((usualAt(h) - usualAt(now)) / rest) * (pace.projected - used) : ((h - now) / (24 - now || 1)) * (pace.projected - used))])
    : [];
  if (pace) projPts.unshift([now, used]);
  const label = (v: number, kind: "res_now" | "res_projected_end" | "res_usual_end") => t(`machines.${kind}`, { tokens: formatTokens(v) });
  return (
    <div className="rs-chart" ref={ref} role="img" aria-label={t("machines.res_chart_label")} style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} aria-hidden>
          <defs>
            <linearGradient id="rs-today-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--accent)" stopOpacity="0.26" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1={0} x2={width} y1={height / 2} y2={height / 2} stroke="var(--line)" />
          <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} stroke="var(--line)" />
          {pace && <path d={path(usualPts)} fill="none" stroke="var(--ink-3)" strokeOpacity={0.6} strokeWidth={1.25} strokeDasharray="2 3" />}
          <path d={`${path(todayPts)}L${x(now).toFixed(1)},${height}L0,${height}Z`} fill="url(#rs-today-fill)" />
          <path d={path(todayPts)} fill="none" stroke="var(--accent)" strokeWidth={2.25} strokeLinejoin="round" />
          {pace && <path d={path(projPts)} fill="none" stroke="var(--accent)" strokeOpacity={0.7} strokeWidth={1.75} strokeDasharray="4 4" />}
          <line x1={x(now)} x2={x(now)} y1={y(used)} y2={height} stroke="var(--accent)" strokeOpacity={0.35} />
          <circle cx={x(now)} cy={y(used)} r={4.5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />
          {pace && <circle cx={x(24)} cy={y(pace.projected)} r={3} fill="var(--surface)" stroke="var(--accent)" strokeWidth={1.5} />}
        </svg>
      )}
      {width > 0 && (
        <>
          {/* now's count over the curve, while it has room before the projection's at the end (the card's figure says it too) */}
          {width >= 420 && x(now) < width - 200 && (
            <span className="rs-mark rs-mark-now" style={{ left: x(now), top: y(used) - 24 }}>{label(used, "res_now")}</span>
          )}
          {pace && <span className="rs-mark rs-mark-end" style={{ top: y(pace.projected) - 22 }}>{label(pace.projected, "res_projected_end")}</span>}
          {pace && <span className="rs-mark rs-mark-usual" style={{ top: y(usualDay) + 6 }}>{label(usualDay, "res_usual_end")}</span>}
        </>
      )}
      <div className="rs-axis" aria-hidden>
        {[0, 6, 12, 18, 24].map((h) => <span key={h}>{`${h}:00`}</span>)}
      </div>
    </div>
  );
}

// ---------- Subscription quotas ----------

/** The accounts with windows or a balance, as the quota popover has them, the tightest first. */
function useQuotaAccounts(): UsageAccount[] {
  const stored = useUsageWindows();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return useMemo(
    () =>
      liveAccounts(stored, now)
        .filter((a) => a.windows.length > 0 || isBalanceAccount(a))
        .sort((a, b) => tightestRemaining(a).headroom - tightestRemaining(b).headroom),
    [stored, now],
  );
}

/** A window's name in words: "5 hours", "7 days" (an extension's own title, a model's pool after it). */
export function windowName(w: UsageWindow): string {
  if (w.title) return w.title;
  const m = windowMinutes(w);
  const span = !m ? w.label : m < 60 ? t("usage.minutes", { m }) : m < 1440 || m % 1440 ? t("usage.hours", { h: Math.round(m / 60) }) : t("usage.days", { d: m / 1440 });
  return w.model ? `${span} · ${w.model}` : span;
}

const TONE: Record<string, string> = { green: "var(--green)", orange: "var(--orange)", red: "var(--red)" };

function QuotaCard({ accounts, onSection }: { accounts: UsageAccount[]; onSection: (s: ResourcesSection) => void }) {
  const okAt = useUsageAlertAt();
  const now = Date.now();
  const shown = accounts.slice(0, QUOTA_ACCOUNTS);
  return (
    <section className="rs-card rs-quotas" aria-labelledby="rs-quotas-title">
      <CardTitle id="rs-quotas-title" title={t("machines.res_quotas")} section="quotas" onSection={onSection} end={<span className="rs-meta">{t("machines.res_left")}</span>} />
      <div className="rs-accounts">
        {shown.map((a) => (
          <div key={a.id} className="rs-account" data-rs-account={a.id}>
            <div className="rs-account-name">
              <span className="truncate">{a.name}</span>
              {a.stale && <span className="rs-meta">· {sampleAge(a.sampled_at, now)}</span>}
            </div>
            {a.windows.length === 0 && a.balance && (
              <div className="rs-window">
                <span />
                <span />
                <span className="rs-window-value">{`${a.balance.amount} ${a.balance.currency}`}</span>
              </div>
            )}
            {a.windows.map((w) => {
              const left = remainingPercent(w.used_percent);
              const tone = remainingTone(left, protectReserve(w.protect_percent) ?? 0, okAt);
              return (
                <div key={`${w.label}-${w.model ?? ""}-${w.title ?? ""}`}>
                  <div className="rs-window" data-rs-tone={tone}>
                    <span className="truncate">{windowName(w)}</span>
                    <span className="rs-bar"><i style={{ width: `${left}%`, background: TONE[tone] }} /></span>
                    <span className="rs-window-value" style={tone !== "green" ? { color: TONE[tone] } : undefined}>{`${Math.round(left)}%`}</span>
                  </div>
                  {tone !== "green" && w.resets_at && <div className="rs-window-note" style={{ color: TONE[tone] }}>{resetLabel(w.resets_at, now)}</div>}
                </div>
              );
            })}
          </div>
        ))}
        {accounts.length > shown.length && (
          <button type="button" className="rs-link rs-more" onClick={() => onSection("quotas")}>{t("machines.res_more_accounts", { count: accounts.length - shown.length })} ›</button>
        )}
      </div>
    </section>
  );
}
