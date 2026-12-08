export type Difficulty = "9급 기본" | "9급 심화" | "7급";

export type QuestionFormat =
  | "옳지 않은 것"
  | "옳은 것"
  | "보기 조합형"
  | "사례 적용형"
  | "연결·빈칸형";

export const ALL_FORMATS: QuestionFormat[] = [
  "옳지 않은 것",
  "옳은 것",
  "보기 조합형",
  "사례 적용형",
  "연결·빈칸형",
];

export const DIFFICULTIES: Difficulty[] = ["9급 기본", "9급 심화", "7급"];

export interface QuestionTopic {
  partId: string;
  partTitle: string;
  chapterId: string;
  chapterTitle: string;
  topic: string;
}

/** 모델이 만들어 내는 문항 본문 */
export interface QuestionCore {
  stem: string;
  /** 보기 조합형의 ㄱ·ㄴ·ㄷ·ㄹ 지문 (없으면 빈 배열) */
  boxItems: string[];
  /** 4개 선지 (번호 없이) */
  options: string[];
  /** 정답 번호 1~4 */
  answer: number;
  /** 정답 해설 */
  explanation: string;
  /** 선지별 해설 (options 와 같은 순서) */
  optionNotes: string[];
  keyConcepts: string[];
  /** 관련 법령·학자 등 근거 (확실한 경우만) */
  basis: string;
}

export type VerifyStatus = "pass" | "revise" | "reject" | "error";

export interface Verification {
  status: VerifyStatus;
  checks: {
    singleAnswer: boolean;
    factual: boolean;
    explanationConsistent: boolean;
    inScope: boolean;
    clearWording: boolean;
  };
  issues: string[];
  blind?: {
    answer: number | null;
    flag: "ok" | "multiple" | "none";
    reason: string;
    matches: boolean;
  };
  /** 검토 모델이 제안한 수정안 */
  revised?: QuestionCore;
  sources: { title: string; uri: string }[];
  model: string;
  checkedAt: number;
}

export interface Question extends QuestionCore {
  /** 화면/저장용 ID */
  id: string;
  subjectId: string;
  subjectName: string;
  topic: QuestionTopic;
  difficulty: Difficulty;
  format: QuestionFormat;
  model: string;
  createdAt: number;
  verification?: Verification;
  /** 수정안을 적용했는지 */
  revisedApplied?: boolean;
  /** 저장 후 사용자가 직접 확인 표시 */
  userChecked?: boolean;
  memo?: string;
  /** 문제함 ID (저장된 경우) */
  savedId?: string;
  /** 문제함에서 마지막으로 바뀐 시각(동기화 병합용) */
  updatedAt?: number;
}

export interface AppUser {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
}
