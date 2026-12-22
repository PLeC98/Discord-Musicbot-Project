// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/config/schema: 설정 문서 검사 문구를 고정한다(zod 스키마).
//
// 문구는 무엇을 고쳐야 하는지까지 알려 주므로 한 글자도 바뀌면 안 된다. 입력마다 나오는 문구 목록을 순서까지 적었다(검사는 규칙 문제를 내고, 여기서는 로그 언어로 변환해 비교한다).
// 여러 문제가 겹치면 필드 검사가 먼저, 교차 검사(이름, 필드끼리 비교)가 뒤에 나온다. 틀린 문서를 읽었을 때 어떻게 도는지는 아래 셋째 그룹이 본다.

import { test, after } from "node:test";
import assert from "node:assert/strict";

import * as genreConfig from "../../src/config/genres.ts";
import * as statusConfig from "../../src/config/status.ts";
import * as aiConfig from "../../src/config/ai.ts";
import { promptProblems } from "../../src/config/schema/ai-prompt.ts";
import { useDocument, useDefaultDocuments } from "../helpers/config-docs.ts";
import sink from "../../src/infra/log/sink.ts";
import { PROVIDERS } from "../../src/autoplay/assist/index.ts";
import { logRuleLine } from "../../src/rules/text/index.ts";
// 제공자가 늘어도 문구 표가 안 깨지게 목록에서 만든다

// [이름, 입력, 지금 나오는 문구]
type Case = [name: string, input: unknown, want: string[]];

const GENRES: Case[] = [
  ["장르가 없다", {}, []],
  ["켜고 끄는 값이 참, 거짓이 아니다", { enabled: "yes" }, ["자동재생 켜기: true 또는 false여야 해요"]],
  [
    "공백뿐인 이름, 숫자 이름, 이모지가 아닌 값",
    {
      genres: {
        80: {
          sources: [
            {
              type: "keyword",
              keywords: ["x"],
            },
          ],
        },
        "  ": {
          sources: [
            {
              type: "keyword",
              keywords: ["x"],
            },
          ],
        },
        가요: {
          sources: [
            {
              type: "keyword",
              keywords: ["x"],
            },
          ],
          emoji: "xx",
        },
      },
    },
    ["가요: 장르 이모지는 이모지 한 글자나 봇의 앱 이모지(<:이름:id>) 하나여야 해요", '"80": 숫자만으로 된 식별자는 순서가 어긋나요. "80s"처럼 글자를 붙여 주세요', "장르 식별자가 비어 있어요"],
  ],
  [
    "맨 위 keywords, 소스 없음",
    {
      genres: {
        옛모양: {
          keywords: ["a"],
        },
      },
    },
    ["옛모양: 맨 위 keywords:는 더 이상 쓰지 않아요. sources:로 옮겨 주세요. sources: [{ type: keyword, keywords: [...] }]", "옛모양: 출처가 하나는 있어야 해요"],
  ],
  [
    "소스 필드 문제",
    {
      genres: {
        소스: {
          sources: [
            null,
            {
              type: "nope",
            },
            {
              type: "keyword",
            },
            {
              type: "lbradio",
              tags: ["a"],
              mode: "insane",
            },
            {
              type: "anisongdb",
              songTypes: ["opening", "bad"],
            },
            {
              type: "keyword",
              keywords: ["x"],
              weight: 0,
              yearFrom: 2020,
              yearTo: 2000,
              minScore: -1,
              minLength: 300,
              maxLength: 60,
            },
          ],
        },
      },
    },
    [
      "소스의 1번째 출처: 종류와 값을 입력해야 해요",
      "소스의 2번째 출처: 알 수 없는 종류(nope)예요. 쓸 수 있는 것: 키워드, Last.fm, ListenBrainz Radio, AnimeThemes, AnisongDB, VocaDB, UtaiteDB, TouhouDB, 스포티파이 재생목록, 유튜브 재생목록",
      "소스의 3번째 출처(키워드): 검색어 입력란이 비어 있어요",
      '소스의 4번째 출처(ListenBrainz Radio): 모드에 "insane" 값은 쓸 수 없어요. 쓸 수 있는 것: easy, medium, hard',
      '소스의 5번째 출처(AnisongDB): 주제가 종류에 "bad" 값은 쓸 수 없어요. 쓸 수 있는 것: opening, ending, insert',
      "소스의 6번째 출처: 가중치는 1 이상이어야 해요",
      "소스의 6번째 출처: 최소 평가 점수는 0 이상이어야 해요",
      "소스의 6번째 출처: 시작 연도가 끝 연도보다 늦어요",
      "소스의 6번째 출처: 최소 길이가 최대 길이보다 길어요",
    ],
  ],
  [
    "기본값 문제",
    {
      genres: {
        가요: {
          sources: [
            {
              type: "keyword",
              keywords: ["x"],
            },
          ],
        },
      },
      defaults: {
        prefetchCount: 0,
        minDurationSec: -1,
        maxDurationSec: 0,
      },
    },
    ["대기열에 미리 넣을 곡 수는 1 이상이어야 해요", "최소 길이는 0초 이상이어야 해요", "최대 길이는 비워 두거나 0초보다 길게 입력해야 해요"],
  ],
  [
    "기본값 길이 범위가 뒤집힘",
    {
      genres: {
        가요: {
          sources: [
            {
              type: "keyword",
              keywords: ["x"],
            },
          ],
        },
      },
      defaults: {
        minDurationSec: 300,
        maxDurationSec: 60,
      },
    },
    ["최소 길이가 최대 길이보다 길어요"],
  ],
];

const STATUSES: Case[] = [
  [
    "켜고 끄는 값이 참, 거짓이 아니다, interval이 작다",
    {
      enabled: 1,
      interval: 5,
    },
    ["상태 문구 켜기: true 또는 false여야 해요", "문구 변경 주기는 10초 이상 86400초 이하여야 해요"],
  ],
  [
    "문구 모양",
    {
      messages: [
        42,
        {
          text: "",
        },
        {
          text: "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        },
        {
          text: "ok",
          type: "Streaming",
        },
      ],
    },
    ["기본 문구: 문구는 글자로 적거나 text/type으로 나눠 적어야 해요", "기본 문구: 빈 문구가 있어요", '기본 문구: 문구가 128자를 넘어요("xxxxxxxxxxxxxxxxxxxx…")', '기본 문구: "Streaming"은 쓸 수 없는 활동 종류예요(Playing, Listening, Watching, Competing, Custom)'],
  ],
  [
    "special이 표가 아니다",
    {
      messages: ["ok"],
      special: ["a"],
    },
    ["special은 이름을 붙인 목록이어야 해요"],
  ],
  [
    "special 이름, 조건, 범위",
    {
      messages: ["ok"],
      special: {
        2026: {
          time: "22:00 ~ 06:00",
          messages: ["a"],
        },
        " ": {
          date: "12-24 ~ 12-26",
          messages: ["a"],
        },
        빈것: null,
        조건없음: {
          messages: ["a"],
        },
        범위: {
          date: "1-1 ~ 12-31",
          time: "25:00 ~ 01:00",
          lunar: "01-01",
          messages: ["a"],
        },
        숫자: {
          date: 1224,
          messages: [],
        },
      },
    },
    ["빈것: 내용이 비어 있어요", "조건없음: 양력, 음력, 시간대 중 하나는 설정해야 해요", '범위의 양력: "1-1"는 MM-DD 두 자리로 적어야 해요', '범위의 음력: "12-24 ~ 12-26"처럼 ~로 나눠 적어야 해요', '범위의 시간대: "25:00"는 HH:MM 두 자리로 적어야 해요', "숫자의 양력: 글자로 적어야 해요", "숫자: 문구가 하나는 있어야 해요", '"2026": 숫자만으로 된 이름은 순서가 어긋나요. "2026년"처럼 글자를 붙여 주세요', "일정 이름이 비어 있어요"],
  ],
];

const AIS: Case[] = [
  [
    "켰는데 모르는 provider",
    {
      provider: "nope",
      enabled: true,
    },
    [`프로바이더는 ${PROVIDERS.join(", ")} 중 하나여야 해요`, "모델을 선택하거나 입력해야 해요"],
  ],
  ["켰는데 provider를 선택하지 않았다", { enabled: true, provider: "off" }, ["AI 보조를 켜려면 프로바이더를 선택해야 해요"]],
  ["enabled는 참이나 거짓", { enabled: "yes", provider: "off" }, ["AI 보조 켜기: true 또는 false여야 해요"]],
  ["꺼 두면 나머지 필드는 따지지 않는다", { enabled: false, provider: "nope", timeoutMs: "x" }, []],
  [
    "custom에 baseUrl 없음, model 없음",
    {
      provider: "custom",
    },
    ["커스텀 프로바이더는 엔드포인트 주소를 입력해야 해요", "모델을 선택하거나 입력해야 해요"],
  ],
  [
    "custom baseUrl이 http가 아님",
    {
      provider: "custom",
      baseUrl: "ftp://x",
      model: "m",
    },
    ["엔드포인트 주소는 http:// 또는 https://로 시작해야 해요"],
  ],
  [
    "필드 모양",
    {
      provider: "off",
      temperature: 1,
      timeoutMs: 10,
      batchSize: 99,
      skipConfident: "false",
      extra: 3,
      prompt: "x",
      project: 1,
      location: [],
      params: ["a"],
      hideModels: [1],
      promptNames: [2],
      list: [],
    },
    [
      "temperature는 params 아래에 모델별로 적어요",
      "타임아웃(초): 1~600 사이여야 해요",
      "요청 하나에 보낼 곡 수: 1~50 사이여야 해요",
      "일치하는 곡은 검증 건너뛰기: true 또는 false여야 해요",
      "추가 파라미터는 한 줄에 하나씩 적어야 해요",
      "프롬프트는 AI 보조 탭의 프롬프트 입력란에 적어요. AI 설정의 prompt 필드는 쓰이지 않아요",
      "프로젝트 ID는 글자로 적어야 해요",
      "리전은 글자로 적어야 해요",
      "파라미터 설정은 모델별로 파라미터 이름과 값을 짝지어 적어야 해요",
      '목록에서 모델 숨기기: 글자 목록이어야 해요(예: ["*sora*", "gpt-3.5*"])',
      "섹션 이름은 글자 목록이어야 해요",
      "후보 목록 설정은 이름:값 형식이어야 해요",
    ],
  ],
  [
    "재시도 필드 모양",
    {
      provider: "off",
      retries: 11,
      totalTimeoutMs: 999,
      retryTimeouts: "true",
      retryDelayMs: -1,
      retryDelayMaxMs: 600001,
      retryStatus: [429, 200],
    },
    ["실패 시 재요청 횟수: 0~10 사이여야 해요", "판정 전체 상한(초): 0(제한 없음) 또는 1~3600 사이여야 해요", "타임아웃 시 재요청: true 또는 false여야 해요", "재시도 대기 시간(초): 0~60 사이여야 해요", "최대 대기 시간(초): 0~600 사이여야 해요", "재요청할 응답 코드는 400~599 사이여야 해요(예: 429, 503)"],
  ],
  [
    "params 안쪽, list 필드",
    {
      provider: "off",
      params: {
        m1: 5,
        m2: {
          a: 1,
        },
      },
      list: {
        lineFormat: "{{가수}}",
        unknownDuration: "maybe",
        unknownText: 1,
      },
    },
    // 옛 필드(unknownDuration, unknownText)는 읽지 않는다(줄 형식 안의 {{#if-exist}}로 정한다)
    ["파라미터 설정(m1): 파라미터 이름과 값을 짝지어 적어야 해요", "줄 형식 1번째 글자: 모르는 이름이에요({{가수}}). 쓸 수 있는 것: {{index}}, {{genre}}, {{title}}, {{duration}}", "줄 형식 1번째 글자: {{title}}이 있어야 해요. 판정할 대상이 제목이에요"],
  ],
  [
    "list.lineFormat이 글이 아님",
    {
      provider: "off",
      list: {
        lineFormat: 7,
      },
    },
    ["줄 형식은 글자로 적어야 해요"],
  ],
];

// [이름, 프롬프트 섹션, 켜 둠, 지금 나오는 문구]
const PROMPTS: Array<[name: string, input: unknown, on: boolean, want: string[]]> = [
  ["목록이 아님", "text", true, ["프롬프트는 섹션 목록이어야 해요(역할과 내용이 있는 항목)"]],
  [
    "섹션 모양",
    [
      null,
      {
        role: "bot",
        text: 1,
      },
      {
        role: "user",
        text: "<|im_end|>",
      },
    ],
    false,
    ["1번째 섹션: 역할과 내용을 적어야 해요", "2번째 섹션: 역할은 system, user, assistant 중 하나여야 해요", "2번째 섹션: 내용은 글자로 적어야 해요", "3번째 섹션: 내용에 <|im_start|>, <|im_end|>를 적을 수 없어요"],
  ],
  [
    "켜 둔 채 {{list}}이 없음",
    [
      {
        role: "system",
        text: "안녕",
      },
    ],
    true,
    ["어딘가에 {{list}}가 있어야 해요. 그 위치에 판정할 후보가 들어가요"],
  ],
  [
    "꺼 두면 {{list}}을 안 따진다",
    [
      {
        role: "system",
        text: "안녕",
      },
    ],
    false,
    [],
  ],
];

test("장르 검사: 장르가 25개를 넘는다(디스코드 선택 메뉴 한도)", () => {
  const genres = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`g${i}a`, { sources: [{ type: "keyword", keywords: ["x"] }] }]));
  assert.deepEqual(genreConfig.validateGenres({ genres }).map(logRuleLine), ["장르가 26개예요. 디스코드 선택 메뉴는 25개까지만 보여 줘요"]);
});

for (const [name, input, want] of GENRES) test(`장르 검사: ${name}`, () => assert.deepEqual(genreConfig.validateGenres(input).map(logRuleLine), want));
for (const [name, input, want] of STATUSES) test(`상태 검사: ${name}`, () => assert.deepEqual(statusConfig.validateStatus(input).map(logRuleLine), want));
for (const [name, input, want] of AIS) test(`AI 검사: ${name}`, () => assert.deepEqual(aiConfig.validateAi(input).map(logRuleLine), want));
for (const [name, input, on, want] of PROMPTS) test(`프롬프트 검사: ${name}`, () => assert.deepEqual(promptProblems(input, on).map(logRuleLine), want));

// ── 틀린 문서를 읽으면: 기동을 멈추지 않고 알리고 그 기능만 끈다 ──────

after(() => useDefaultDocuments());

/** 처음 읽을 때(기동) 알린 글 */
function firstComplaint(read: () => unknown) {
  const from = sink.buffer.length;
  read();
  return sink.buffer.slice(from).find((e) => e.level === "error")?.text ?? "";
}

test("장르 문서가 검사에 걸리면 알리고 빈 장르로 돈다. 문구는 한 줄씩 들여 쓴다", () => {
  useDocument("genres", { genres: { 가요: { sources: [] } } });
  assert.ok(firstComplaint(() => assert.deepEqual(genreConfig.genres().genres, {})).startsWith(["자동재생 장르 설정 읽기 실패:", "   가요: 출처가 하나는 있어야 해요"].join("\n")));
});

test("상태 문서도 처음부터 검사에 걸리면 알리고 문구 없이 돈다. 문구는 장르와 같은 모양으로 한 줄씩", () => {
  useDocument("status", { interval: 5, messages: [""] });
  assert.ok(firstComplaint(() => assert.deepEqual(statusConfig.status().messages, [])).startsWith(["활동 문구 설정 읽기 실패:", "   문구 변경 주기는 10초 이상 86400초 이하여야 해요", "   기본 문구: 빈 문구가 있어요"].join("\n")));
});

test("AI 문서는 검사에 걸리면 끈 채로 반환한다", () => {
  useDocument("ai", { provider: "custom" });
  assert.equal(aiConfig.ai().enabled, false);
});
