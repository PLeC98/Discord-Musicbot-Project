// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/composables/docs.ts: 화면에서 저장소 설명서(docs/)로 가는 주소. 기본 브랜치(HEAD)를 보고, 주소 형식을 모르는 호스팅은 링크하지 않는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { setDocsRepo, docUrl } from "../../../dashboard/src/composables/docs.ts";

test("GitHub, GitLab은 기본 브랜치의 파일로 잇는다(끝의 /, .git은 뗀다)", () => {
  setDocsRepo("https://github.com/PLeC98/Discord-Musicbot-Project.git");
  assert.equal(docUrl("docs/favicon.md"), "https://github.com/PLeC98/Discord-Musicbot-Project/blob/HEAD/docs/favicon.md");
  setDocsRepo("https://gitlab.com/someone/bot/");
  assert.equal(docUrl("docs/favicon.md"), "https://gitlab.com/someone/bot/-/blob/HEAD/docs/favicon.md");
});

test("저장소를 모르거나 형식을 모르는 곳이면 null(링크를 두지 않는다)", () => {
  for (const url of ["", "주소 아님", "https://git.example.com/me/bot", null]) {
    setDocsRepo(url);
    assert.equal(docUrl("docs/favicon.md"), null, String(url));
  }
});
