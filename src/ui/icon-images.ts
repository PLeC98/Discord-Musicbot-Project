// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드 앱 이모지 이미지 만들기. 아이콘 표(ui/icons)의 한 항목 + 바탕색 → 128 × 128 PNG(도는 것은 GIF).
// 타일: 둥근 사각형(모서리 28%)에 바탕색의 톤 40, 기호는 톤 98(rules/icon-tones). 흰 기호: 타일 없이 흰색(색 버튼 위).
// 로고: 공식 흰 아이콘 파일을 고치지 않고 투명 여백만 잘라, 브랜드 색 타일 위에 같은 비율로 얹는다.
// 머티리얼 기호는 글꼴 칸(960) 기준으로 모두 같은 배율이라 디자이너가 칸 안에서 맞춘 크기 보정이 살아 있다. 방패(SponsorBlock)는 자체 여백이 없어 경계 상자로 맞춘다.
// 같은 입력이면 같은 바이트다(sharp, libvips 버전이 같을 때). 동기화가 디스코드에 올라간 것과 바이트로 비교한다

import fs from "fs";
import path from "path";
import sharp from "sharp";
import { PROJECT } from "../infra/project-paths.ts";
import { iconTones } from "../rules/icon-tones.ts";
import { colorOf } from "./colors.ts";
import { BRAND_COLORS, ON_COLOR_BUTTON } from "./palette.ts";
import { SHIELD_OF_GLYPH, shieldOf } from "./shield-svg.ts";
import type { IconSpec, Tint } from "./icons.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";
import { bug } from "../infra/bug.ts";

const SIZE = 128;
const RADIUS = SIZE * 0.28;
/** 머티리얼 기호: 글꼴 칸이 이모지 칸에서 차지하는 비율 */
const SCALE = 0.88;
/** 방패: 보이는 모양의 긴 변이 이모지 칸에서 차지하는 비율(대시보드와 같은 기호 칸 대비 비율) */
const SHIELD = SCALE * SHIELD_OF_GLYPH;
/** 로고: 공식 아이콘의 긴 변이 이모지 칸에서 차지하는 비율(머티리얼 기호와 무게가 비슷한 것) */
const LOGO = 0.72;
/** 도는 것: 한 바퀴 24장, 장마다 50ms(1.2초) */
const SPIN_FRAMES = 24;
const SPIN_DELAY_MS = 50;

const DIR = path.join(PROJECT.data, "discord-icons");

let glyphs: Record<string, string> | null = null;
/** 기호 이름 → SVG 경로(글꼴 칸 960, y 위로). scripts/build-discord-icons가 만든 것 */
function glyphPath(name: string) {
  glyphs ??= (JSON.parse(fs.readFileSync(path.join(DIR, "glyphs.json"), "utf8")) as { glyphs: Record<string, string> }).glyphs;
  const d = glyphs[name];
  if (!d) throw logTextError(L.core.iconGlyphMissing({ name }));
  return d;
}

let shield: ReturnType<typeof shieldOf> | null = null;
/** SponsorBlock 하이라이트 방패(원본 그대로 둔 파일에서 경로만) */
const shieldShape = () => (shield ??= shieldOf(fs.readFileSync(path.join(DIR, "skipIcon.svg"), "utf8")));

// 기호 하나를 이모지 칸 가운데에. rotate: 도는 것의 각도
function glyphSvg(spec: IconSpec, color: string, rotate: number) {
  if (spec.glyph === "sponsorblock") {
    const { paths, width, height, viewBox } = shieldShape();
    const s = (SIZE * SHIELD) / Math.max(width, height);
    const [w, h] = [width * s, height * s];
    return `<svg x="${(SIZE - w) / 2}" y="${(SIZE - h) / 2}" width="${w}" height="${h}" viewBox="${viewBox}">${paths.map((d) => `<path d="${d}" fill="${color}"/>`).join("")}</svg>`;
  }
  const s = (SIZE * (spec.scale ?? SCALE)) / 960;
  return `<path transform="rotate(${rotate} ${SIZE / 2} ${SIZE / 2}) translate(${SIZE / 2} ${SIZE / 2}) scale(${s} ${-s}) translate(-480 -480)" d="${glyphPath(spec.glyph)}" fill="${color}"/>`;
}

function svgOf(spec: IconSpec, tint: Tint, rotate = 0) {
  const body =
    spec.shape === "white"
      ? glyphSvg(spec, ON_COLOR_BUTTON, rotate)
      : (() => {
          const { tile, glyph } = iconTones(colorOf(tint));
          return `<rect width="${SIZE}" height="${SIZE}" rx="${RADIUS}" fill="${tile}"/>${glyphSvg(spec, glyph, rotate)}`;
        })();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">${body}</svg>`;
}

// 로고 타일. SVG는 크게 그린 뒤 줄인다(작게 그리면 가장자리가 뭉개진다)
async function logoTile(spec: IconSpec): Promise<Buffer> {
  if (!spec.brand) throw bug(`로고 브랜드가 없음: ${spec.glyph}`);
  const file = path.join(DIR, spec.glyph);
  const source = spec.glyph.endsWith(".svg") ? sharp(file, { density: 600 }) : sharp(file);
  const trimmed = await source.png().trim({ threshold: 1 }).toBuffer({ resolveWithObject: true });
  const long = Math.round(SIZE * LOGO);
  const logo = await sharp(trimmed.data)
    .resize(trimmed.info.width >= trimmed.info.height ? { width: long } : { height: long })
    .png()
    .toBuffer({ resolveWithObject: true });
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><rect width="${SIZE}" height="${SIZE}" rx="${RADIUS}" fill="${BRAND_COLORS[spec.brand]}"/></svg>`);
  return sharp(tile)
    .composite([{ input: logo.data, left: Math.round((SIZE - logo.info.width) / 2), top: Math.round((SIZE - logo.info.height) / 2) }])
    .png()
    .toBuffer();
}

/** 그 항목의 이미지. 도는 것은 움직이는 GIF */
async function imageOf(spec: IconSpec, tint: Tint): Promise<{ data: Buffer; animated: boolean }> {
  if (spec.shape === "logo") return { data: await logoTile(spec), animated: false };
  if (spec.shape !== "spin")
    return {
      data: await sharp(Buffer.from(svgOf(spec, tint)))
        .png()
        .toBuffer(),
      animated: false,
    };
  const frames = await Promise.all(
    Array.from({ length: SPIN_FRAMES }, (_, i) =>
      sharp(Buffer.from(svgOf(spec, tint, (360 / SPIN_FRAMES) * i)))
        .png()
        .toBuffer(),
    ),
  );
  const data = await sharp(frames, { join: { animated: true } })
    .gif({ delay: Array<number>(SPIN_FRAMES).fill(SPIN_DELAY_MS), loop: 0 })
    .toBuffer();
  return { data, animated: true };
}

export { imageOf, SIZE };
