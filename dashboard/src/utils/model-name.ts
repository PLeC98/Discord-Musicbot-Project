// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AI 모델의 표시 이름에서 앞에 붙은 서비스 이름을 뗀다("OpenAI GPT-4" → "GPT-4", "Vertex AI - Gemini 3 Flash" → "Gemini 3 Flash").
// 모델 ID에 없는 앞 단어만 뗀다. "DeepSeek V4"처럼 서비스 이름이 곧 모델 이름이면 ID에 있으므로 그대로 둔다

const flat = (word: string) => word.toLowerCase().replace(/[^a-z0-9]/g, "");

/** name: 모델 목록 정보의 이름, id: 실제로 보내는 모델 ID. ID에 포함된 단어가 하나도 없으면 name을 그대로 쓴다 */
export function shortModelName(name: string, id: string): string {
  const words = name.split(" ");
  const inId = flat(id);
  const at = words.findIndex((word) => flat(word) !== "" && inId.includes(flat(word)));
  return at > 0 ? words.slice(at).join(" ") : name;
}
