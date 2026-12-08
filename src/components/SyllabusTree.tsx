import { useState } from "react";
import type { Subject } from "../subjects";
import type { QuestionTopic } from "../lib/types";

export const topicKey = (chapterId: string, topic: string) => `${chapterId}::${topic}`;

export function topicsFromKeys(subject: Subject, keys: Set<string>): QuestionTopic[] {
  const out: QuestionTopic[] = [];
  for (const part of subject.parts)
    for (const ch of part.chapters)
      for (const t of ch.topics)
        if (keys.has(topicKey(ch.id, t)))
          out.push({ partId: part.id, partTitle: part.title, chapterId: ch.id, chapterTitle: ch.title, topic: t });
  return out;
}

interface Props {
  subject: Subject;
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  /** 읽기 전용(목차 보기)일 때 장 클릭 시 호출 */
  onPickChapter?: (chapterId: string) => void;
  counts?: Map<string, number>;
}

type Tri = "all" | "some" | "none";

export function SyllabusTree({ subject, selected, onChange, onPickChapter, counts }: Props) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(onPickChapter ? subject.parts.map((p) => p.id) : []));
  const [openCh, setOpenCh] = useState<Set<string>>(new Set());
  const readOnly = !!onPickChapter;

  const stateOf = (keys: string[]): Tri => {
    const n = keys.filter((k) => selected.has(k)).length;
    return n === 0 ? "none" : n === keys.length ? "all" : "some";
  };
  const toggleKeys = (keys: string[]) => {
    const next = new Set(selected);
    const all = keys.every((k) => next.has(k));
    keys.forEach((k) => (all ? next.delete(k) : next.add(k)));
    onChange(next);
  };
  const flip = (set: Set<string>, id: string, setter: (s: Set<string>) => void) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setter(n);
  };

  return (
    <div className="tree">
      {subject.parts.map((part) => {
        const partKeys = part.chapters.flatMap((c) => c.topics.map((t) => topicKey(c.id, t)));
        const ps = stateOf(partKeys);
        const isOpen = open.has(part.id);
        return (
          <div key={part.id} className="tree-part">
            <div className="tree-row part-row">
              <button className="caret" onClick={() => flip(open, part.id, setOpen)} aria-label="펼치기">
                {isOpen ? "▾" : "▸"}
              </button>
              {!readOnly && <TriBox state={ps} onClick={() => toggleKeys(partKeys)} />}
              <span className="part-title" onClick={() => flip(open, part.id, setOpen)}>
                {part.title}
              </span>
            </div>
            {isOpen &&
              part.chapters.map((ch) => {
                const keys = ch.topics.map((t) => topicKey(ch.id, t));
                const cs = stateOf(keys);
                const chOpen = openCh.has(ch.id) || readOnly;
                const cnt = counts?.get(ch.id);
                return (
                  <div key={ch.id} className="tree-ch">
                    <div className="tree-row">
                      {!readOnly && (
                        <button className="caret" onClick={() => flip(openCh, ch.id, setOpenCh)} aria-label="세부 주제">
                          {chOpen ? "▾" : "▸"}
                        </button>
                      )}
                      {!readOnly && <TriBox state={cs} onClick={() => toggleKeys(keys)} />}
                      <span className="ch-title" onClick={() => (readOnly ? null : toggleKeys(keys))}>
                        {ch.title}
                      </span>
                      {cnt ? <span className="count">{cnt}</span> : null}
                      {readOnly && (
                        <button className="btn ghost small push" onClick={() => onPickChapter!(ch.id)}>
                          이 단원으로 출제
                        </button>
                      )}
                    </div>
                    {chOpen && (
                      <div className="topics">
                        {ch.topics.map((t) => {
                          const k = topicKey(ch.id, t);
                          return readOnly ? (
                            <span key={k} className="topic ro">
                              {t}
                            </span>
                          ) : (
                            <button
                              key={k}
                              className={`topic ${selected.has(k) ? "on" : ""}`}
                              onClick={() => toggleKeys([k])}
                            >
                              {t}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        );
      })}
    </div>
  );
}

function TriBox({ state, onClick }: { state: Tri; onClick: () => void }) {
  return (
    <button className={`tri ${state}`} onClick={onClick} role="checkbox" aria-checked={state === "all" ? true : state === "some" ? "mixed" : false}>
      {state === "all" ? "✓" : state === "some" ? "–" : ""}
    </button>
  );
}
