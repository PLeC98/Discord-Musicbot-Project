// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/config/documents.ts, store/settings-docs.ts: 설정 문서(장르, 상태 문구, AI 설정, 프롬프트).
// 메모리에 들고 있다가 저장하면 settings.db에 쓴다. 저장 번호가 다르면 거절하고, 함께 쓰는 문서는 한 트랜잭션이다.

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import * as documents from "../../src/config/documents.ts";
import * as settingsDocs from "../../src/store/settings-docs.ts";
import { codeOf, errorProblem } from "../../src/rules/error-kind.ts";
import { rule } from "../../src/rules/rule-problem.ts";
import { errorText } from "../../src/rules/text/index.ts";
import { isLogText, renderLogText } from "../../src/infra/log/log-text.ts";
import { openTempStore } from "../helpers/temp-store.ts";
import { useDefaultDocuments } from "../helpers/config-docs.ts";
import { LEGACY_LINE_FORMATS, LEGACY_PROMPTS } from "../../src/config/legacy-ai-defaults.ts";

const store = openTempStore("documents-");
beforeEach(() => {
  store.settings().exec("DELETE FROM documents");
  documents.attach(settingsDocs);
});
after(() => {
  useDefaultDocuments();
  store.close();
});

const conflict = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return codeOf(error) === "REVISION_CONFLICT";
  }
  return false;
};

test("저장한 적 없으면 기본 문서, 번호 0", () => {
  assert.deepEqual(documents.get("genres"), documents.defaultOf("genres"));
  assert.equal(documents.revisionOf("genres"), 0);
  assert.deepEqual(documents.get("ai-prompt"), [], "비면 보조가 코드에 든 기본 구성을 쓴다");
});

test("저장하면 DB에 남고, 다시 붙여도(기동) 그 값이 올라온다", () => {
  const next = documents.put("status", { interval: 30, messages: ["저장한 문구"] }, 0);
  assert.equal(next, 1);
  assert.deepEqual(settingsDocs.read("status"), { data: { interval: 30, messages: ["저장한 문구"] }, revision: 1 });

  documents._use();
  documents.attach(settingsDocs);
  assert.deepEqual(documents.get("status"), { interval: 30, messages: ["저장한 문구"] });
  assert.equal(documents.revisionOf("status"), 1);
});

test("낡은 번호로 저장하면 거절하고 아무것도 바꾸지 않는다", () => {
  documents.put("genres", { genres: {} }, 0);
  const kept = structuredClone(documents.get("genres"));
  assert.ok(conflict(() => documents.put("genres", { genres: { 덮임: {} } }, 0)));
  assert.deepEqual(documents.get("genres"), kept);
  assert.equal(settingsDocs.read("genres").revision, 1);
});

// AI 설정과 프롬프트는 화면의 저장 하나로 함께 바뀐다. 반만 쓰이면 둘이 어긋난다
test("함께 저장: 하나라도 실패하면 둘 다 쓰지 않는다(메모리, DB 모두)", () => {
  documents.put("ai", { provider: "off", model: "처음" }, 0);

  // 다른 쪽이 그사이 DB의 프롬프트를 고쳤다: 메모리는 번호 0으로 알고 써서 DB에서 걸린다
  settingsDocs.write("ai-prompt", [{ role: "user", text: "{{list}} 바깥" }], 0);
  assert.ok(
    conflict(() =>
      documents.putAll([
        { name: "ai", data: { provider: "off", model: "반만" }, revision: 1 },
        { name: "ai-prompt", data: [] },
      ]),
    ),
  );

  assert.deepEqual(settingsDocs.read("ai"), { data: { provider: "off", model: "처음" }, revision: 1 }, "앞 문서도 되돌린다");
  assert.equal((documents.get("ai") as { model: string }).model, "처음");
  assert.deepEqual(documents.get("ai-prompt"), []);
});

test("함께 저장: 번호를 안 준 문서는 번호를 보지 않는다. 새 번호를 같은 순서로 반환한다", () => {
  documents.put("ai-prompt", [{ role: "user", text: "{{list}}" }], 0);
  const next = documents.putAll([
    { name: "ai", data: { provider: "off" }, revision: 0 },
    { name: "ai-prompt", data: [{ role: "user", text: "{{list}} 새로" }] },
  ]);
  assert.deepEqual(next, [1, 2]);
  assert.deepEqual(settingsDocs.read("ai-prompt").data, [{ role: "user", text: "{{list}} 새로" }]);
});

test("DB에 망가진 문서가 있으면 없는 것으로 읽고 기본 문서로 돈다", () => {
  store.settings().prepare("INSERT INTO documents (name, data_json, revision) VALUES ('status', '{깨짐', 3)").run();
  documents.attach(settingsDocs);
  assert.deepEqual(documents.get("status"), documents.defaultOf("status"));
  assert.equal(documents.revisionOf("status"), 3, "다음 저장은 번호 3에 이어서");
});

test("예전 기본값 그대로인 AI 줄 형식, 프롬프트는 기동 시 지금 기본값으로 바꿔 저장한다", () => {
  const legacyLine = LEGACY_LINE_FORMATS[0];
  documents.putAll([
    { name: "ai", data: { provider: "vertex", list: { lineFormat: legacyLine, unknownDuration: "hide", unknownText: "모름" } } },
    {
      name: "ai-prompt",
      data: [
        { role: "system", text: LEGACY_PROMPTS[1] },
        { role: "user", text: "{{list}}" },
      ],
    },
  ]);
  documents._use();
  assert.deepEqual(documents.attach(settingsDocs), ["ai", "ai-prompt"]);
  const ai = documents.get("ai") as { provider: string; list: Record<string, unknown> };
  assert.equal(ai.provider, "vertex");
  assert.deepEqual(ai.list, { lineFormat: (documents.defaultOf("ai") as { list: { lineFormat: string } }).list.lineFormat });
  assert.deepEqual(documents.get("ai-prompt"), []);
  // DB에도 썼다(다음 기동은 바꿀 것이 없다)
  assert.deepEqual(settingsDocs.read("ai-prompt").data, []);
  assert.deepEqual(documents.attach(settingsDocs), []);
});

test("운영자가 고친 줄 형식, 프롬프트는 그대로 둔다", () => {
  const mine = "{{index}}. 장르={{genre}} 제목={{title}}";
  const prompt = [
    { role: "system", text: `${LEGACY_PROMPTS[1]} 한 줄 더` },
    { role: "user", text: "{{list}}" },
  ];
  documents.putAll([
    { name: "ai", data: { list: { lineFormat: mine } } },
    { name: "ai-prompt", data: prompt },
  ]);
  documents._use();
  assert.deepEqual(documents.attach(settingsDocs), []);
  assert.equal((documents.get("ai") as { list: { lineFormat: string } }).list.lineFormat, mine);
  assert.deepEqual(documents.get("ai-prompt"), prompt);
});

test("번호 충돌 예외는 규칙 문제(doc-revision-conflict)를 갖고, 로그에는 그 문제가 로그 언어로 변환된다(화면 번들이 닿는 모듈이라 글을 갖지 않는다)", () => {
  documents.put("genres", documents.get("genres"), 0);
  let caught: unknown = null;
  try {
    documents.put("genres", documents.get("genres"), 0);
  } catch (error) {
    caught = error;
  }
  assert.deepEqual(errorProblem(caught), rule("doc-revision-conflict", { name: "genres", read: 0, now: 1 }));
  const text = errorText(caught);
  assert.ok(isLogText(text));
  assert.deepEqual([text.event, renderLogText(text)], ["rule.doc-revision-conflict", "genres 문서가 그사이 바뀜(읽은 번호 0, 지금 1)"]);
});

test("저장하거나 다시 읽으면 바뀐 문서 이름을 알린다. 듣는 쪽이 예외를 던져도 저장은 되고 나머지도 받는다", () => {
  const heard: string[][] = [];
  const offs = [
    documents.onDocsChanged(() => {
      throw new Error("반영 실패");
    }),
    documents.onDocsChanged((names) => heard.push([...names])),
  ];
  try {
    assert.equal(documents.put("status", { messages: [] }, 0), 1);
    assert.deepEqual(heard, [["status"]]);
    documents.reload();
    assert.deepEqual(heard[1], [...documents.DOC_NAMES]);
  } finally {
    offs.forEach((off) => off());
  }
  documents.put("status", { messages: ["a"] }, 1);
  assert.equal(heard.length, 2, "뗀 뒤에는 알리지 않는다");
});
