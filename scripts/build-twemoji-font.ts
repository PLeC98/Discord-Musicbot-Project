// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대시보드 이모지 글꼴(Twemoji 이미지를 컬러 글꼴로 바꾼 수정본)을 만든다. 손으로 실행하고 결과물은 저장소에 넣는다.
//   node scripts/build-twemoji-font.ts                    emoji-test.txt를 unicode.org에서 다운로드한다
//   node scripts/build-twemoji-font.ts <emoji-test.txt>   다운로드해 둔 파일로 만든다
//
// 입력란 안까지 디스코드와 같은 이모지로 그리는 길은 글꼴뿐이다. npm의 아이콘 글꼴 도구는 단색이라 nanoemoji(파이썬 3.10 ~ 3.14)로 만든다.
// 사파리가 COLRv1을 그리지 못해 COLRv0로 만든다.
// iOS, iPadOS는 디스코드 iOS 앱처럼 기기 이모지를 쓰게, @font-face를 그 WebKit에만 있는 속성으로 가린다.
// 결과: dashboard/src/assets/twemoji/(twemoji.woff2, NOTICE.txt, build.json), dashboard/src/twemoji.css(@font-face)

import "../src/infra/log/choose-at-start.ts"; // 다른 import보다 먼저 로그 언어를 고른다
import fs from "node:fs";
import path from "node:path";
import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import * as fontkit from "fontkit";
import * as prettier from "prettier";
import { compress } from "wawoff2";
import { setNames } from "./font-names.ts";
import { rangeOf } from "./unicode-range.ts";
import { PROJECT } from "../src/infra/project-paths.ts";
import { L } from "../src/infra/log/text.ts";
import { asText, logTextError } from "../src/infra/log/log-text.ts";
import { spdxHeader } from "./spdx-header.ts";

const DASHBOARD = path.join(PROJECT.root, "dashboard");
const TWEMOJI_DIR = path.join(DASHBOARD, "node_modules", "@discordapp", "twemoji");
const SVG_DIR = path.join(TWEMOJI_DIR, "dist", "svg");
const OUT_DIR = path.join(DASHBOARD, "src", "assets", "twemoji");
const OUT_CSS = path.join(DASHBOARD, "src", "twemoji.css");
const CACHE = path.join(PROJECT.root, "node_modules", ".cache", "twemoji-font");
const VENV = path.join(CACHE, "venv");
const WORK = path.join(CACHE, "work");
const POST = path.join(import.meta.dirname, "twemoji-font.py");
const FAMILY = "Musicbot Twemoji";
/** 파이썬 도구. 바꾸면 결과가 달라질 수 있어 고정한다(build.json에 남는다) */
const TOOLS = { nanoemoji: "0.16.0", picosvg: "0.23.0", fonttools: "4.65.0" };
/** 1em = 1024. 너비와 위아래 합을 em과 같게 해야 이미지가 글자 크기만 하다. 바닥은 기준선 0.1em 아래(Twemoji 권장 CSS와 같은 자리)다 */
const METRICS = { upem: 1024, width: 1024, ascender: 922, descender: -102 };

const { version: TWEMOJI } = JSON.parse(fs.readFileSync(path.join(TWEMOJI_DIR, "package.json"), "utf8")) as { version: string };
/** Twemoji는 주 버전을 이모지 버전에 맞춘다(16.0.1 → Emoji 16.0) */
const EMOJI = `${TWEMOJI.split(".")[0]}.0`;

const NAMES: Record<number, string> = {
  0: "Graphics: Copyright Twitter, Inc and other contributors; Copyright Jason Sofonia & Justine De Caires (@discordapp/twemoji)",
  1: FAMILY,
  2: "Regular",
  3: `${FAMILY} ${TWEMOJI}`,
  4: FAMILY,
  5: `Version ${TWEMOJI}`,
  6: FAMILY.replace(/ /g, ""),
  13: `Twemoji ${TWEMOJI} graphics, licensed under CC BY 4.0. Modified: converted from SVG to a COLRv0 color font, text characters and keycaps removed, ligatures added for every emoji-test.txt form.`,
  14: "https://creativecommons.org/licenses/by/4.0/",
  16: "",
  17: "",
};

const bin = (name: string) => path.join(VENV, process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? `${name}.exe` : name);

function run(command: string, args: string[], options: SpawnSyncOptions = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw logTextError(L.build.twemojiToolFailed({ command: path.basename(command), status: String(result.status) }));
  return result;
}

/** 도구가 미리 빌드된 버전으로 깔리는 파이썬 3의 부 버전 범위. 범위 밖이면 pyclipper를 컴파일해야 해서 Windows에서는 Visual Studio 없이 깔리지 않는다 */
const PYTHON_MINOR = { min: 10, max: 14 };
const PYTHON_RANGE = `3.${PYTHON_MINOR.min} ~ 3.${PYTHON_MINOR.max}`;

/** 그 파이썬이 실행되고 도구가 깔리는 버전인지 */
function usablePython(command: string, args: string[] = []) {
  const result = spawnSync(command, [...args, "-c", "import sys; print(sys.version_info[0], sys.version_info[1])"], { encoding: "utf8" });
  if (result.status !== 0) return false;
  const [major, minor] = result.stdout.trim().split(" ").map(Number);
  return major === 3 && minor >= PYTHON_MINOR.min && minor <= PYTHON_MINOR.max;
}

/** 도구가 깔리는 버전의 파이썬. PYTHON, Windows의 py 런처(높은 버전부터), python3, python 차례로 찾는다 */
function findPython(): string[] {
  const launcher = Array.from({ length: PYTHON_MINOR.max - PYTHON_MINOR.min + 1 }, (_, i) => ["py", `-3.${PYTHON_MINOR.max - i}`]);
  const candidates = [process.env.PYTHON ? [process.env.PYTHON] : [], ...launcher, ["python3"], ["python"]].filter((one) => one.length);
  for (const [command, ...args] of candidates) if (usablePython(command, args)) return [command, ...args];
  throw logTextError(L.build.twemojiPythonMissing({ range: PYTHON_RANGE }));
}

function ensureTools() {
  // 가상환경을 만든 파이썬이 지워졌거나 도구가 깔리지 않는 버전이면 새로 만든다
  if (fs.existsSync(VENV) && !usablePython(bin("python"))) {
    console.log(asText(L.build.twemojiVenvStale({ dir: path.relative(PROJECT.root, VENV), range: PYTHON_RANGE })));
    fs.rmSync(VENV, { recursive: true, force: true });
  }
  if (!fs.existsSync(bin("python"))) {
    const [command, ...args] = findPython();
    console.log(asText(L.build.twemojiVenvCreating({ dir: path.relative(PROJECT.root, VENV) })));
    run(command, [...args, "-m", "venv", VENV]);
  }
  run(bin("python"), ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", ...Object.entries(TOOLS).map(([name, version]) => `${name}==${version}`)]);
}

async function download(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw logTextError(L.build.emojiSourceFailed({ url, status: res.status }));
  return res.text();
}

/** emoji-test.txt를 인자로 받은 파일에서 읽고, 없으면 unicode.org에서 받는다. Emoji 17.0부터는 유니코드 버전 폴더 아래에 있다 */
async function emojiTest(): Promise<string> {
  const given = process.argv[2];
  const text = given ? fs.readFileSync(given, "utf8") : await download(`https://www.unicode.org/Public/${EMOJI}.0/emoji/emoji-test.txt`);
  if (!new RegExp(`^# Version: ${EMOJI.replace(".", "\\.")}$`, "m").test(text)) throw logTextError(L.build.twemojiEmojiTestVersion({ emoji: EMOJI, twemoji: TWEMOJI }));
  // 글꼴 head의 생성 시각과 수정 시각을 emoji-test.txt의 날짜로 고정해 같은 입력이면 같은 파일이 나오게 한다(파이썬 도구가 SOURCE_DATE_EPOCH를 따른다)
  const date = /^# Date: (\d{4}-\d{2}-\d{2}), (\d{2}:\d{2}:\d{2}) GMT$/m.exec(text);
  if (date) process.env.SOURCE_DATE_EPOCH = String(Date.parse(`${date[1]}T${date[2]}Z`) / 1000);
  const file = path.join(CACHE, "emoji-test.txt");
  fs.writeFileSync(file, text);
  return file;
}

/** Twemoji SVG를 nanoemoji가 읽는 이름(emoji_u1f600_1f3fb.svg)으로 작업 폴더에 둔다. 같은 파일은 건드리지 않아 다시 돌릴 때 바뀐 것만 다시 만든다 */
function syncSvgs(): number {
  const dir = path.join(WORK, "svg");
  fs.mkdirSync(dir, { recursive: true });
  const wanted = new Map<string, string>();
  for (const name of fs.readdirSync(SVG_DIR)) {
    if (name.endsWith(".svg")) wanted.set(`emoji_u${name.slice(0, -4).replace(/-/g, "_")}.svg`, path.join(SVG_DIR, name));
  }
  for (const name of fs.readdirSync(dir)) if (!wanted.has(name)) fs.rmSync(path.join(dir, name));
  for (const [name, from] of wanted) {
    const to = path.join(dir, name);
    const data = fs.readFileSync(from);
    if (!fs.existsSync(to) || !fs.readFileSync(to).equals(data)) fs.writeFileSync(to, data);
  }
  return wanted.size;
}

function writeIfChanged(file: string, text: string) {
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) fs.writeFileSync(file, text);
}

function buildColorFont(): string {
  const config = [`family = "${FAMILY}"`, `output_file = "twemoji.ttf"`, `color_format = "glyf_colr_0"`, ...Object.entries(METRICS).map(([key, value]) => `${key} = ${value}`), "[axis.wght]", `name = "Weight"`, "default = 400", "[master.regular]", `style_name = "Regular"`, `srcs = ["svg/*.svg"]`, "[master.regular.position]", "wght = 400", ""].join("\n");
  writeIfChanged(path.join(WORK, "twemoji.toml"), config);
  // nanoemoji가 ninja를 PATH에서 찾는다
  const PATH = `${path.dirname(bin("python"))}${path.delimiter}${process.env.PATH ?? ""}`;
  run(bin("nanoemoji"), ["twemoji.toml"], { cwd: WORK, env: { ...process.env, PATH } });
  return path.join(WORK, "build", "twemoji.ttf");
}

async function main() {
  ensureTools();
  const testFile = await emojiTest();
  const svgs = syncSvgs();
  console.log(asText(L.build.twemojiSources({ twemoji: TWEMOJI, svgs, emoji: EMOJI })));
  const built = buildColorFont();

  const patched = path.join(WORK, "twemoji-patched.ttf");
  const post = run(bin("python"), [POST, built, testFile, patched], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
  const stats = JSON.parse(String(post.stdout).trim().split("\n").pop() ?? "{}") as { added: number; ligatures: number; codepoints: number };

  const ttf = setNames(fs.readFileSync(patched), NAMES);
  const woff2 = Buffer.from(await compress(ttf));
  const range = rangeOf((fontkit.create(ttf) as fontkit.Font).characterSet);

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "twemoji.woff2"), woff2);
  fs.writeFileSync(
    path.join(OUT_DIR, "NOTICE.txt"),
    [
      `${FAMILY} (twemoji.woff2)`,
      "",
      `Graphics: Twemoji ${TWEMOJI} as published by Discord (@discordapp/twemoji, https://github.com/discord/twemoji)`,
      "Copyright Twitter, Inc and other contributors; Copyright Jason Sofonia & Justine De Caires",
      "Licensed under CC BY 4.0: https://creativecommons.org/licenses/by/4.0/",
      "",
      "Modified: the SVG files were converted to a COLRv0 color font with nanoemoji, text characters",
      "(space, #, *, 0-9, ©, ®, ™, U+20E3) and keycap emoji were removed, and ligatures were added for",
      `every form listed in Unicode emoji-test.txt ${EMOJI}. Built by scripts/build-twemoji-font.ts.`,
      "",
    ].join("\n"),
  );
  fs.writeFileSync(path.join(OUT_DIR, "build.json"), `${JSON.stringify({ twemoji: TWEMOJI, emoji: EMOJI, tools: TOOLS, metrics: METRICS }, null, 2)}\n`);

  const body = `${spdxHeader("block")}/* ${FAMILY}: Twemoji ${TWEMOJI} 그림(CC BY 4.0, assets/twemoji/NOTICE.txt)을 컬러 글꼴로 바꾼 수정본. style.css의 --font-sans, --font-discord 맨 앞에 둔다.
   손으로 고치지 않는다: node scripts/build-twemoji-font.ts가 만든다. 범위는 글꼴에 든 문자(이모지와 그 순서열 부속 문자)뿐이라 보통 글은 이 글꼴을 기다리지 않는다.
   iOS, iPadOS(-webkit-touch-callout은 그 WebKit에만 있다)에서는 정의하지 않아 기기 이모지로 그리고 글꼴을 다운로드하지 않는다.
   block: 글꼴이 오기 전 이모지 자리만 비워 둔다(OS 이모지가 보였다가 바뀌지 않게) */
@supports not (-webkit-touch-callout: none) {
  @font-face {
    font-family: "${FAMILY}";
    font-display: block;
    src: url("./assets/twemoji/twemoji.woff2") format("woff2");
    unicode-range: ${range};
  }
}
`;
  const options = (await prettier.resolveConfig(OUT_CSS)) ?? {};
  fs.writeFileSync(OUT_CSS, await prettier.format(body, { ...options, filepath: OUT_CSS }));
  console.log(asText(L.build.twemojiFontWritten({ family: FAMILY, kb: (woff2.length / 1024).toFixed(0), codepoints: stats.codepoints, ligatures: stats.ligatures, added: stats.added })));
}

await main();
