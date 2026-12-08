import { useEffect, useMemo, useState } from "react";
import { PROVIDERS, type ProviderId } from "../lib/providers";
import { useAISettings } from "../lib/settings";
import {
  clearUsage,
  dailySeries,
  formatDuration,
  PURPOSE_LABEL,
  purposeBreakdown,
  refreshOpenRouter,
  RESET_LABEL,
  setLimit,
  summarizeToday,
  useUsage,
  type ProviderToday,
} from "../lib/usage";
import { DEMO_MODE } from "../lib/config";

const ORDER: ProviderId[] = ["gemini", "openrouter", "groq", "mistral", "cloudflare"];
/** 제공자 색(범주형 1~5번 슬롯, 고정 순서) */
export const SERIES_VAR: Record<ProviderId, string> = {
  gemini: "var(--series-1)",
  openrouter: "var(--series-2)",
  groq: "var(--series-3)",
  mistral: "var(--series-4)",
  cloudflare: "var(--series-5)",
};
const nf = new Intl.NumberFormat("ko-KR");

export function UsagePage() {
  const usage = useUsage();
  const ai = useAISettings();
  const [now, setNow] = useState(Date.now());
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const connected = ORDER.filter((p) => ai.keys[p]);
  const shown = ORDER.filter((p) => ai.keys[p] || usage.entries.some((e) => e.p === p));

  async function refresh() {
    setErr("");
    setNow(Date.now());
    if (!ai.keys.openrouter || DEMO_MODE) return;
    setLoading(true);
    try {
      await refreshOpenRouter(ai.keys.openrouter);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const today = shown.map((p) => summarizeToday(usage, p, now));
  const days = useMemo(() => dailySeries(usage, 14, "Asia/Seoul", now), [usage, now]);
  const week = useMemo(() => purposeBreakdown(usage, now - 7 * 86400_000), [usage, now]);
  const recent = usage.entries.slice(-15).reverse();

  return (
    <div className="usage">
      <div className="usage-head">
        <div>
          <h2>사용량</h2>
          <p className="dim">
            AI 요청은 연결한 본인 계정의 한도에서 차감됩니다. OpenRouter는 실시간으로 조회하고, Gemini·Groq·Mistral·Cloudflare는 이 브라우저에서 보낸
            요청을 세어 계산합니다(다른 기기·다른 앱에서 쓴 양은 포함되지 않음).
          </p>
        </div>
        <div className="bar-actions">
          <button className="btn ghost small" onClick={refresh} disabled={loading}>
            {loading ? "조회 중…" : "새로고침"}
          </button>
          <button
            className="btn ghost small"
            onClick={() => confirm("이 브라우저의 사용 기록을 지울까요? (실제 한도에는 영향 없음)") && clearUsage()}
          >
            기록 지우기
          </button>
        </div>
      </div>
      {err && <div className="alert">{err}</div>}

      <section className="panel usage-card">
        <h3>오늘 남은 한도</h3>
        {today.length === 0 ? (
          <p className="dim">연결된 AI가 없습니다.</p>
        ) : (
          <div className="meters">
            {today.map((t) => (
              <MeterRow key={t.provider} t={t} now={now} connected={connected.includes(t.provider)} userLimit={usage.limits[t.provider]} />
            ))}
          </div>
        )}
      </section>

      <section className="panel usage-card">
        <div className="card-head">
          <h3>
            최근 14일 요청 수 <small className="dim">(한국 시간 기준)</small>
          </h3>
          <div className="legend">
            {shown.map((p) => (
              <span key={p}>
                <i style={{ background: SERIES_VAR[p] }} /> {PROVIDERS[p].name}
              </span>
            ))}
            <button className="link" onClick={() => setShowTable((v) => !v)}>
              {showTable ? "차트로 보기" : "표로 보기"}
            </button>
          </div>
        </div>
        {showTable ? <DailyTable days={days} providers={shown} /> : <StackedBars days={days} providers={shown} />}
      </section>

      <div className="usage-grid">
        <section className="panel usage-card">
          <h3>용도별 (최근 7일)</h3>
          <table className="tbl">
            <thead>
              <tr>
                <th>용도</th>
                <th className="num">요청</th>
                <th className="num">토큰</th>
                <th className="num">실패</th>
              </tr>
            </thead>
            <tbody>
              {week.map((r) => (
                <tr key={r.k}>
                  <td>{PURPOSE_LABEL[r.k]}</td>
                  <td className="num">{nf.format(r.requests)}</td>
                  <td className="num">{nf.format(r.tokens)}</td>
                  <td className="num">{r.failed || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">문항 8개마다 출제 1회, 검증 2회(블라인드 풀이·검수) 요청이 쓰입니다.</p>
        </section>

        <section className="panel usage-card">
          <h3>최근 요청</h3>
          {recent.length === 0 ? (
            <p className="dim">아직 기록이 없습니다.</p>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>시각</th>
                  <th>모델</th>
                  <th>용도</th>
                  <th className="num">토큰</th>
                  <th>결과</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((e, i) => (
                  <tr key={i}>
                    <td className="nowrap">
                      {new Date(e.t).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </td>
                    <td className="model-cell">
                      <i className="sw" style={{ background: SERIES_VAR[e.p] }} />
                      {e.m}
                    </td>
                    <td className="nowrap">{PURPOSE_LABEL[e.k]}</td>
                    <td className="num">{nf.format(e.i + e.o)}</td>
                    <td className="nowrap">
                      {e.s === 200 ? (
                        "성공"
                      ) : e.s === 429 ? (
                        <span className="st crit">⛔ 한도 초과</span>
                      ) : e.s === 413 ? (
                        <span className="st crit">⛔ 요청이 너무 큼(분당 토큰)</span>
                      ) : e.s === 499 ? (
                        <span className="st">중지</span>
                      ) : e.s === 408 ? (
                        <span className="st crit">✕ 시간 초과</span>
                      ) : (
                        <span className="st crit">✕ 오류 {e.s || ""}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}

function MeterRow({ t, now, connected, userLimit }: { t: ProviderToday; now: number; connected: boolean; userLimit?: number }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(String(userLimit ?? t.limit ?? ""));
  const ratio = t.limit ? Math.min(1, t.used / t.limit) : 0;
  const level = !t.limit ? "none" : ratio >= 1 ? "crit" : ratio >= 0.8 ? "warn" : "ok";
  const p = t.provider;

  return (
    <div className="meter-row">
      <div className="meter-name">
        <i className="sw" style={{ background: SERIES_VAR[p] }} />
        <b>{PROVIDERS[p].name}</b>
        {!connected && <span className="tag">연결 해제됨</span>}
      </div>
      <div className="meter-body">
        <div className={`meter ${level}`} role="meter" aria-valuemin={0} aria-valuemax={t.limit ?? 0} aria-valuenow={t.used}>
          <div className="meter-fill" style={{ width: `${ratio * 100}%` }} />
        </div>
        <div className="meter-sub dim">
          {t.sourceNote} · 초기화까지 {formatDuration(t.resetAt - now)} ({RESET_LABEL[p]}) · 오늘 토큰 {nf.format(t.tokens)}
          {t.rateLimited > 0 && <span className="st crit"> · ⛔ 한도 초과 응답 {t.rateLimited}회</span>}
        </div>
        {p === "gemini" && (
          <div className="meter-sub">
            {editing ? (
              <span className="key-input inline">
                <input type="number" min={1} value={val} onChange={(e) => setVal(e.target.value)} placeholder="하루 요청 수" />
                <button className="btn small" onClick={() => (setLimit(p, Number(val) || undefined), setEditing(false))}>
                  저장
                </button>
              </span>
            ) : (
              <button className="link" onClick={() => setEditing(true)}>
                {userLimit ? "하루 한도 수정" : "하루 한도 입력"}
              </button>
            )}{" "}
            <a className="link" href="https://aistudio.google.com/rate-limit?timeRange=last-28-days" target="_blank" rel="noreferrer">
              AI Studio에서 실제 한도·사용량 보기 ↗
            </a>
          </div>
        )}
        {p === "groq" && t.source === "local" && (
          <div className="meter-sub">
            <a className="link" href="https://console.groq.com/settings/limits" target="_blank" rel="noreferrer">
              Groq 콘솔에서 모델별 한도 보기 ↗
            </a>
          </div>
        )}
      </div>
      <div className="meter-figure">
        {t.limit !== undefined ? (
          <>
            <b>{nf.format(t.used)}</b>
            <span className="dim"> / {nf.format(t.limit)}회</span>
            <div className={`st ${level}`}>
              {level === "crit" ? "⛔ 한도 도달" : level === "warn" ? `⚠ 남은 ${t.remaining}회` : `남은 ${nf.format(t.remaining ?? 0)}회`}
            </div>
          </>
        ) : (
          <>
            <b>{nf.format(t.used)}</b>
            <span className="dim">회 사용</span>
          </>
        )}
      </div>
    </div>
  );
}

function StackedBars({ days, providers }: { days: ReturnType<typeof dailySeries>; providers: ProviderId[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(4, ...days.map((d) => d.total));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const ticks = [0, top / 2, top];
  if (days.every((d) => d.total === 0)) return <p className="dim chart-empty">아직 기록이 없습니다. 문제를 만들면 여기에 쌓입니다.</p>;
  return (
    <div className="chart">
      <div className="chart-plot">
        {ticks.map((v) => (
          <div key={v} className="grid" style={{ bottom: `${(v / top) * 100}%` }}>
            <span>{v}</span>
          </div>
        ))}
        <div className="cols">
          {days.map((d, i) => (
            <div
              key={d.day}
              className={`col ${hover === i ? "is-hover" : ""}`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              aria-label={`${d.label} 총 ${d.total}회`}
            >
              <div className="stack" style={{ height: `${(d.total / top) * 100}%` }}>
                {providers
                  .filter((p) => d.byProvider[p] > 0)
                  .map((p) => (
                    <div key={p} className="bar-seg" style={{ flexGrow: d.byProvider[p], background: SERIES_VAR[p] }} />
                  ))}
              </div>
              {hover === i && (
                <div className={`tip ${i > days.length - 4 ? "left" : ""}`}>
                  <b>{d.label}</b> · 총 {d.total}회
                  {providers.map((p) => (
                    <div key={p}>
                      <i className="sw" style={{ background: SERIES_VAR[p] }} /> {PROVIDERS[p].name} {d.byProvider[p]}회
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="xlabels">
        {days.map((d, i) => (
          <span key={d.day}>{i % 2 === days.length % 2 || i === days.length - 1 ? d.label : ""}</span>
        ))}
      </div>
    </div>
  );
}

function niceStep(max: number): number {
  const raw = max / 2;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

function DailyTable({ days, providers }: { days: ReturnType<typeof dailySeries>; providers: ProviderId[] }) {
  return (
    <table className="tbl">
      <thead>
        <tr>
          <th>날짜</th>
          {providers.map((p) => (
            <th key={p} className="num">
              {PROVIDERS[p].name}
            </th>
          ))}
          <th className="num">합계</th>
        </tr>
      </thead>
      <tbody>
        {[...days].reverse().map((d) => (
          <tr key={d.day}>
            <td>{d.label}</td>
            {providers.map((p) => (
              <td key={p} className="num">
                {d.byProvider[p] || "–"}
              </td>
            ))}
            <td className="num">
              <b>{d.total}</b>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
