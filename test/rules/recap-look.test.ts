// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/recap-look.ts, src/rules/palette.ts의 storyColors, cardPaint: 리캡 겉모습은 주인과 기간으로 정해져 늘 같고 기간마다 달라지며, 이웃한 페이지는 장면도 색 짜임도 다르다.
// 페이지 색은 대시보드 모드를 따라 어두운 모드는 어두운 면, 밝은 모드는 밝은 면이고, 페이지와 카드의 색은 어떤 색조, 채도, 체계 변형에서도 글자 대비 4.5 이상이다(바탕 장식 위에서도)

import { test } from "node:test";
import assert from "node:assert/strict";
import { isCardStyle, lookKey, pageLooks, SCENES, storyScheme } from "../../src/rules/recap-look.ts";
import { STORY_POLARITIES, STORY_SCHEMES, cardPaint, storyColors } from "../../src/rules/palette.ts";
import { Hct } from "@material/material-color-utilities";

const KINDS = ["total", "quiz", "reveal", "ranks", "ranks", "collection", "artist", "bars", "personality", "day", "milestones", "together", "awards", "summary"];

test("같은 주인과 기간이면 같은 겉모습, 기간이나 주인이 다르면 다른 겉모습", () => {
  const october = pageLooks(lookKey("guild", "1", "2026-10"), KINDS);
  assert.deepEqual(pageLooks(lookKey("guild", "1", "2026-10"), KINDS), october);
  assert.notDeepEqual(pageLooks(lookKey("guild", "1", "2026-11"), KINDS), october, "다음 달");
  assert.notDeepEqual(pageLooks(lookKey("guild", "2", "2026-10"), KINDS), october, "다른 서버");
});

test("이웃한 페이지는 장면도 색 짜임도 다르고, 장면은 늘 아는 것", () => {
  for (const period of ["2026-01", "2026-02", "2026-Q3", "2026", "2025-12"]) {
    const looks = pageLooks(lookKey("me", "42", period), KINDS);
    assert.equal(looks.length, KINDS.length);
    looks.forEach((look, i) => {
      assert.ok((SCENES as readonly string[]).includes(look.scene), look.scene);
      assert.ok(look.variant >= 0 && look.variant < 1);
      if (i === 0) return;
      assert.notEqual(look.polarity, looks[i - 1]?.polarity, `${period} ${i} 색 짜임`);
      assert.notEqual(look.scene, looks[i - 1]?.scene, `${period} ${i} 장면`);
    });
  }
});

test("카드 바탕 값과 체계 변형은 리캡마다 정해진다", () => {
  assert.equal(storyScheme(lookKey("guild", "1", "month:2026-10")), storyScheme(lookKey("guild", "1", "month:2026-10")));
  assert.ok(new Set(Array.from({ length: 30 }, (_, i) => storyScheme(lookKey("guild", String(i), "month:2026-10")))).size > 1, "리캡마다 변형이 갈린다");
  assert.ok(isCardStyle("dark") && isCardStyle("art") && isCardStyle("light"));
  assert.ok(!isCardStyle("neon") && !isCardStyle(["dark"]) && !isCardStyle(undefined));
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

// 페이지(두 모드)와 카드(세 바탕)의 모든 짜임
const looksOf = (seed: number, scheme: (typeof STORY_SCHEMES)[number]) => [...STORY_POLARITIES.flatMap((p) => [true, false].map((dark) => ({ at: `${p} ${dark ? "dark" : "light"}`, c: storyColors(seed, p, dark, scheme) })))];

test("어두운 모드의 페이지 바탕은 어둡고 밝은 모드는 밝다(모드와 상관없이 쨍한 면이 깔리지 않는다)", () => {
  for (const scheme of STORY_SCHEMES) {
    for (let hue = 0; hue < 360; hue += 30) {
      for (const polarity of STORY_POLARITIES) {
        const seed = Hct.from(hue, 70, 50).toInt();
        assert.ok(luminance(storyColors(seed, polarity, true, scheme).primary_container as string) < 0.05, `어두운 모드 ${polarity} ${scheme} ${hue}`);
        assert.ok(luminance(storyColors(seed, polarity, false, scheme).primary_container as string) > 0.7, `밝은 모드 ${polarity} ${scheme} ${hue}`);
      }
    }
  }
});

test("색 짜임의 글자와 강조색은 어떤 이미지에서도 바탕 대비 4.5 이상, 글자는 장식 색 위에서도 4.5 이상", () => {
  for (const scheme of STORY_SCHEMES) {
    for (let hue = 0; hue < 360; hue += 15) {
      for (const chroma of [0, 8, 30, 70, 110]) {
        for (const { at: look, c } of looksOf(chroma === 0 ? 0 : Hct.from(hue, chroma, 50).toInt(), scheme)) {
          const at = `${look} ${scheme} ${hue} ${chroma}`;
          assert.ok(contrast(c.primary_container as string, c.on_primary_container as string) >= 4.5, `글자 ${at}`);
          assert.ok(contrast(c.primary_container as string, c.primary as string) >= 4.5, `강조 ${at}`);
          // 글자가 바탕 장식 위에 와도 읽힌다
          assert.ok(contrast(c.scene as string, c.on_primary_container as string) >= 4.5, `장식 위 글자 ${at}`);
          assert.ok(contrast(c.scene_alt as string, c.on_primary_container as string) >= 4.5, `장식 위 글자 ${at}`);
          assert.ok(contrast(c.scene_muted as string, c.on_primary_container as string) >= 4.5, `무늬 위 글자 ${at}`);
        }
      }
    }
  }
});

test("카드 색: 어떤 이미지에서도 글자는 깔리는 면 모두(바탕, 번지는 색, 숫자 칸) 위에서 대비 4.5 이상, 거대한 글자는 대비 3 이상이고, 바탕은 고른 밝기를 따른다", () => {
  for (const scheme of STORY_SCHEMES) {
    for (let hue = 0; hue < 360; hue += 15) {
      for (const chroma of [0, 8, 30, 70, 110]) {
        const seed = chroma === 0 ? 0 : Hct.from(hue, chroma, 50).toInt();
        for (const tone of ["vivid", "dark", "light"] as const) {
          const c = cardPaint(seed, tone, scheme);
          const at = `${tone} ${scheme} ${hue} ${chroma}`;
          for (const under of [c.field, ...c.blobs, c.paper]) assert.ok(contrast(under, c.ink) >= 4.5, `바탕 위 글자 ${at} ${under}`);
          for (const under of [c.field, ...c.blobs]) assert.ok(contrast(under, c.display) >= 3, `거대한 글자 ${at} ${under}`);
          assert.ok(contrast(c.hot, c.onHot) >= 4.5, `강조 면 위 글자 ${at}`);
          assert.ok(contrast(c.panel, c.onPanel) >= 4.5, `블록 안 이름 ${at}`);
          assert.ok(contrast(c.panel, c.panelSoft) >= 4.5, `블록 안 머리글 ${at}`);
          assert.ok(contrast(c.panel, c.panelHot) >= 4.5, `블록 안 1위 번호 ${at}`);
          if (tone === "dark") assert.ok(luminance(c.field) < 0.05, `어두운 바탕 ${at}`);
          if (tone === "light") assert.ok(luminance(c.field) > 0.7, `밝은 바탕 ${at}`);
        }
      }
    }
  }
});
