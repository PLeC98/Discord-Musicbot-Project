// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/track-title.ts: 영상 제목 읽기. 맨 앞 괄호, 슬래시, 보컬 합성 음원 이름, 녹음 제목 정리

import { test } from "node:test";
import assert from "node:assert/strict";
import { readTitle, cleanRecordingTitle } from "../../src/rules/track-title.ts";

const read = (title: string, channel: string | null = "아무 채널", cover = false) => {
  const t = readTitle(title, channel, { cover });
  return { artists: t.artists, title: t.title, work: t.work, vocalSynth: t.vocalSynth };
};

test("맨 앞의 [이름]: 채널 이름이면 가수, 설명 말이면 아무것도 아니고, 그 밖에는 작품이다", () => {
  assert.deepEqual(read("【하늘빛】새벽 노래", "하늘빛"), { artists: ["하늘빛"], title: "새벽 노래", work: null, vocalSynth: false });
  assert.deepEqual(read("[추억의 노래] 바람개비", "모음 채널"), { artists: [], title: "바람개비", work: null, vocalSynth: false });
  assert.equal(read("【公式】새벽 노래", "하늘빛").work, null);
  assert.equal(read("【별의 전설】새벽 노래", "하늘빛").work, "별의 전설");
});

test("슬래시: 한쪽만 띄웠거나 라틴 문자가 아닌 글자에 붙은 것도 곡과 가수로 나누고, 라틴 문자나 숫자 사이에 붙은 것은 이름의 일부로 둔다", () => {
  assert.deepEqual(read("夜明けの歌 /星野りん").artists, ["星野りん"]);
  assert.deepEqual(read("夜明けの歌/ 星野りん").artists, ["星野りん"]);
  assert.deepEqual([read("夜明けの歌/星野りん").title, read("夜明けの歌/星野りん").artists], ["夜明けの歌", ["星野りん"]]);
  assert.deepEqual(read("AB/CD - Thunder Road"), { artists: ["AB/CD"], title: "Thunder Road", work: null, vocalSynth: false });
  assert.deepEqual(read("rollback/Q").artists, []);
  assert.deepEqual(read("1/3の夢").artists, []);
});

test("보컬 합성 음원 이름: 슬래시 뒤가 이 이름들뿐이면(여럿, SV 같은 판 표시) 가수가 아니다", () => {
  for (const side of ["初音ミク", "歌愛ユキ、ナースロボ＿タイプＴ", "flower&歌愛ユキ", "重音テトSV"]) {
    const t = read(`夜明けの歌 / ${side}`);
    assert.deepEqual([t.artists, t.title, t.vocalSynth], [[], "夜明けの歌", true], side);
  }
  assert.deepEqual(read("夜明けの歌 / 星野りん、初音ミク").artists, ["星野りん", "初音ミク"], "사람 이름이 섞이면 가수다");
});

test("녹음 제목: 괄호 속 영상 종류 표시와 보컬 합성 음원 표시는 떼고, 버전 표기와 끝의 기호는 남긴다", () => {
  assert.equal(cleanRecordingTitle("夜明けの歌 (Official Music Video)"), "夜明けの歌");
  assert.equal(cleanRecordingTitle("【初音ミク】夜明けの歌"), "夜明けの歌");
  assert.equal(cleanRecordingTitle("夜明けの歌 (TV size)"), "夜明けの歌 (TV size)");
  assert.equal(cleanRecordingTitle("LEVEL9 -starlight-"), "LEVEL9 -starlight-");
});
