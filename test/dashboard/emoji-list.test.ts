// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 이모지 선택 목록(dashboard/src/emoji-list, 언어별 목록 파일 locales/<언어>/screen/emoji.ts)이 지켜야 할 규칙.
//
// 목록은 scripts/data/discord-emoji-picker.md를 원본으로 scripts/build-emoji-list.ts가 만든다.
// 그 스크립트는 인터넷을 쓰므로 여기서는 만들어진 결과물만 본다.

import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "path";
import { EMOJI_GROUP_IDS, loadEmojiList } from "../../dashboard/src/emoji-list/index.ts";
import { LANGUAGES } from "../../src/rules/languages.ts";

const list = () => import("../../locales/ko/screen/emoji.ts");
const groups = () => list().then((m) => m.EMOJI_GROUPS);
const all = async () => (await groups()).flatMap((g) => g.emoji.map((e) => [g.id, e.char, e] as const));

test("분류와 id 순서는 모든 언어에서 디스코드 선택기와 같다", async () => {
  // 선택하는 사람이 디스코드에서 보던 위치에서 찾을 수 있어야 한다.
  assert.deepEqual(
    (await groups()).map((g) => g.id),
    [...EMOJI_GROUP_IDS],
  );
  for (const { tag } of LANGUAGES) {
    const other = await loadEmojiList(tag);
    assert.deepEqual(
      other.EMOJI_GROUPS.map((g) => [g.id, g.emoji.map((e) => e.char)]),
      (await groups()).map((g) => [g.id, g.emoji.map((e) => e.char)]),
      `${tag}: 분류와 이모지는 모든 언어에서 같아야 한다`,
    );
  }
});

test("선택 목록은 이모지 한 글자씩만 담는다", async () => {
  // 선택 메뉴가 거부하는 값을 선택할 수 있게 두면 안 된다. 저장 검사와 같은 잣대를 쓴다.
  const one = /^\p{RGI_Emoji}$/v;
  const bad = (await all()).filter(([, char]) => !one.test(char)).map(([group, char]) => `${group} ${char}`);
  assert.deepEqual(bad, []);
});

test("선택 목록에 같은 이모지가 두 번 나오지 않는다", async () => {
  const seen = new Map<string, string>();
  const dupes: string[] = [];
  for (const [group, char] of await all()) {
    if (seen.has(char)) dupes.push(`${char}: ${seen.get(char)}, ${group}`);
    else seen.set(char, group);
  }
  assert.deepEqual(dupes, []);
});

test("항목마다 이름과 검색어가 있다", async () => {
  // 이름은 툴팁으로 보이고 검색어는 검색에 쓰인다. 비면 그 셀은 검색할 수도, 뭔지 알 수도 없다.
  const bad = (await all()).filter(([, , e]) => !e.label?.trim() || !e.search?.trim()).map(([group, char]) => `${group} ${char}`);
  assert.deepEqual(bad, []);
});

test("디스코드에서 복사한 이름으로 찾을 수 있다", async () => {
  // 디스코드에서 이모지를 복사하면 ":shushing_face:" 형식으로 붙으므로 그대로 입력해도 찾아져야 한다.
  const flat = (await groups()).flatMap((g) => g.emoji);
  const find = (q: string) => flat.find((e) => e.search.includes(q))?.char;

  // 콜론째로 붙여넣는 쪽이 흔하므로 그게 먼저다. 부분 일치라 콜론 없는 형식도 같이 걸린다.
  assert.equal(find(":shushing_face:"), "🤫");
  assert.equal(find("shushing_face"), "🤫");
  assert.equal(find(":thinking:"), "🤔");
  assert.equal(find(":flag_kr:"), "🇰🇷");
  assert.equal(find("guitar"), "🎸");
  assert.equal(find("기타"), "🎸", "한국어 이름으로도 찾아진다");
});

test("기록된 Twemoji 버전이 대시보드가 고정한 버전과 같다", async () => {
  // 이모지는 이 패키지로 만든 글꼴(scripts/build-twemoji-font.ts)이 그린다. 패키지만 올리고 목록을 다시 만들지 않으면
  // 새로 생긴 이모지가 목록에 없는 채로 남는다. 그때 여기서 걸린다.
  // 버전은 범위가 아니라 하나로 고정해 둔다. 설치물이 아니라 package.json을 보므로 대시보드를 깔지 않은 작업 트리에서도 같은 결과다
  const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "dashboard", "package.json"), "utf8")) as { devDependencies: Record<string, string> };
  assert.equal((await list()).TWEMOJI_VERSION, pkg.devDependencies["@discordapp/twemoji"], "scripts/build-emoji-list.ts를 다시 실행해야 한다");
});
