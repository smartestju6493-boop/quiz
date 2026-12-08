import { useEffect, useMemo, useState } from "react";
import { DEMO_MODE, isConfigured } from "./lib/config";
import { initAuth, reconnectDrive, signIn, signOut, useAuth } from "./lib/google";
import { deleteQuestions, loadLibrary, resetLibrary, saveQuestions, syncNow, updateQuestion, useLibrary } from "./lib/library";
import { finishOpenRouterLogin, PROVIDERS } from "./lib/providers";
import { connectProvider, getSettings, isReady, loadSettingsFor, useAISettings } from "./lib/settings";
import { ConnectPage } from "./components/ConnectPage";
import { UsagePage } from "./components/UsagePage";
import { SyncBadge } from "./components/SyncBadge";
import { loadUsageFor } from "./lib/usage";
import { seedDemoUsage } from "./lib/demo";
import { friendlyError } from "./lib/ai";
import { subjects, type Subject } from "./subjects";
import { GeneratePage } from "./components/GeneratePage";
import { LibraryPage } from "./components/LibraryPage";
import { SyllabusTree, topicKey } from "./components/SyllabusTree";

type Tab = "generate" | "library" | "syllabus" | "connect" | "usage";

export default function App() {
  const auth = useAuth();
  const lib = useLibrary();
  const [booted, setBooted] = useState(false);
  const [tab, setTab] = useState<Tab>("generate");
  const [subject, setSubject] = useState<Subject>(subjects[0]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [orKey, setOrKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const ai = useAISettings();
  const user = auth.user;
  const saved = lib.questions;

  // 시작: (1) OpenRouter 에서 돌아왔으면 코드를 키로 교환(10분 제한이라 먼저) (2) 구글 로그인 상태 복원
  useEffect(() => {
    if (!DEMO_MODE && !isConfigured) return;
    const fromOpenRouter = new URLSearchParams(location.search).has("openrouter_callback");
    (async () => {
      try {
        const k = await finishOpenRouterLogin();
        if (k) setOrKey(k);
      } catch (e) {
        setNotice(friendlyError(e));
        setTab("connect");
      }
      await initAuth(!fromOpenRouter);
      setBooted(true);
    })();
  }, []);

  useEffect(() => {
    if (user) {
      loadSettingsFor(user.uid);
      loadUsageFor(user.uid, DEMO_MODE ? seedDemoUsage : undefined);
      void loadLibrary(user.uid).then(() => {
        // Drive 에서 설정을 받아 온 뒤에도 AI 가 연결돼 있지 않으면 연결 화면으로
        if (!isReady(getSettings())) setTab("connect");
      });
      if (!isReady(getSettings())) setTab("connect");
    } else resetLibrary();
  }, [user?.uid]);

  // Drive 권한 상태가 바뀌면 다시 동기화
  useEffect(() => {
    if (user) void syncNow();
  }, [auth.driveReady]);

  useEffect(() => {
    if (user && orKey) {
      connectProvider("openrouter", orKey);
      setOrKey(null);
      setNotice("OpenRouter 연결이 완료되었습니다. 아래에서 사용할 모델을 확인하세요.");
      setTab("connect");
    }
  }, [user, orKey]);

  const countsByChapter = useMemo(() => {
    const m = new Map<string, number>();
    saved.filter((q) => q.subjectId === subject.id).forEach((q) => m.set(q.topic.chapterId, (m.get(q.topic.chapterId) || 0) + 1));
    return m;
  }, [saved, subject.id]);

  if (!DEMO_MODE && !isConfigured) return <SetupNotice />;
  if (!booted) return <div className="boot">불러오는 중…</div>;

  if (!user)
    return (
      <div className="login">
        <div className="login-card">
          <div className="logo">공</div>
          <h1>공무원 시험 문제 생성기</h1>
          <p>
            행정학 목차에서 범위를 고르면 AI가 새 문항과 해설을 만들고, 다른 모델이 검증합니다. 저장한 문제와 설정은{" "}
            <b>내 Google Drive</b>의 ‘공무원 시험 문제 생성기’ 폴더에 보관되어 어느 기기에서든 이어서 볼 수 있습니다.
          </p>
          <button className="btn google" onClick={signIn}>
            <GoogleMark /> Google 계정으로 로그인
          </button>
          {auth.driveNote && <div className="alert">{auth.driveNote}</div>}
          <p className="hint">
            {DEMO_MODE
              ? "데모 모드: 실제 로그인·AI 호출 없이 샘플로 동작합니다."
              : "Drive 권한은 이 앱이 만든 파일에만 접근합니다. 다른 파일은 보거나 바꿀 수 없습니다."}
          </p>
          <p className="legal">
            <a href="./privacy.html">개인정보처리방침</a> · <a href="./terms.html">서비스 약관</a>
          </p>
        </div>
      </div>
    );

  const savedStems = saved.filter((q) => q.subjectId === subject.id).map((q) => q.stem.slice(0, 80));

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo sm">공</span>
          <span>문제 생성기</span>
          {DEMO_MODE && <span className="tag tag-info">데모</span>}
        </div>
        <nav className="tabs">
          <button className={tab === "generate" ? "on" : ""} onClick={() => setTab("generate")}>
            문제 생성
          </button>
          <button className={tab === "library" ? "on" : ""} onClick={() => setTab("library")}>
            내 문제함 <span className="count">{saved.length}</span>
          </button>
          <button className={tab === "syllabus" ? "on" : ""} onClick={() => setTab("syllabus")}>
            출제 범위
          </button>
          <button className={tab === "usage" ? "on" : ""} onClick={() => setTab("usage")}>
            사용량
          </button>
          <button className={tab === "connect" ? "on" : ""} onClick={() => setTab("connect")}>
            AI 연결 <span className={`dot ${isReady(ai) ? "ok" : "no"}`} />
          </button>
        </nav>
        <div className="user">
          <SyncBadge status={lib.status} onReconnect={reconnectDrive} onRetry={() => void syncNow()} />
          {user.photoURL ? <img src={user.photoURL} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{user.displayName[0]}</span>}
          <span className="uname">{user.displayName}</span>
          <button className="btn ghost small" onClick={() => void signOut()}>
            로그아웃
          </button>
        </div>
      </header>

      <main className="main">
        {tab === "connect" && (
          <ConnectPage
            firstRun={!isReady(ai)}
            notice={notice}
            onDone={() => {
              setNotice("");
              setTab("generate");
            }}
          />
        )}
        {tab === "usage" && <UsagePage />}
        {tab === "generate" && (
          <GeneratePage
            subject={subject}
            onSubjectChange={(s) => {
              setSubject(s);
              setSelected(new Set());
            }}
            selected={selected}
            onSelectedChange={setSelected}
            savedStems={savedStems}
            onOpenConnect={() => setTab("connect")}
            onOpenUsage={() => setTab("usage")}
            onSave={saveQuestions}
          />
        )}
        {tab === "library" && (
          <LibraryPage
            saved={saved}
            loading={!lib.loaded}
            status={lib.status}
            onReconnect={reconnectDrive}
            onUpdate={(q, patch) => updateQuestion(q.savedId!, patch)}
            onDelete={(qs) => deleteQuestions(qs.map((q) => q.savedId!))}
          />
        )}
        {tab === "syllabus" && (
          <div className="syllabus panel">
            <div className="syllabus-head">
              <h2>{subject.name} 출제 범위</h2>
              <p className="dim">
                {subject.parts.length}개 편 · {subject.parts.reduce((n, p) => n + p.chapters.length, 0)}개 단원 ·{" "}
                {subject.parts.reduce((n, p) => n + p.chapters.reduce((m, c) => m + c.topics.length, 0), 0)}개 세부 주제. 숫자는
                단원별 저장 문항 수입니다.
              </p>
            </div>
            <SyllabusTree
              subject={subject}
              selected={selected}
              onChange={setSelected}
              counts={countsByChapter}
              onPickChapter={(chapterId) => {
                const ch = subject.parts.flatMap((p) => p.chapters).find((c) => c.id === chapterId)!;
                setSelected(new Set(ch.topics.map((t) => topicKey(ch.id, t))));
                setTab("generate");
              }}
            />
          </div>
        )}
      </main>
      <footer className="foot dim">
        {ai.gen && ai.review
          ? `출제 ${PROVIDERS[ai.gen.provider].name} ${ai.gen.model} · 검증 ${PROVIDERS[ai.review.provider].name} ${ai.review.model} · `
          : ""}
        AI가 만든 문항은 오류가 있을 수 있으니 검증 결과와 함께 확인하세요.
      </footer>
    </div>
  );
}

function SetupNotice() {
  return (
    <div className="login">
      <div className="login-card wide">
        <h1>Google 로그인 설정이 필요합니다</h1>
        <p>
          배포 설정에 Google OAuth 클라이언트 ID(<code>VITE_GOOGLE_CLIENT_ID</code>)가 없습니다. README 의 ‘배포자 설정’ 순서대로
          만든 뒤 다시 빌드하세요.
        </p>
        <p className="dim">
          설정 없이 화면만 보려면 <code>npm run demo</code> 로 실행하세요.
        </p>
      </div>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
