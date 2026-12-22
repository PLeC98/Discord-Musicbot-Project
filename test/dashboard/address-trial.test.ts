// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/address-trial.ts, routes/auth.ts: 새 대시보드 주소의 시험. 바꾼 운영자가 새 주소로 로그인해야 확정되고, 그 밖의 모든 끝(시간 초과, 열지 못함, 도중에 봇이 끝남)은 원래 주소로 돌아간다.
// 연결 파일은 임시 폴더, 디스코드 HTTP는 가짜

import { test, after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import session from "express-session";
import config, { reloadConnection } from "../../src/config/index.ts";
import { savedConnection } from "../../src/config/connection.ts";
import { updateConnection } from "../../src/config/connection-save.ts";
import { createKeyFile, newSecretsKey } from "../../src/infra/secret-key.ts";
import { useAppId } from "../../src/infra/app-id.ts";
import { L } from "../../src/infra/log/text.ts";
import * as secrets from "../../src/store/secrets.ts";
import { _setAppOwners } from "../../src/usecases/app-owners.ts";
import { beginTrial, openBundle, openUrls, revertTrial, settleTrial, trialOpened, trialState, trialUrl, TRIAL_MS, _resetTrial } from "../../src/dashboard/address-trial.ts";
import { createApp } from "../../src/dashboard/index.ts";
import { createPlayerStream } from "../../src/dashboard/player-stream.ts";
import { createAuthRouter } from "../../src/dashboard/routes/auth.ts";
import type { DiscordHttp } from "../../src/dashboard/discord-api.ts";
import { personalApp } from "../helpers/app-owners.ts";
import { cookieJar } from "../helpers/cookie-jar.ts";
import { fake, fakeBot } from "../helpers/fake.ts";
import { baseUrl, listenForFetch } from "../helpers/listen.ts";
import { openTempStore } from "../helpers/temp-store.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "address-trial-"));
const NAMES = ["SECRETS_KEY", "DISCORD_TOKEN", "CLIENT_SECRET", "DASHBOARD_URL", "DASHBOARD_PORT", "DASHBOARD_HOST", "DASHBOARD_TRUST_PROXY"] as const;
const shell = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
const NEW = { url: "https://music.example.com", port: 4000, host: "127.0.0.1", trustProxy: "" };
const OLD = { url: "http://localhost:33333", port: 33333, host: "", trustProxy: "" };
let n = 0;
let files = { secretKey: "", connection: "" };
let restarts = 0;
const restart = () => void restarts++;
// 다시 켠 봇처럼: 진행 중인 시험을 잊고 파일을 다시 읽는다
const boot = () => {
  _resetTrial();
  reloadConnection(files);
  beginTrial(restart);
};
const save = (bundle = NEW, by = "owner") => updateConnection((saved) => ({ ...saved, trial: { bundle, by, begun: false } }));

beforeEach(() => {
  for (const name of NAMES) delete process.env[name];
  const dir = path.join(root, String(++n));
  fs.mkdirSync(dir);
  files = { secretKey: path.join(dir, "secret.key"), connection: path.join(dir, "connection.dat") };
  createKeyFile(files.secretKey);
  restarts = 0;
  _setAppOwners(personalApp("owner"));
  boot();
});
afterEach(() => _resetTrial());
after(() => {
  _setAppOwners(null);
  for (const [name, value] of Object.entries(shell)) if (value !== undefined) process.env[name] = value;
  reloadConnection({ secretKey: path.join(root, "none"), connection: path.join(root, "none") });
  fs.rmSync(root, { recursive: true, force: true });
});

test("저장만 해서는 아무것도 바뀌지 않는다. 다음 기동이 새 주소로 열고, 링크가 쓰는 설정에는 원래 주소가 남는다", () => {
  save();
  assert.deepEqual([openBundle(), trialUrl(), trialState()?.state], [OLD, null, "waiting"]);
  boot();
  assert.deepEqual([openBundle(), config.dashboard.url, openUrls()], [NEW, OLD.url, [OLD.url, NEW.url]]);
  trialOpened(true);
  assert.equal(trialState()?.state, "running");
  assert.ok((trialState()?.leftMs ?? 0) > TRIAL_MS - 5000);
});

test("확정되기 전에 봇이 끝나면 다음 기동은 원래 주소다", () => {
  save();
  boot();
  boot();
  assert.deepEqual([openBundle(), trialState(), savedConnection()?.trial], [OLD, null, undefined]);
});

test("바꾼 운영자가 새 주소로 로그인하면 확정된다. 다른 사람, 원래 주소로 한 로그인은 세지 않는다", () => {
  save();
  boot();
  trialOpened(true);
  settleTrial("owner", OLD.url);
  settleTrial("someone", NEW.url);
  assert.equal(trialState()?.state, "running");
  settleTrial("owner", NEW.url);
  assert.deepEqual([trialState(), config.dashboard.url, config.dashboard.port, config.dashboard.host, openUrls()], [null, NEW.url, 4000, "127.0.0.1", [NEW.url]]);
  boot();
  assert.deepEqual([openBundle(), restarts], [NEW, 0]);
});

test("그사이 운영자가 아니게 된 사람의 로그인은 확정하지 않는다", () => {
  save();
  boot();
  trialOpened(true);
  _setAppOwners(personalApp("next"));
  settleTrial("owner", NEW.url);
  assert.equal(trialState()?.state, "running");
});

test("시간이 지나면 되돌리고 다시 시작한다. 그 뒤의 로그인은 확정하지 않는다", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  save();
  boot();
  trialOpened(true);
  t.mock.timers.tick(TRIAL_MS - 1);
  assert.equal(restarts, 0);
  t.mock.timers.tick(1);
  assert.deepEqual([restarts, trialState()?.state, savedConnection()?.trial], [1, "over", undefined]);
  settleTrial("owner", NEW.url);
  assert.equal(savedConnection()?.values.DASHBOARD_URL, undefined);
  boot();
  assert.deepEqual(openBundle(), OLD);
});

test("새 주소로 대시보드를 열지 못하면 바로 되돌린다. 저장만 한 것을 취소하면 다시 시작하지 않는다", () => {
  save();
  boot();
  trialOpened(false);
  assert.deepEqual([restarts, savedConnection()?.trial], [1, undefined]);
  boot();
  save();
  revertTrial(L.dashboard.addressTrialCancelled({ by: "owner" }));
  assert.deepEqual([restarts, trialState()], [1, null]);
});

test("여는 도중에 되돌렸으면 다 열린 뒤에도 시험을 시작하지 않는다", () => {
  save();
  boot();
  revertTrial(L.dashboard.addressTrialCancelled({ by: "owner" }));
  trialOpened(true);
  assert.deepEqual([trialState()?.state, trialState()?.leftMs, restarts], ["over", null, 1]);
});

test("되돌리기를 저장하지 못했을 때: 시험 중이면 되돌리고(다음 기동이 버린다), 시작하기 전이면 실패를 알린다", () => {
  const block = () => fs.mkdirSync(path.join(`${files.connection}.part`, "x"), { recursive: true });
  save();
  block();
  assert.equal(revertTrial(L.dashboard.addressTrialCancelled({ by: "owner" })), false);
  assert.deepEqual([trialState()?.state, restarts], ["waiting", 0]);
  fs.rmSync(`${files.connection}.part`, { recursive: true });
  boot();
  trialOpened(true);
  block();
  assert.equal(revertTrial(L.dashboard.addressTrialCancelled({ by: "owner" })), true);
  assert.deepEqual([trialState()?.state, restarts], ["over", 1]);
});

test("시험 중에 연결 파일을 읽지 못하게 되면 빈 내용으로 덮어쓰지 않는다", () => {
  save();
  boot();
  trialOpened(true);
  fs.writeFileSync(files.connection, "broken");
  reloadConnection(files);
  settleTrial("owner", NEW.url);
  revertTrial(L.dashboard.addressTrialTimedOut({ minutes: 10 }));
  assert.equal(fs.readFileSync(files.connection, "utf8"), "broken");
  assert.equal(restarts, 1);
});

test("환경 변수로 주소를 정했으면 저장된 새 주소를 버린다", () => {
  save();
  process.env.DASHBOARD_PORT = "5000";
  boot();
  assert.deepEqual([openBundle().port, trialState()], [5000, null]);
});

test("시험 중에 저장하지 못하는 폴더면 새 주소로 켜지 않는다(켤 때마다 되풀이하지 않게)", () => {
  save();
  _resetTrial();
  // 임시 파일의 자리에 폴더가 있으면 쓰지 못한다
  fs.mkdirSync(path.join(`${files.connection}.part`, "x"), { recursive: true });
  beginTrial(restart);
  assert.deepEqual(openBundle(), OLD);
});

// 로그인: 시험 중인 새 주소로 연 로그인만 새 주소로 돌아오고, 그 로그인이 시험을 확정한다
async function loginServer(t: { after: (run: () => void) => void }) {
  useAppId("123456789012345678");
  secrets._useKey(newSecretsKey());
  const sent: string[] = [];
  const http = {
    async post(url: string, body: URLSearchParams) {
      sent.push(`${body.get("redirect_uri")} ${body.get("client_secret")}`);
      return { data: { access_token: url, token_type: "Bearer" } };
    },
    get: async () => ({ data: { id: "owner", username: "owner", global_name: null, avatar: null } }),
  };
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(session({ secret: "test", resave: false, saveUninitialized: false }));
  app.use("/auth", createAuthRouter({ http: fake<DiscordHttp>(http) }));
  const server = await listenForFetch(app);
  t.after(() => {
    server.close();
    secrets._useKey();
  });
  // host: 브라우저가 연 이름(프록시가 X-Forwarded-Host로 알린다)
  const browser = (host: string) => {
    const jar = cookieJar();
    return async (at: string) => {
      const res = await fetch(baseUrl(server) + at, { redirect: "manual", headers: { cookie: jar.header(), "x-forwarded-host": host } });
      jar.take(res);
      return res.headers.get("location") ?? "";
    };
  };
  return { browser, sent };
}
const callbackIn = (location: string) => new URL(location).searchParams.get("redirect_uri");
const stateIn = (location: string) => new URL(location).searchParams.get("state");

test("로그인: 새 주소로 열면 새 주소로 돌아와 확정하고, 그 밖의 이름은 원래 주소로 보낸다. 시크릿은 쓸 때마다 읽는다", async (t) => {
  const { browser, sent } = await loginServer(t);
  save({ ...NEW, url: "http://new.lan:4000" });
  boot();
  trialOpened(true);

  const stranger = browser("192.168.0.9");
  assert.equal(await stranger("/auth/login"), `${OLD.url}/auth/login?moved=1`);
  assert.equal(callbackIn(await browser("localhost:33333")("/auth/login")), `${OLD.url}/auth/callback`);

  const fresh = browser("new.lan:4000");
  const began = await fresh("/auth/login");
  assert.equal(callbackIn(began), "http://new.lan:4000/auth/callback");
  config.discord.clientSecret = "changed";
  assert.equal(await fresh(`/auth/callback?code=abc&state=${stateIn(began)}`), "/dashboard");
  assert.deepEqual(sent, ["http://new.lan:4000/auth/callback changed"]);
  assert.deepEqual([trialState(), config.dashboard.url], [null, "http://new.lan:4000"]);
});

test("로그인: 접속 정보 카드의 링크(trial=1)는 프록시가 이름을 바꿔도 새 주소로 로그인한다. 시험이 없으면 무시한다", async (t) => {
  const { browser } = await loginServer(t);
  assert.equal(await browser("127.0.0.1")("/auth/login?trial=1"), `${OLD.url}/auth/login?trial=1&moved=1`);
  save({ ...NEW, url: "http://new.lan:4000" });
  boot();
  trialOpened(true);
  const hidden = browser("127.0.0.1");
  assert.equal(await hidden("/auth/login?trial=1"), "http://new.lan:4000/auth/login?trial=1&moved=1");
  assert.equal(callbackIn(await hidden("/auth/login?trial=1&moved=1")), "http://new.lan:4000/auth/callback");
});

test("로그인: 새 주소가 원래 주소로 넘기고 있으면 로그인은 되지만 확정하지 않는다", async (t) => {
  const { browser } = await loginServer(t);
  save();
  boot();
  config.dashboard.url = "http://old.example.com";
  trialOpened(true);
  // 새 주소의 요청이 모두 원래 이름으로 온다
  const old = browser("old.example.com");
  const began = await old("/auth/login?trial=1&moved=1");
  assert.equal(callbackIn(began), `${NEW.url}/auth/callback`);
  assert.equal(await old(`/auth/callback?code=abc&state=${stateIn(began)}`), "/dashboard");
  assert.equal(trialState()?.state, "running");
});

test("로그인: 원래 주소로 시작한 로그인은 시험 중에도 확정하지 않는다", async (t) => {
  const { browser, sent } = await loginServer(t);
  save({ ...NEW, url: "http://new.lan:4000" });
  boot();
  trialOpened(true);
  const old = browser("localhost:33333");
  const began = await old("/auth/login");
  assert.equal(await old(`/auth/callback?code=abc&state=${stateIn(began)}`), "/dashboard");
  assert.match(sent[0], /^http:\/\/localhost:33333\/auth\/callback /);
  assert.equal(trialState()?.state, "running");
});

test("대시보드 앱: 시험하는 동안에는 두 주소를 모두 받고 HSTS를 붙이지 않는다. 확정하면 새 주소만 받는다", async (t) => {
  const store = openTempStore("address-trial-app-");
  save();
  boot();
  const app = createApp(fakeBot({ client: { user: null, isReady: () => false } }), { stream: createPlayerStream(), deployCommands: () => assert.fail("등록하지 않는다"), sessionMiddleware: (req, _res, next) => ((req.session = fake<typeof req.session>({})), next()) });
  const server = await listenForFetch(app, "127.0.0.1");
  t.after(() => {
    server.close();
    store.close();
  });
  const open = async (host: string) => {
    const res = await fetch(`${baseUrl(server)}/api/bot`, { headers: { "x-forwarded-host": host, "x-forwarded-proto": "https" } });
    return [res.status, res.headers.get("strict-transport-security")];
  };
  assert.deepEqual(
    [await open("music.example.com"), await open("localhost"), await open("evil.com")],
    [
      [200, null],
      [200, null],
      [403, null],
    ],
  );
  trialOpened(true);
  settleTrial("owner", NEW.url);
  assert.deepEqual(
    [await open("music.example.com"), await open("evil.com")],
    [
      [200, "max-age=31536000"],
      [403, null],
    ],
  );
});
