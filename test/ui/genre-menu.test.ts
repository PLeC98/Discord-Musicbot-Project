// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/genre-menu.ts: 자동재생 장르 선택 화면.
//
// 켜기(버튼)와 끄기, 명령이 한 빌더를 지나는지 잠가 둔다(각자 만들면 한쪽만 어긋난다). 선택한 값은 식별자(키), 보이는 것은 라벨(label, 없으면 식별자).

import { test } from "node:test";
import assert from "node:assert/strict";
import { MessageFlags } from "discord.js";
import { buildGenreMenu, buildAutoplayOffMenu, autoplayOn } from "../../src/ui/genre-menu.ts";
import * as genresModule from "../../src/config/genres.ts";
import { useDefaultDocuments } from "../helpers/config-docs.ts";
import { headOf, selectOf, separatorsOf, textsOf } from "../helpers/cv2.ts";
import { post } from "../../src/ui/frame.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");

useDefaultDocuments();
const { genres } = genresModule.genres();

const ids = Object.keys(genres);
// 화면 안의 장르 메뉴
const menuOf = (payload: ReturnType<typeof buildGenreMenu>) => {
  const select = selectOf(payload);
  assert.ok(select?.options, "장르 메뉴가 있다");
  return { custom_id: select.custom_id, options: select.options };
};

test("켜기, 끄기가 같은 장르 목록과 같은 핸들러를 쓴다", () => {
  const on = menuOf(buildGenreMenu(KO));
  const off = menuOf(buildAutoplayOffMenu(KO));

  for (const menu of [on, off]) {
    assert.deepEqual(
      menu.options.map((o) => o.value),
      ids,
    );
    assert.deepEqual(
      menu.options.map((o) => o.label),
      ids.map((id) => genres[id].label?.trim() || id),
      "보이는 것은 라벨이고 선택한 값(식별자)과 따로다",
    );
  }

  assert.equal(on.custom_id, "autoplay:genre");
  assert.equal(off.custom_id, on.custom_id, "고른 결과는 한 핸들러가 받는다");
});

test("장르 수가 디스코드 셀렉트 상한을 넘지 않는다", () => {
  assert.ok(ids.length <= 25, `장르 ${ids.length}개(25개를 넘으면 메뉴가 거부된다)`);
});

test("끄기 화면: 이미 꺼졌음을 알리고 다시 선택할 기회를 준다", () => {
  const off = buildAutoplayOffMenu(KO);
  assert.match(headOf(off) ?? "", /자동재생을 껐어요/);
});

test("켠 결과: 선택한 장르와 누가 켰는지, 그 줄 위에 구분선", () => {
  const on = post(autoplayOn(KO, "가요", "<@1>"));
  assert.deepEqual(textsOf(on), ["### 📻 자동재생을 시작할게요!\n**가요** 장르를 틀게요. 직접 넣어둔 곡들이 끝나면 자동재생 곡이 재생돼요.", "-# 👤 요청한 사람 <@1>"]);
  assert.equal(separatorsOf(on), 1);
});

test("두 화면 다 본인에게만 보인다", () => {
  for (const payload of [buildGenreMenu(KO), buildAutoplayOffMenu(KO)]) {
    assert.deepEqual(payload.flags, [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral]);
  }
});

test("앱 이모지 토큰은 지금 이모지로(id가 바뀌었으면 이름으로), 앱에 없으면 이모지 없이", async () => {
  const { useDocument } = await import("../helpers/config-docs.ts");
  const { useAppEmojis } = await import("../../src/store/app-emoji-book.ts");
  const keywords = (k: string) => [{ type: "keyword", keywords: [k] }];
  useDocument("genres", { defaults: {}, genres: { 팝: { emoji: "<:party:999999999999999999>", sources: keywords("pop") }, 록: { emoji: "<a:spin:222222222222222222>", sources: keywords("rock") }, 재즈: { emoji: "<:gone:333333333333333333>", sources: keywords("jazz") } } });
  useAppEmojis([
    { id: "111111111111111111", name: "party", animated: false },
    { id: "222222222222222222", name: "spin", animated: true },
  ]);
  try {
    const menu = menuOf(buildGenreMenu(KO));
    assert.deepEqual(
      menu.options.map((o) => [o.value, o.emoji ?? null]),
      [
        ["팝", { id: "111111111111111111", name: "party", animated: false }],
        ["록", { id: "222222222222222222", name: "spin", animated: true }],
        ["재즈", null],
      ],
    );
  } finally {
    useAppEmojis([]);
    useDefaultDocuments();
  }
});

test("이모지를 비워 둔 장르도 메뉴에 들어간다", async () => {
  const { useDocument } = await import("../helpers/config-docs.ts");
  useDocument("genres", { defaults: {}, genres: { 팝: { emoji: "", sources: [{ type: "keyword", keywords: ["pop"] }] }, 재즈: { sources: [{ type: "keyword", keywords: ["jazz"] }] }, 록: { emoji: "🤘", sources: [{ type: "keyword", keywords: ["rock"] }] } } });
  try {
    const menu = menuOf(buildGenreMenu(KO));
    assert.deepEqual(
      menu.options.map((o) => [o.value, o.emoji?.name]),
      [
        ["팝", undefined],
        ["재즈", undefined],
        ["록", "🤘"],
      ],
    );
  } finally {
    useDefaultDocuments();
  }
});
