/** 과목 → 편(part) → 장(chapter) → 세부 주제(topics) */
export interface Chapter {
  id: string;
  title: string;
  topics: string[];
}

export interface Part {
  id: string;
  title: string;
  chapters: Chapter[];
}

export interface Subject {
  id: string;
  name: string;
  enabled: boolean;
  /** 출제 시 모델에게 주는 과목별 추가 지침 */
  guidance: string;
  /** 문제 근거가 되는 주요 법령(검증 단계에서 최신성 확인 대상) */
  keyLaws: string[];
  parts: Part[];
}

export interface TopicRef {
  partId: string;
  chapterId: string;
  partTitle: string;
  chapterTitle: string;
}
