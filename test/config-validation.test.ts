// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/config/index.ts: 잘못 적은 설정값은 기동을 멈춘다.
//
// `parseInt`처럼 "120junk"를 120으로 삼키지 않는다. 경고 뒤 기본값으로 돌면 로그를 보지 않는 사이 의도하지 않은 값으로 운영된다.
//
// config는 불러와도 멈추지 않고 문제 목록을 낸다. 멈추는 것은 기동(src/index.ts)이 본체를 불러오기 전이다.
// 값 계산은 loadConfig 순수 함수라 바로 호출한다.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { parseEnv } from "util";
import { spawnSync } from "child_process";
import { loadConfig as loadRaw } from "../src/config/index.ts";
import { asText, logText, renderLogText, type LogText } from "../src/infra/log/log-text.ts";
import { logRuleLine } from "../src/rules/text/index.ts";
import { stopOnConfigProblems } from "../src/app/config-check.ts";

const ROOT = path.join(import.meta.dirname, "..");
// 형식이 맞는 암호화 키(32바이트)
const KEY = Buffer.alloc(32, 7).toString("base64");

// 설정 검사의 문제, 경고는 로그 문구다. 글로 비교하려고 변환한다
const loadConfig = (...args: Parameters<typeof loadRaw>) => {
  const loaded = loadRaw(...args);
  return { ...loaded, problems: loaded.problems.map(asText), warnings: loaded.warnings.map(asText) };
};

/** 주어진 환경 변수(env)와 운영 설정값(tunables, settings.db의 문서)으로 설정을 계산한다 */
function load(env: Record<string, string>, opts?: Parameters<typeof loadConfig>[1]) {
  const { config: c, problems, warnings, tuneProblems } = loadConfig({ DISCORD_TOKEN: "t", CLIENT_SECRET: "s", SECRETS_KEY: KEY, ...env }, opts);
  return { problems, warnings, tuneProblems: tuneProblems.map(logRuleLine), cfg: { port: c.dashboard.port, apiMax: c.dashboard.rateLimit.apiMax, website: c.bot.website, queueMax: c.bot.maxQueueSize } };
}
/** 운영 설정값만 준다 */
const tune = (tunables: Record<string, string>) => load({}, { tunables });

test("숫자 뒤에 글자가 붙으면 문제다 (parseInt가 삼키던 것)", () => {
  assert.deepEqual(load({ DASHBOARD_PORT: "120junk" }).problems, [".env의 DASHBOARD_PORT 값이 잘못됨(120junk): 정수만 쓸 수 있음. 고친 뒤 다시 실행하세요"]);
  assert.deepEqual(tune({ RATE_LIMIT_API_MAX: "120junk" }).tuneProblems, ["RATE_LIMIT_API_MAX 값이 잘못됨(120junk): 정수만 쓸 수 있음"]);
});

// 설정값은 대시보드가 저장 전에 같은 검사로 거절한다. 그래도 DB에 틀린 값이 있으면(바깥에서 고침) 기동을 멈추지 않고 그 필드만 기본값이다
test("설정값의 문제는 기동을 멈추지 않고(tuneProblems) 그 필드만 기본값이다", () => {
  const { problems, tuneProblems, cfg } = tune({ RATE_LIMIT_API_MAX: "0", QUEUE_MAX_TRACKS: "300" });
  assert.deepEqual(problems, []);
  assert.equal(tuneProblems.length, 1);
  assert.deepEqual([cfg.apiMax, cfg.queueMax], [120, 300]);
});

test(".env에 남은 설정값 이름은 읽지 않고 경고만 한다", () => {
  const { warnings, cfg } = load({ OWNER_ID: "987654321098765432", RATE_LIMIT_API_MAX: "300", QUEUE_MAX_TRACKS: "100" });
  assert.equal(cfg.apiMax, 120);
  assert.deepEqual(warnings, [".env의 QUEUE_MAX_TRACKS는 이제 쓰지 않음. 운영자 패널의 재생 탭에서 입력하고 .env에서 삭제하세요", ".env의 RATE_LIMIT_API_MAX는 이제 쓰지 않음. 운영자 패널의 일반 탭에서 입력하고 .env에서 삭제하세요"]);
  assert.equal(load({ RATE_LIMIT_API_MAX: "300" }, { tunables: { RATE_LIMIT_API_MAX: "200" } }).cfg.apiMax, 200, "설정값 문서가 이긴다");
});

test("허용 범위를 벗어나면 문제다. 조용히 기본값으로 돌지 않는다", () => {
  assert.match(load({ DASHBOARD_PORT: "99999" }).problems.join(), /DASHBOARD_PORT.*65535 이하/);
  assert.equal(tune({ SSE_HEARTBEAT_SEC: "0" }).tuneProblems.length, 1, "0초 하트비트 같은 1ms급 타이머도 막는다");
});

test("주소 설정은 형식과 스킴을 본다", () => {
  assert.equal(tune({ WEBSITE: "그냥 글자" }).tuneProblems.length, 1);
  assert.equal(tune({ WEBSITE: "javascript:alert(1)" }).tuneProblems.length, 1, "http·https만");
  assert.equal(tune({ SPONSORBLOCK_API_BASE: "file:///etc" }).tuneProblems.length, 1, "요청을 보내는 주소도 같다");
  assert.deepEqual(tune({ WEBSITE: "https://example.com" }).tuneProblems, []);
});

test("대시보드 공개 주소는 origin만(경로, 사용자 정보, ?, # 없이), 여는 주소는 IP나 localhost만 받는다", () => {
  for (const url of ["https://example.com/musicbot", "https://user:pw@example.com", "https://example.com/?a=1", "https://example.com/#x", "https://example.com?", "https://example.com#", "ftp://example.com"]) assert.equal(load({ DASHBOARD_URL: url }).problems.length, 1, url);
  for (const url of ["https://example.com", "https://example.com/", "http://bot.example.com:33333"]) assert.deepEqual(load({ DASHBOARD_URL: url }).problems, [], url);
  for (const host of ["example.com", "0.0.0.0:33333", "eth0"]) assert.equal(load({ DASHBOARD_HOST: host }).problems.length, 1, host);
  for (const host of ["0.0.0.0", "::", "192.168.0.10", "::1", "localhost"]) assert.deepEqual(load({ DASHBOARD_HOST: host }).problems, [], host);
  assert.deepEqual(load({ DASHBOARD_ALLOW_PLAINTEXT: "yes" }).problems.length, 1, "true, false만");
});

// 틀린 색을 그대로 두면 임베드를 보낼 때마다 예외를 던진다. 그 필드는 기본 색으로 돈다
test("임베드 색은 #RRGGBB만 받는다", () => {
  assert.deepEqual(tune({ EMBED_COLOR: "#2743d2" }).tuneProblems, []);
  for (const bad of ["blue", "#12345", "2743D2", "#GGGGGG"]) assert.equal(tune({ EMBED_COLOR: bad }).tuneProblems.length, 1, bad);
  assert.equal(loadConfig({ DISCORD_TOKEN: "t" }).config.bot.embedColor, "#2743D2", "비우면 기본 색");
});

test("비워 두는 것은 기본값을 쓰겠다는 뜻이라 통과한다", () => {
  const { problems, tuneProblems, cfg } = load({ DASHBOARD_PORT: "" }, { tunables: { WEBSITE: "", RATE_LIMIT_API_MAX: "  ", QUEUE_MAX_TRACKS: "" } });
  assert.deepEqual([problems, tuneProblems], [[], []]);
  assert.deepEqual(cfg, { port: 33333, apiMax: 120, website: null, queueMax: 250 });
});

test("대기열 상한은 0(끔)이거나 25 이상이다", () => {
  assert.match(tune({ QUEUE_MAX_TRACKS: "10" }).tuneProblems.join(), /QUEUE_MAX_TRACKS/, "사전 캐싱 버퍼보다 작은 대기열은 막는다");
  assert.equal(tune({ QUEUE_MAX_TRACKS: "0" }).cfg.queueMax, 0);
  assert.equal(tune({ QUEUE_MAX_TRACKS: "25" }).cfg.queueMax, 25);
  assert.equal(tune({ QUEUE_MAX_TRACKS: "-1" }).tuneProblems.length, 1);
});

test("범위 안의 값은 그대로 쓴다", () => {
  const { problems, tuneProblems, cfg } = load({ DASHBOARD_PORT: "40000" }, { tunables: { RATE_LIMIT_API_MAX: "300" } });
  assert.deepEqual([problems, tuneProblems], [[], []]);
  assert.equal(cfg.port, 40000);
  assert.equal(cfg.apiMax, 300);
});

// 모르는 브라우저 이름을 yt-dlp에 넘기면 사용법 오류로 끝나 모든 곡 찾기가 실패한다
test("쿠키 출처는 file이거나 yt-dlp가 받는 브라우저 이름이다(프로필 모양은 그대로 둔다)", () => {
  assert.match(tune({ COOKIES_SOURCE: "none" }).tuneProblems.join(), /COOKIES_SOURCE 값이 잘못됨\(none\): file 또는 브라우저 이름/);
  for (const ok of ["file", "FILE", "chrome", "Firefox", "chrome:Profile 1", "chromium+gnomekeyring:Work", "whale"]) {
    assert.deepEqual(tune({ COOKIES_SOURCE: ok }).tuneProblems, [], ok);
  }
  const { config: c } = loadConfig({ DISCORD_TOKEN: "t" }, { tunables: { COOKIES_SOURCE: "chrome:Profile 1" } });
  assert.equal(c.ytdlp.cookiesFromBrowser, "chrome:Profile 1");
});

// 클라이언트 이름은 yt-dlp 추출기 인자(youtube:player_client=…)에 그대로 들어간다. ; 가 끼면 인자가 늘어난다
test("유튜브 클라이언트 이름은 영문 소문자, 숫자, _만", () => {
  assert.equal(tune({ YTDLP_PLAYER_CLIENTS: "web;formats=x" }).tuneProblems.length, 1);
  const { config: c } = loadConfig({}, { tunables: { YTDLP_PLAYER_CLIENTS: "Web_Embedded, tv,web_embedded" } });
  assert.deepEqual(c.ytdlp.playerClients, ["web_embedded", "tv"]);
});

test("문제는 첫 하나에서 멈추지 않고 모두 모은다", () => {
  const { problems } = load({ DASHBOARD_PORT: "x", DASHBOARD_URL: "y", GUILD_ID: "loud" });
  assert.equal(problems.length, 3);
  assert.ok(problems.some((one) => /GUILD_ID/.test(one)));
});

test("로그 레벨은 운영 설정값이다. 일반 탭의 로그 설정에서 고치고, .env의 이름은 옮긴 이름으로 알린다. 틀린 값은 그 필드만 기본값으로 둔다", () => {
  const { config: c, tuneProblems } = loadConfig({}, { tunables: { LOG_LEVEL: "debug", LOG_CONSOLE_LEVEL: "warn" } });
  assert.deepEqual([c.logging.level, c.logging.consoleLevel, tuneProblems], ["debug", "warn", []]);
  assert.deepEqual([loadConfig({}).config.logging.level, loadConfig({}).config.logging.consoleLevel], ["info", ""], "기본: info, 터미널은 기록 레벨과 같다");
  const bad = loadConfig({}, { tunables: { LOG_LEVEL: "loud" } });
  assert.equal(bad.config.logging.level, "info");
  assert.equal(bad.tuneProblems.length, 1);
  const fromEnv = loadConfig({ DISCORD_TOKEN: "t", CLIENT_SECRET: "s", SECRETS_KEY: KEY, LOG_LEVEL: "debug", LOG_CONSOLE_LEVEL: "info" });
  assert.equal(fromEnv.config.logging.level, "info", ".env의 값은 읽지 않는다");
  const { warnings } = fromEnv;
  assert.deepEqual(warnings, [".env의 LOG_LEVEL, LOG_CONSOLE_LEVEL은 이제 쓰지 않음. 운영자 패널의 일반 탭에서 입력하고 .env에서 삭제하세요"]);
});

test("자격증명: 봇 토큰, 클라이언트 ID, 시크릿이 없으면 문제(빈 것만 가리킨다). 운영자 ID 는 없어도 경고하지 않는다(앱 소유자로 정한다)", () => {
  const bare = loadConfig({ SECRETS_KEY: KEY });
  assert.deepEqual(bare.problems, ['비어 있는 필수 값: DISCORD_TOKEN, CLIENT_SECRET. README의 "설정" 절과 .env.example의 주석을 참고해 userdata/.env에 채운 뒤 다시 실행하세요.']);
  assert.match(loadConfig({ DISCORD_TOKEN: "t", SECRETS_KEY: KEY }).problems[0], /^비어 있는 필수 값: CLIENT_SECRET\./);
  assert.deepEqual(bare.warnings, []);
  assert.deepEqual(load({ OWNER_ID: "987654321098765432" }).warnings, []);
});

test("디스코드 ID: 서버 ID는 형식이 틀리면 멈추고(서버 ID를 비워 전역 배포로 돌리지 않는다), 운영자 ID는 경고만 하고 값을 둔다. 앱 ID는 .env에서 읽지 않는다(봇 토큰으로 읽는다)", () => {
  assert.deepEqual(load({ OWNER_ID: "987654321098765432" }, { envFileNames: ["CLIENT_ID"] }).warnings, [".env의 CLIENT_ID는 봇이 읽지 않는 이름. 오타이거나 예전 설정이면 .env에서 삭제하세요(쓰는 이름은 .env.example 참고)"]);
  const guild = loadConfig({ DISCORD_TOKEN: "t", CLIENT_SECRET: "s", SECRETS_KEY: KEY, GUILD_ID: "1234" });
  assert.deepEqual(guild.problems, [".env의 GUILD_ID 값이 잘못됨(1234): 디스코드 서버 ID 형식(17 ~ 20자리 숫자)이 아님. 고친 뒤 다시 실행하세요"]);
  assert.equal(loadConfig({ DISCORD_TOKEN: "t", GUILD_ID: "112233445566778899" }).config.discord.guildId, "112233445566778899");
  const owner = loadConfig({ DISCORD_TOKEN: "t", CLIENT_SECRET: "s", SECRETS_KEY: KEY, OWNER_ID: "owner" });
  assert.deepEqual(owner.problems, []);
  assert.deepEqual(owner.warnings, ["OWNER_ID 값이 디스코드 사용자 ID 형식(17 ~ 20자리 숫자)이 아님(owner). 대시보드 운영자 패널과 /system에 아무도 들어갈 수 없음"]);
  assert.equal(owner.config.dashboard.ownerId, "owner");
  const some = loadConfig({ DISCORD_TOKEN: "t", CLIENT_SECRET: "s", SECRETS_KEY: KEY, OWNER_ID: "987654321098765432, x" });
  assert.deepEqual(some.warnings, ["OWNER_ID 값이 디스코드 사용자 ID 형식(17 ~ 20자리 숫자)이 아님(x). 그 값은 아무와도 맞지 않음"], "쉼표 목록은 틀린 값만 가리킨다");
});

test(".env.example의 이름은 모두 봇이 읽는 이름이다(예시를 그대로 쓰면 읽지 않는 이름 경고가 없다)", () => {
  const names = Object.keys(parseEnv(fs.readFileSync(path.join(ROOT, ".env.example"), "utf8")));
  assert.ok(names.length > 10, `${names.length}개`);
  const { warnings } = load({ OWNER_ID: "987654321098765432" }, { envFileNames: names });
  assert.deepEqual(warnings, []);
});

test(".env 파일에 봇이 읽지 않는 이름이 있으면(오타, 예전 설정) 경고한다. 쓰는 이름 목록 없이 읽어 본 이름과 견준다", () => {
  const env = { OWNER_ID: "987654321098765432", SPOTIFY_CLIENT_SECRET: "x", DASHBORD_PORT: "1" };
  const { warnings } = load(env, { envFileNames: ["OWNER_ID", "SPOTIFY_CLIENT_SECRET", "DASHBORD_PORT", "DASHBOARD_PORT"] });
  assert.deepEqual(warnings, [".env의 SPOTIFY_CLIENT_SECRET, DASHBORD_PORT는 봇이 읽지 않는 이름. 오타이거나 예전 설정이면 .env에서 삭제하세요(쓰는 이름은 .env.example 참고)"]);
  assert.deepEqual(load(env).warnings, [], "셸이 준 환경 변수(.env 파일에 없는 이름)는 보지 않는다");
  const { config: c } = loadConfig({ SPOTIFY_CLIENT_SECRET: "x", LASTFM_API_KEY: "y" });
  assert.deepEqual([c.spotify.clientSecret, c.sources.lastfmKey], [null, null], "예전 이름의 값은 쓰지 않는다");
});

test("개발 서버 허용(DASHBOARD_DEV_ORIGIN)은 실행기가 넘긴 값으로만 켜지고, .env에 적혀 있으면 읽지 않는 이름으로 알린다", () => {
  assert.equal(loadConfig({ DASHBOARD_DEV_ORIGIN: "true" }).config.dashboard.devOrigin, true, "실행기(scripts/dev)가 넘긴 값");
  assert.equal(loadConfig({}).config.dashboard.devOrigin, false);
  assert.deepEqual(load({}, { envFileNames: ["DASHBOARD_DEV_ORIGIN"] }).warnings, [".env의 DASHBOARD_DEV_ORIGIN은 봇이 읽지 않는 이름. 오타이거나 예전 설정이면 .env에서 삭제하세요(쓰는 이름은 .env.example 참고)"]);
});

test(".env가 없으면 그 문제 하나만 알린다", () => {
  assert.deepEqual(loadConfig({}, { envFileFound: false }).problems, ["userdata/.env 파일이 없음. 봇을 실행하면 .env.example로 만들고 비밀 키를 채움. 그 뒤 파일 안의 주석을 참고해 [필수] 값을 채우세요"]);
});

test("SECRETS_KEY: 비었거나 32바이트 base64가 아니면 만드는 명령과 함께 멈춘다", () => {
  const empty = load({ SECRETS_KEY: "" }).problems;
  assert.equal(empty.length, 1);
  assert.match(empty[0], /^SECRETS_KEY가 비어 있음\(비밀값 암호화 키\)\. 만들기: node -e .*randomBytes\(32\).* 다시 입력해야 함$/);
  for (const wrong of ["짧다", Buffer.alloc(16).toString("base64"), `${KEY}x`]) {
    assert.match(load({ SECRETS_KEY: wrong }).problems.join(), /SECRETS_KEY가 base64로 인코딩한 32바이트가 아님/, wrong);
  }
  assert.deepEqual(load({}).problems, []);
});

test("불러와도 멈추지 않는다. 문제는 목록으로 따로 내보내고 설정 값에는 섞이지 않는다", () => {
  const probe = "import('./src/config/index.ts').then((m) => console.log('CFG:' + JSON.stringify({ problems: m.problems.map(String), keys: Object.keys(m.default).includes('problems') })));";
  const r = spawnSync(process.execPath, ["-e", probe], { cwd: ROOT, encoding: "utf8", env: { ...process.env, DISCORD_TOKEN: "t", DASHBOARD_PORT: "abc" } });
  assert.equal(r.status, 0);
  const out = JSON.parse(/CFG:(\{.*\})/.exec(r.stdout)?.[1] ?? "null");
  // 자식은 저장소의 .env를 읽는다. 있고 없고에 따라 다른 문제가 더 붙을 수 있어 넣은 값의 문제만 센다(문제는 로그 문구라 넘기기 전에 글로 변환한다)
  assert.equal(out.problems.filter((p: string) => /DASHBOARD_PORT/.test(p)).length, 1);
  assert.equal(out.keys, false);
});

test("기동 첫 줄: 경고는 찍고 지나가고, 문제가 있으면 전부 찍고 멈춘다", () => {
  const exits: number[] = [];
  const seen: string[] = [];
  const out = { warn: (line: LogText) => seen.push(`warn ${renderLogText(line)}`), error: (line: LogText) => seen.push(`error ${renderLogText(line)}`) };
  // 테스트용 디스크립터: 코드와 글이 같다
  const text = (code: string) => logText(`test.${code}`, {}, () => code);

  const exit = (code: number) => exits.push(code);
  stopOnConfigProblems({ warnings: [text("w")], problems: [] }, out, exit);
  assert.deepEqual(exits, []);
  stopOnConfigProblems({ warnings: [], problems: [text("a"), text("b")] }, out, exit);
  assert.deepEqual(exits, [78], "설정이 틀림: 고치기 전에는 다시 켜도 같다");
  assert.deepEqual(seen, ["warn w", "error a", "error b"]);
});
