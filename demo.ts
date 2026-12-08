/**
 * 데모 모드 전용: Firebase/Gemini 없이 화면 흐름을 확인하기 위한 고정 샘플.
 * 실제 사용 시에는 호출되지 않는다.
 */
import type { Subject } from "../subjects";
import type { PlanItem } from "./prompts";
import type { Difficulty, Question, QuestionCore, Verification } from "./types";
import { getSettings } from "./settings";
import { recordUsage, type Purpose } from "./usage";

function fakeUsage(kind: Purpose, n: number) {
  const s = getSettings();
  const ref = kind === "gen" ? s.gen : s.review;
  if (!ref) return;
  for (let i = 0; i < n; i++)
    recordUsage({ t: Date.now(), p: ref.provider, m: ref.model, k: kind, i: 2400, o: kind === "gen" ? 5200 : 1400, s: 200 });
}

/** 데모용: 지난 2주 사용 기록 예시 */
export function seedDemoUsage() {
  const now = Date.now();
  const models: [Purpose, "gemini" | "openrouter" | "groq", string][] = [
    ["gen", "gemini", "gemini-3.8-flash"],
    ["blind", "gemini", "gemini-4-hydrogen"],
    ["review", "gemini", "gemini-4-hydrogen"],
    ["gen", "openrouter", "google/gemma-4-31b-it:free"],
    ["review", "groq", "openai/gpt-oss-120b"],
  ];
  for (let d = 13; d >= 1; d--) {
    const n = Math.round(4 + 10 * Math.abs(Math.sin(d * 1.7)));
    for (let i = 0; i < n; i++) {
      const [k, p, m] = models[(d + i) % (d % 3 === 0 ? 5 : 3)];
      recordUsage({ t: now - d * 86400_000 + i * 600_000, p, m, k, i: 2300, o: 3000, s: i === 7 && d === 4 ? 429 : 200 });
    }
  }
}

const SAMPLES: (QuestionCore & { chapter: string; part: string; topic: string })[] = [
  {
    part: "제2편 정책론",
    chapter: "정책결정모형",
    topic: "합리모형과 만족모형",
    stem: "정책결정모형에 대한 설명으로 옳지 않은 것은?",
    boxItems: [],
    options: [
      "점증모형은 기존 정책을 토대로 한계적 수정을 가하는 방식으로 결정이 이루어진다고 본다.",
      "혼합탐사모형은 에치오니(Etzioni)가 합리모형과 점증모형을 절충하여 제시하였다.",
      "쓰레기통모형은 문제, 해결책, 참여자, 선택기회의 흐름이 우연히 결합할 때 결정이 이루어진다고 본다.",
      "만족모형은 드로어(Dror)가 제시한 모형으로, 직관·판단 등 초합리성의 역할을 강조한다.",
    ],
    answer: 4,
    explanation:
      "만족모형은 사이먼(Simon)과 마치(March)가 제시한 모형으로, 인간의 제한된 합리성을 전제로 최적이 아닌 만족할 만한 대안을 선택한다고 본다. 초합리성(직관·판단·창의)을 강조한 것은 드로어의 최적모형이다.",
    optionNotes: [
      "옳다. 린드블롬과 윌다브스키 등의 점증모형 설명이다.",
      "옳다. 근본적 결정은 합리모형, 세부적 결정은 점증모형으로 하는 혼합탐사모형이다.",
      "옳다. 코헨·마치·올슨의 쓰레기통모형은 조직화된 무정부 상태에서의 결정을 설명한다.",
      "틀리다. 만족모형은 사이먼과 마치의 모형이며, 초합리성 강조는 드로어의 최적모형이다.",
    ],
    keyConcepts: ["만족모형", "최적모형", "혼합탐사모형", "쓰레기통모형"],
    basis: "사이먼·마치(만족모형), 드로어(최적모형), 에치오니(혼합탐사모형)",
  },
  {
    part: "제4편 인사행정론",
    chapter: "공무원의 권리·의무·신분보장",
    topic: "징계의 종류(파면·해임·강등·정직·감봉·견책)와 효력",
    stem: "「공무원 징계령」상 경징계에 해당하는 것은?",
    boxItems: [],
    options: ["해임", "강등", "정직", "감봉"],
    answer: 4,
    explanation:
      "「공무원 징계령」은 파면·해임·강등·정직을 중징계로, 감봉·견책을 경징계로 구분한다. 따라서 보기 중 경징계는 감봉이다.",
    optionNotes: [
      "중징계이다. 공무원 관계를 배제하는 배제징계에 해당한다.",
      "중징계이다. 1계급 아래로 직급을 내리는 교정징계이다.",
      "중징계이다. 1개월 이상 3개월 이하 기간 동안 직무에 종사하지 못한다.",
      "경징계이다. 정답.",
    ],
    keyConcepts: ["중징계", "경징계", "교정징계", "배제징계"],
    basis: "국가공무원법, 공무원 징계령",
  },
  {
    part: "제7편 지방행정론",
    chapter: "지방재정",
    topic: "지방교부세(보통·특별·부동산·소방안전교부세)",
    stem: "현행 「지방교부세법」상 지방교부세의 종류에 해당하지 않는 것은?",
    boxItems: [],
    options: ["보통교부세", "특별교부세", "분권교부세", "소방안전교부세"],
    answer: 3,
    explanation:
      "현행 지방교부세는 보통교부세, 특별교부세, 부동산교부세, 소방안전교부세의 네 종류이다. 분권교부세는 한시적으로 운영되다가 폐지되어 보통교부세로 통합되었다.",
    optionNotes: [
      "해당한다. 지방자치단체의 기준재정수요와 기준재정수입의 차이를 보전한다.",
      "해당한다. 특별한 재정수요 등에 대응한다.",
      "해당하지 않는다. 폐지되어 보통교부세로 통합되었다.",
      "해당한다. 소방 인력 운용과 안전시설 확충 등에 사용된다.",
    ],
    keyConcepts: ["지방교부세", "의존재원", "분권교부세 폐지"],
    basis: "지방교부세법",
  },
  {
    part: "제2편 정책론",
    chapter: "정책학의 기초와 정책유형",
    topic: "로위의 정책유형(분배·재분배·규제·구성)",
    stem: "로위(Lowi)의 정책유형 중 재분배정책의 사례로 가장 적절한 것은?",
    boxItems: [],
    options: ["누진소득세 제도", "영세민 임대주택 공급", "국공립 박물관 건립", "택시 사업 면허제"],
    answer: 1,
    explanation: "누진소득세는 고소득층에서 저소득층으로 소득을 이전하는 대표적 재분배정책이다.",
    optionNotes: ["재분배정책이다.", "분배정책이다.", "분배정책이다.", "규제정책이다."],
    keyConcepts: ["로위의 정책유형", "재분배정책"],
    basis: "로위(Lowi)의 정책유형론",
  },
];

export async function demoGenerate(subject: Subject, plan: PlanItem[], difficulty: Difficulty): Promise<Question[]> {
  await new Promise((r) => setTimeout(r, 900));
  fakeUsage("gen", Math.ceil(plan.length / 8));
  return plan.map((p, i) => {
    const s = SAMPLES[i % SAMPLES.length];
    const { part, chapter, topic, ...core } = s;
    return {
      ...core,
      id: Math.random().toString(36).slice(2),
      subjectId: subject.id,
      subjectName: subject.name,
      topic: { ...p.topic, partTitle: part, chapterTitle: chapter, topic },
      difficulty,
      format: i % SAMPLES.length === 3 ? "사례 적용형" : "옳지 않은 것",
      model: "demo",
      createdAt: Date.now() + i,
    } as Question;
  });
}

export async function demoVerify(qs: Question[]): Promise<Question[]> {
  await new Promise((r) => setTimeout(r, 900));
  fakeUsage("blind", Math.ceil(qs.length / 8));
  fakeUsage("review", Math.ceil(qs.length / 8));
  return qs.map((q) => {
    const flawed = q.stem.startsWith("로위");
    const v: Verification = flawed
      ? {
          status: "revise",
          checks: { singleAnswer: false, factual: false, explanationConsistent: true, inScope: true, clearWording: true },
          issues: [
            "블라인드 풀이 불일치: 복수 정답 가능성 — ②의 영세민 임대주택 공급도 저소득층 대상 소득 이전 성격이 강해 재분배정책으로 분류되는 것이 일반적이다.",
            "② 선지 해설('분배정책이다')이 통설과 다르다. 영세민 대상 임대주택은 재분배정책 사례로 소개된다.",
          ],
          blind: { answer: 0, flag: "multiple", reason: "①과 ② 모두 재분배정책으로 볼 수 있음", matches: false },
          revised: {
            stem: "로위(Lowi)의 정책유형 중 재분배정책의 사례로 가장 적절한 것은?",
            boxItems: [],
            options: ["누진소득세 제도", "고속도로 건설", "국공립 박물관 건립", "택시 사업 면허제"],
            answer: 1,
            explanation: "누진소득세는 고소득층에서 저소득층으로 소득을 이전하는 대표적 재분배정책이다.",
            optionNotes: [
              "재분배정책이다.",
              "분배정책이다(사회간접자본 제공).",
              "분배정책이다(공공서비스 제공).",
              "규제정책이다(경쟁적 규제).",
            ],
            keyConcepts: ["로위의 정책유형", "재분배정책", "분배정책"],
            basis: "로위(Lowi)의 정책유형론",
          },
          sources: [],
          model: "demo",
          checkedAt: Date.now(),
        }
      : {
          status: "pass",
          checks: { singleAnswer: true, factual: true, explanationConsistent: true, inScope: true, clearWording: true },
          issues: [],
          blind: { answer: q.answer, flag: "ok", reason: "출제자 정답과 일치", matches: true },
          sources: [],
          model: "demo",
          checkedAt: Date.now(),
        };
    return { ...q, verification: v };
  });
}
