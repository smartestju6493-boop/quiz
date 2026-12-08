import { CIRCLED } from "./prompts";
import type { Question } from "./types";

const STATUS_LABEL = { pass: "검증 통과", revise: "수정 필요", reject: "폐기 권고", error: "검증 오류" } as const;

export function toMarkdown(qs: Question[], title: string): string {
  const head = `# ${title}\n\n총 ${qs.length}문항 · ${new Date().toLocaleString("ko-KR")}\n`;
  const body = qs
    .map((q, i) => {
      const box = q.boxItems.length
        ? "\n> **<보기>**\n" + q.boxItems.map((b, k) => `> ${"ㄱㄴㄷㄹㅁㅂ"[k]}. ${b}`).join("\n") + "\n"
        : "";
      return `## ${i + 1}. ${q.stem}
<sub>${q.topic.partTitle} › ${q.topic.chapterTitle} › ${q.topic.topic} · ${q.difficulty} · ${q.format}${
        q.verification ? ` · ${STATUS_LABEL[q.verification.status]}` : ""
      }</sub>
${box}
${q.options.map((o, k) => `${CIRCLED[k]} ${o}`).join("  \n")}`;
    })
    .join("\n\n---\n\n");
  const answers = qs
    .map(
      (q, i) => `### ${i + 1}번 정답 ${CIRCLED[q.answer - 1]}
${q.explanation}

${q.optionNotes.map((n, k) => `- ${CIRCLED[k]} ${n}`).join("\n")}
${q.basis ? `\n근거: ${q.basis}` : ""}`,
    )
    .join("\n\n");
  return `${head}\n${body}\n\n---\n\n# 정답 및 해설\n\n${answers}\n`;
}

export function download(filename: string, text: string, type = "text/markdown;charset=utf-8") {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
