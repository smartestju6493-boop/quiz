import { useEffect, useState } from "react";
import { friendlyError } from "../lib/ai";
import { CF_RELAY_URL, DEMO_MODE } from "../lib/config";
import {
  listModels,
  pickDefaults,
  PROVIDER_ORDER,
  PROVIDERS,
  startOpenRouterLogin,
  visibleModels,
  type ModelOption,
  type ProviderId,
} from "../lib/providers";
import { connectProvider, disconnectProvider, isReady, setAutoFallback, setModel, setSyncKeys, useAISettings } from "../lib/settings";

const ORDER = PROVIDER_ORDER;

const mask = (k: string) => {
  const t = k.includes(":") ? k.slice(k.indexOf(":") + 1) : k; // Cloudflare: 계정ID:토큰
  return t.length > 12 ? `${t.slice(0, 6)}…${t.slice(-4)}` : "••••";
};

interface Props {
  onDone?: () => void;
  /** 로그인 직후 처음 보는 경우 */
  firstRun?: boolean;
  notice?: string;
}

export function ConnectPage({ onDone, firstRun, notice }: Props) {
  const s = useAISettings();
  const [models, setModels] = useState<Partial<Record<ProviderId, ModelOption[]>>>({});
  const [modelErr, setModelErr] = useState<Partial<Record<ProviderId, string>>>({});
  const connected = ORDER.filter((p) => s.keys[p]);

  useEffect(() => {
    connected.forEach((p) => {
      if (models[p] || DEMO_MODE) return;
      listModels(p, s.keys[p]!)
        .then((list) => setModels((m) => ({ ...m, [p]: list })))
        .catch((e) => setModelErr((m) => ({ ...m, [p]: friendlyError(e) })));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected.join(",")]);

  // 저장된 모델이 이 키로 쓸 수 없는 모델이면(이름 변경·종료 등) 쓸 수 있는 모델로 바꾼다
  useEffect(() => {
    for (const kind of ["gen", "review"] as const) {
      const ref = s[kind];
      const list = ref ? models[ref.provider] : undefined;
      if (!ref || !list?.length || list.some((m) => m.id === ref.model)) continue;
      const picks = pickDefaults(ref.provider, list);
      setModel(kind, { provider: ref.provider, model: picks[kind] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models]);

  return (
    <div className="connect">
      <div className="connect-head">
        <h2>{firstRun ? "마지막 단계: AI 연결하기" : "AI 연결"}</h2>
        <p>
          문제를 만들고 검증할 AI를 <b>본인 계정</b>으로 연결합니다. 이 중 하나만 연결해도 됩니다. 이 사이트에는 서버가 없어서 키는
          어디로도 보내지지 않고, 사용량은 본인 계정의 무료 한도에서 차감됩니다.
        </p>
        <label className="check">
          <input type="checkbox" checked={s.syncKeys !== false} onChange={(e) => setSyncKeys(e.target.checked)} />
          다른 기기에서도 자동 연결 — 키를 내 Google Drive(이 앱 폴더의 settings.json)에도 저장
        </label>
        <p className="hint">
          끄면 키는 이 브라우저에만 남고, 다른 기기에서는 다시 연결해야 합니다. 공용 컴퓨터에서는 사용 후 로그아웃하고 연결을 해제하세요.
        </p>
      </div>
      {notice && <div className="status">{notice}</div>}

      <div className="provider-grid">
        {ORDER.map((p) => (
          <ProviderCard key={p} id={p} apiKey={s.keys[p]} recommended={p === "gemini"} onModels={(list) => setModels((m) => ({ ...m, [p]: list }))} />
        ))}
      </div>

      {connected.length > 0 && (
        <section className="panel model-pick">
          <h3>사용할 모델</h3>
          <div className="model-row">
            <ModelSelect
              label="출제 모델"
              hint="문제와 해설을 만듭니다."
              value={s.gen}
              connected={connected}
              models={models}
              errors={modelErr}
              onChange={(ref) => setModel("gen", ref)}
            />
            <ModelSelect
              label="검증 모델"
              hint="정답을 가리고 풀어 본 뒤 검수합니다. 출제와 다른 모델(가능하면 다른 회사)을 쓰면 더 독립적으로 검증됩니다."
              value={s.review}
              connected={connected}
              models={models}
              errors={modelErr}
              onChange={(ref) => setModel("review", ref)}
            />
          </div>
          <label className="check">
            <input type="checkbox" checked={s.autoFallback !== false} onChange={(e) => setAutoFallback(e.target.checked)} />
            한도 초과 시 다른 모델·AI로 자동 전환
          </label>
          <p className="hint">
            분당 한도는 잠시 기다렸다 다시 시도하고, 하루 한도에 걸리면 같은 AI의 다른 모델 → 연결된 다른 AI 순서로 이어서 처리합니다.
            {connected.length < 2 && " AI를 두 곳 이상 연결해 두면 더 오래 쓸 수 있습니다(예: 출제 Gemini, 검증 Groq)."}
          </p>
          {s.review && !PROVIDERS[s.review.provider].supportsSearch && (
            <p className="hint">Google 검색으로 법령을 확인하는 기능은 검증 모델이 Gemini 일 때만 동작합니다.</p>
          )}
          {onDone && (
            <button className="btn primary" onClick={onDone} disabled={!isReady(s)}>
              문제 만들러 가기
            </button>
          )}
        </section>
      )}
    </div>
  );
}

const STEP2: Record<ProviderId, string> = {
  gemini: "‘API 키 만들기(Create API key)’를 누르고 만들어진 키를 복사합니다. ‘AQ.’로 시작해도 정상입니다.",
  openrouter: "‘Create Key’를 누르고 만들어진 키를 복사합니다.",
  groq: "‘Create API Key’를 누르고 만들어진 키를 복사합니다.",
  mistral: "‘Create new key’를 누르고 만들어진 키를 복사합니다(만든 직후에만 보입니다).",
  cloudflare: "‘토큰 생성 › Workers AI’ 템플릿으로 토큰을 만들고, 대시보드 오른쪽의 ‘계정 ID’도 복사합니다.",
};

function ProviderCard({
  id,
  apiKey,
  recommended,
  onModels,
}: {
  id: ProviderId;
  apiKey?: string;
  recommended?: boolean;
  onModels: (list: ModelOption[]) => void;
}) {
  const info = PROVIDERS[id];
  const [input, setInput] = useState("");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [manual, setManual] = useState(id !== "openrouter");

  const noRelay = id === "cloudflare" && !CF_RELAY_URL && !DEMO_MODE;

  async function connect(raw: string) {
    // 키 앞글자 형식은 검사하지 않는다(Gemini 새 키는 ‘AQ.’로 시작하는 등 형식이 바뀔 수 있음). 실제 확인은 서버 응답으로 한다.
    let key = raw.trim().replace(/^["'\s]+|["'\s]+$/g, "");
    setErr("");
    if (!key) return setErr(id === "cloudflare" ? "API 토큰을 붙여넣어 주세요." : "키를 붙여넣어 주세요.");
    if (/\s/.test(key)) return setErr("키 중간에 공백이나 줄바꿈이 섞여 있습니다. 키만 다시 복사해 주세요.");
    if (id === "cloudflare") {
      const acc = account.trim();
      if (!/^[0-9a-f]{32}$/i.test(acc) && !DEMO_MODE) return setErr("계정 ID(32자리 영문·숫자)를 먼저 넣어 주세요.");
      key = `${acc}:${key}`;
    }
    setBusy(true);
    try {
      let picks: { gen: string; review: string } | undefined;
      if (!DEMO_MODE) {
        const list = await listModels(id, key);
        onModels(list);
        picks = pickDefaults(id, list);
      }
      connectProvider(id, key, picks);
      setInput("");
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function pasteAndConnect() {
    try {
      const text = await navigator.clipboard.readText();
      setInput(text);
      if (text.trim()) await connect(text);
    } catch {
      setErr("클립보드를 읽을 수 없습니다. 입력란에 직접 붙여넣어(Ctrl+V / ⌘V) 주세요.");
    }
  }

  return (
    <article className={`provider ${apiKey ? "is-on" : ""}`}>
      <header>
        <h3>
          {info.name} {recommended && <span className="tag tag-info">추천</span>}
        </h3>
        {apiKey ? <span className="badge pass">연결됨</span> : <span className="badge none">미연결</span>}
      </header>
      <p className="dim">{info.tagline}</p>

      {apiKey ? (
        <div className="connected-row">
          <code>{mask(apiKey)}</code>
          <button className="btn ghost small" onClick={() => disconnectProvider(id)}>
            연결 해제
          </button>
        </div>
      ) : (
        <>
          {id === "openrouter" && (
            <div className="oauth">
              <button className="btn primary block" onClick={() => (DEMO_MODE ? connectProvider(id, "demo") : startOpenRouterLogin())}>
                OpenRouter로 연결하기
              </button>
              <p className="hint">{info.signupNote}</p>
              {!manual && (
                <button className="link" onClick={() => setManual(true)}>
                  키를 직접 입력할게요
                </button>
              )}
            </div>
          )}
          {noRelay && (
            <div className="alert">
              이 사이트에는 아직 Cloudflare 중계 서버가 설정되지 않았습니다. Cloudflare 는 브라우저에서 직접 부르는 것을 막아 두어서, 배포자가
              중계 Worker 를 한 번 올려야 쓸 수 있습니다(README의 ‘Cloudflare 중계’ 참고).
            </div>
          )}
          {manual && !noRelay && (
            <ol className="steps">
              <li>
                <a className="btn ghost small" href={info.keyPage} target="_blank" rel="noreferrer">
                  {info.keyPageLabel}
                </a>
                {id !== "openrouter" && <span className="dim"> {info.signupNote}</span>}
              </li>
              <li>{STEP2[id]}</li>
              <li>
                {id === "cloudflare" && (
                  <input
                    className="account-input"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="계정 ID (32자리)"
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  />
                )}
                <div className="key-input">
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={info.keyHint}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && connect(input)}
                  />
                  <button className="btn ghost small" onClick={pasteAndConnect} disabled={busy}>
                    붙여넣기
                  </button>
                  <button className="btn small" onClick={() => connect(input)} disabled={busy}>
                    {busy ? "확인 중…" : "연결"}
                  </button>
                </div>
              </li>
            </ol>
          )}
          {err && <div className="alert">{err}</div>}
        </>
      )}
    </article>
  );
}

function ModelSelect(p: {
  label: string;
  hint: string;
  value?: { provider: ProviderId; model: string };
  connected: ProviderId[];
  models: Partial<Record<ProviderId, ModelOption[]>>;
  errors: Partial<Record<ProviderId, string>>;
  onChange: (ref: { provider: ProviderId; model: string }) => void;
}) {
  const [custom, setCustom] = useState(false);
  const cur = p.value ? `${p.value.provider}|${p.value.model}` : "";
  return (
    <div className="field">
      <label>{p.label}</label>
      {!custom ? (
        <select
          value={cur}
          onChange={(e) => {
            if (e.target.value === "__custom") return setCustom(true);
            const [provider, ...rest] = e.target.value.split("|");
            p.onChange({ provider: provider as ProviderId, model: rest.join("|") });
          }}
        >
          {p.connected.map((prov) => {
            const rec = visibleModels(prov, p.models[prov]);
            const cur = p.value?.provider === prov && !rec.some((m) => m.id === p.value!.model) ? p.value.model : "";
            return (
              <optgroup key={prov} label={PROVIDERS[prov].name}>
                {rec.map((m) => (
                  <option key={m.id} value={`${prov}|${m.id}`}>
                    {m.label} — {m.note}
                  </option>
                ))}
                {cur && <option value={`${prov}|${cur}`}>{cur} (직접 입력)</option>}
              </optgroup>
            );
          })}
          <option value="__custom">다른 모델 ID 직접 입력…</option>
        </select>
      ) : (
        <CustomModel connected={p.connected} onDone={(ref) => (p.onChange(ref), setCustom(false))} onCancel={() => setCustom(false)} />
      )}
      <p className="hint">{p.hint}</p>
      {p.connected.map((prov) => p.errors[prov] && <p key={prov} className="hint">모델 목록을 불러오지 못했습니다: {p.errors[prov]}</p>)}
    </div>
  );
}

function CustomModel({
  connected,
  onDone,
  onCancel,
}: {
  connected: ProviderId[];
  onDone: (r: { provider: ProviderId; model: string }) => void;
  onCancel: () => void;
}) {
  const [prov, setProv] = useState<ProviderId>(connected[0]);
  const [id, setId] = useState("");
  return (
    <div className="key-input">
      <select value={prov} onChange={(e) => setProv(e.target.value as ProviderId)}>
        {connected.map((c) => (
          <option key={c} value={c}>
            {PROVIDERS[c].name}
          </option>
        ))}
      </select>
      <input placeholder="모델 ID" value={id} onChange={(e) => setId(e.target.value)} />
      <button className="btn small" disabled={!id.trim()} onClick={() => onDone({ provider: prov, model: id.trim() })}>
        적용
      </button>
      <button className="btn ghost small" onClick={onCancel}>
        취소
      </button>
    </div>
  );
}
