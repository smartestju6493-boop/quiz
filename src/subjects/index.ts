import type { Subject } from "./types";
import { publicAdministration } from "./public-administration";

/**
 * 과목 목록. 새 과목(예: 행정법)은 같은 형식의 파일을 만들고 여기에 추가한 뒤 enabled: true 로 바꾸면 된다.
 */
export const subjects: Subject[] = [
  publicAdministration,
  {
    id: "admin-law",
    name: "행정법",
    enabled: false,
    guidance: "",
    keyLaws: [],
    parts: [],
  },
];

export function getSubject(id: string): Subject | undefined {
  return subjects.find((s) => s.id === id);
}

export type { Subject, Part, Chapter, TopicRef } from "./types";
