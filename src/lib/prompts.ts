import type { Subject } from "../subjects";
import type { Difficulty, Question, QuestionCore, QuestionFormat, QuestionTopic } from "./types";

export interface PlanItem {
  index: number;
  topic: QuestionTopic;
  format: QuestionFormat;
  /** 정답 번호를 미리 정해 정답 위치가 한쪽에 몰리지 않게 한다 */
  targetAnswer: number;
}

const FORMAT_GUIDE: Record<QuestionFormat, string> = {
  "옳지 않은 것":
    "발문 예: '~에 대한 설명으로 옳지 않은 것은?' 선지 4개 중 정확히 1개만 틀린 진술이고 나머지 3개는 명백히 옳은 진술이어야 한다.",
  "옳은 것":
    "발문 예: '~에 대한 설명으로 옳은 것은?' 선지 4개 중 정확히 1개만 옳은 진술이고 나머지 3개는 명백히 틀린 진술이어야 한다.",
  "보기 조합형":
    "boxItems 에 ㄱ~ㄹ(3~4개) 진술을 넣고(기호 없이 내용만), 발문은 '옳은 것만을 모두 고르면?' 등으로 한다. options 는 'ㄱ, ㄴ' 처럼 기호 조합으로 쓴다. 정확히 하나의 조합만 정답이 되도록 각 진술의 옳고 그름을 명확히 한다.",
  "사례 적용형":
    "짧은 가상 사례(행정 현장·정책 상황)를 발문에 제시하고, 그 사례에 가장 잘 들어맞는 이론·모형·제도를 고르게 한다. 실존 인물·기관을 비방하는 내용은 쓰지 않는다.",
  "연결·빈칸형":
    "학자-이론, 개념-특징 등을 짝짓거나 빈칸(㉠, ㉡)에 들어갈 말을 고르는 문항. 빈칸은 발문 또는 boxItems 에 넣고 options 는 조합으로 쓴다.",
};

const DIFFICULTY_GUIDE: Record<Difficulty, string> = {
  "9급 기본": "핵심 개념과 대표 학자·제도를 정확히 아는지 묻는 수준. 함정은 1개 정도의 개념 혼동.",
  "9급 심화": "유사 개념 간 비교, 예외 규정, 세부 특징까지 구별해야 하는 수준.",
  "7급": "여러 이론의 논리 구조 비교, 제도의 세부 요건, 사례 적용까지 요구하는 수준.",
};

export const CIRCLED = ["①", "②", "③", "④"];

export function generationSystemPrompt(subject: Subject): string {
  return `당신은 대한민국 공무원 공개경쟁채용시험(국가직·지방직 9급, 7급) '${subject.name}' 과목의 숙련된 출제위원입니다.

[출제 원칙]
1. 모든 문항은 4지선다이며 정답은 반드시 하나뿐이어야 한다. 복수 정답이나 정답 없음이 생길 여지를 없앤다.
2. 기출문제를 그대로 베끼지 말고, 같은 개념을 새로운 진술로 묻는 '새 문항'을 만든다.
3. 오답 선지는 수험생이 실제로 헷갈리는 지점(학자 바꿔치기, 개념 뒤집기, 요건 누락, 상위·하위 개념 혼동 등)으로 만든다. 누가 봐도 터무니없는 선지는 쓰지 않는다.
4. 학설 대립이 있는 내용은 통설·다수설 기준으로만 정·오를 판단할 수 있게 쓴다. 확신할 수 없는 세부 수치·조문 번호는 쓰지 않는다.
5. 법령 관련 내용은 현행 법령 기준으로 하며, basis 에 관련 법령명(확실할 때만 조문)이나 학자·이론명을 적는다.
6. 선지에는 번호(①②③④)를 붙이지 말고 내용만 쓴다. boxItems 에도 ㄱ·ㄴ 기호를 붙이지 말고 내용만 쓴다(화면에서 자동으로 붙임).
7. explanation 은 '정답이 왜 정답인지'를 핵심 개념과 함께 3~6문장으로 설명한다.
8. optionNotes 에는 선지 순서대로 각 선지가 옳은지/틀린지와 그 이유를 1~2문장으로 쓴다. 틀린 선지는 무엇이 틀렸고 바르게 고치면 어떻게 되는지 쓴다.
9. 지정된 정답 번호(targetAnswer)에 정답이 오도록 선지를 배치한다.
10. 모든 내용은 한국어로 쓴다.

[과목별 지침]
${subject.guidance}`;
}

export function generationUserPrompt(
  plan: PlanItem[],
  difficulty: Difficulty,
  avoidStems: string[],
  extraRequest: string,
): string {
  const lines = plan.map(
    (p) =>
      `- 문항 index ${p.index}: [${p.topic.partTitle} > ${p.topic.chapterTitle}] 주제: ${p.topic.topic} / 유형: ${p.format} / targetAnswer: ${p.targetAnswer}`,
  );
  const formats = [...new Set(plan.map((p) => p.format))]
    .map((f) => `- ${f}: ${FORMAT_GUIDE[f]}`)
    .join("\n");
  return `다음 출제 계획에 따라 문항 ${plan.length}개를 만들어 JSON 으로 출력하라.

[난이도] ${difficulty} — ${DIFFICULTY_GUIDE[difficulty]}

[유형별 작성 요령]
${formats}

[출제 계획]
${lines.join("\n")}
${
  avoidStems.length
    ? `\n[중복 회피] 아래는 이미 만든 문항의 발문/핵심입니다. 같은 내용을 반복하지 마세요.\n${avoidStems
        .slice(0, 40)
        .map((s) => `- ${s}`)
        .join("\n")}\n`
    : ""
}${extraRequest.trim() ? `\n[추가 요청]\n${extraRequest.trim()}\n` : ""}
각 문항의 index 는 출제 계획의 index 와 같게 한다.`;
}

export const generationSchema = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          stem: { type: "string", description: "발문(필요하면 사례·빈칸 포함)" },
          boxItems: { type: "array", items: { type: "string" }, description: "보기(ㄱ~ㄹ) 내용. 없으면 빈 배열" },
          options: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
          answer: { type: "integer", minimum: 1, maximum: 4 },
          explanation: { type: "string" },
          optionNotes: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
          keyConcepts: { type: "array", items: { type: "string" } },
          basis: { type: "string" },
        },
        required: ["index", "stem", "boxItems", "options", "answer", "explanation", "optionNotes", "keyConcepts", "basis"],
      },
    },
  },
  required: ["questions"],
};

/** 문제를 사람이 읽는 형태로 직렬화(검증 모델 입력용) */
export function renderQuestion(q: QuestionCore, i: number, withKey: boolean, q2?: Question): string {
  const box = q.boxItems.length
    ? "\n<보기>\n" + q.boxItems.map((b, k) => `${"ㄱㄴㄷㄹㅁㅂ"[k]}. ${b}`).join("\n")
    : "";
  const opts = q.options.map((o, k) => `${CIRCLED[k]} ${o}`).join("\n");
  const meta = q2 ? `\n(출제범위: ${q2.topic.partTitle} > ${q2.topic.chapterTitle} > ${q2.topic.topic})` : "";
  const key = withKey
    ? `\n[출제자 정답] ${CIRCLED[q.answer - 1] ?? q.answer}\n[출제자 해설] ${q.explanation}\n[선지별 해설]\n${q.optionNotes
        .map((n, k) => `${CIRCLED[k]} ${n}`)
        .join("\n")}\n[근거] ${q.basis}`
    : "";
  return `### 문항 index ${i}${meta}\n${q.stem}${box}\n${opts}${key}`;
}

export function blindSystemPrompt(subjectName: string): string {
  return `당신은 공무원 시험 '${subjectName}' 과목 고득점 합격자이자 강사입니다. 정답을 모르는 상태에서 각 문항을 직접 풀어 보십시오.
- 가장 타당한 정답 번호(1~4)를 고르십시오.
- 둘 이상의 선지가 정답으로 볼 여지가 있으면 flag 를 "multiple", 정답이 없으면 "none", 정상이면 "ok" 로 하십시오.
- reason 에는 판단 근거를 한두 문장으로 쓰십시오.`;
}

export const blindSchema = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          answer: { type: "integer", minimum: 0, maximum: 4, description: "판단한 정답 번호. 판단 불가 시 0" },
          flag: { type: "string", enum: ["ok", "multiple", "none"] },
          reason: { type: "string" },
        },
        required: ["index", "answer", "flag", "reason"],
      },
    },
  },
  required: ["results"],
};

export function reviewSystemPrompt(subject: Subject, useSearch: boolean, quick = false): string {
  return `당신은 공무원 시험 '${subject.name}' 과목의 독립 검토위원입니다. 다른 출제위원이 만든 문항을 엄격하게 검수합니다.

[검수 항목]
1. singleAnswer: 정답이 정확히 하나인가? (복수정답·정답없음 여지가 없는가)
2. factual: 발문·선지·해설의 사실관계(학자, 이론, 연도, 법령 내용)가 정확하고 현행 법령에 맞는가?
3. explanationConsistent: 출제자 정답·해설·선지별 해설이 서로, 그리고 선지 내용과 일치하는가?
4. inScope: 표시된 출제범위와 공무원 시험 수준에 맞는가?
5. clearWording: 표현이 모호하거나 이중부정 등으로 오해될 소지가 없는가?

[판정]
- pass: 모든 항목 문제 없음.
- revise: 고치면 쓸 수 있음. 반드시 revised 에 수정된 문항 전체(stem, boxItems, options, answer, explanation, optionNotes, keyConcepts, basis)를 넣는다.
- reject: 근본적으로 잘못되어 폐기해야 함.
확신할 수 없는 사실관계는 pass 로 넘기지 말고 issues 에 '확인 필요' 사유를 적고 revise 로 판정한다.
issues 는 구체적으로(어느 선지의 어느 부분이 왜 문제인지) 한국어로 쓴다.${
  quick
    ? `

[간단 검증 절차] 입력은 [1부 문제]와 [2부 출제자 정답·해설]로 나뉜다.
먼저 [1부]만 보고 각 문항을 스스로 풀어 blindAnswer(1~4, 판단 불가면 0), blindFlag(ok|multiple|none), blindReason(한두 문장)을 정한 뒤,
[2부]와 대조해 위 검수 항목을 판정하라. blindAnswer 가 출제자 정답과 다르면 그 이유를 issues 에 쓴다.`
    : ""
}
${
  useSearch
    ? `\n법령·제도·수치 관련 내용은 Google 검색으로 현행 여부를 확인하라(국가법령정보센터 law.go.kr 등 공식 출처 우선).
주요 관련 법령: ${subject.keyLaws.join(", ")}

[출력 형식] 아래 JSON 하나만 \`\`\`json 코드블록으로 출력하라. 다른 설명은 쓰지 마라.
{"reviews":[{"index":0,${quick ? '"blindAnswer":1,"blindFlag":"ok","blindReason":"...",' : ""}"status":"pass|revise|reject","checks":{"singleAnswer":true,"factual":true,"explanationConsistent":true,"inScope":true,"clearWording":true},"issues":["..."],"revised":null}]}`
    : ""
}`;
}

const coreSchema = {
  type: "object",
  properties: {
    stem: { type: "string" },
    boxItems: { type: "array", items: { type: "string" } },
    options: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
    answer: { type: "integer", minimum: 1, maximum: 4 },
    explanation: { type: "string" },
    optionNotes: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 },
    keyConcepts: { type: "array", items: { type: "string" } },
    basis: { type: "string" },
  },
  required: ["stem", "boxItems", "options", "answer", "explanation", "optionNotes", "keyConcepts", "basis"],
};

/** 간단 검증용: 검수 항목 + 스스로 푼 답 */
export function quickReviewSchema() {
  const base = JSON.parse(JSON.stringify(reviewSchema));
  const item = base.properties.reviews.items;
  item.properties.blindAnswer = { type: "integer", minimum: 0, maximum: 4 };
  item.properties.blindFlag = { type: "string", enum: ["ok", "multiple", "none"] };
  item.properties.blindReason = { type: "string" };
  item.required = [...item.required, "blindAnswer", "blindFlag", "blindReason"];
  return base;
}

export const reviewSchema = {
  type: "object",
  properties: {
    reviews: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          status: { type: "string", enum: ["pass", "revise", "reject"] },
          checks: {
            type: "object",
            properties: {
              singleAnswer: { type: "boolean" },
              factual: { type: "boolean" },
              explanationConsistent: { type: "boolean" },
              inScope: { type: "boolean" },
              clearWording: { type: "boolean" },
            },
            required: ["singleAnswer", "factual", "explanationConsistent", "inScope", "clearWording"],
          },
          issues: { type: "array", items: { type: "string" } },
          revised: { anyOf: [coreSchema, { type: "null" }] },
        },
        required: ["index", "status", "checks", "issues"],
      },
    },
  },
  required: ["reviews"],
};
