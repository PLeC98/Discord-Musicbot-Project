// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/track-title.ts: 영상 제목 파싱. 맨 앞 괄호, 슬래시, 보컬 합성 음원 이름, 녹음 제목 정리

import { test } from "node:test";
import assert from "node:assert/strict";
import { readTitle, cleanRecordingTitle, marksOf, stripVersion, keptVersionOf, mergeTitle, nameKey, splitFeat, chapterSongOf } from "../../src/rules/track-title.ts";

const read = (title: string, channel: string | null = "아무 채널", cover = false) => {
  const t = readTitle(title, channel, { cover });
  return { artists: t.artists, title: t.title, work: t.work, vocalSynth: t.vocalSynth };
};

test("맨 앞의 [이름]: 채널 이름이면 가수이고, 그 밖에는 가수도 작품도 아니다(다른 가수나 설명 문구인 경우가 많다)", () => {
  assert.deepEqual(read("【하늘빛】새벽 노래", "하늘빛"), { artists: ["하늘빛"], title: "새벽 노래", work: null, vocalSynth: false });
  assert.deepEqual(read("[추억의 노래] 바람개비", "모음 채널"), { artists: [], title: "바람개비", work: null, vocalSynth: false });
  assert.equal(read("【公式】새벽 노래", "하늘빛").work, null);
  assert.deepEqual(read("【별빛 소녀】새벽 노래", "팬 채널"), { artists: [], title: "새벽 노래", work: null, vocalSynth: false }, "남의 채널에서 맨 앞의 가수 이름을 작품으로 해석하지 않는다");
  assert.deepEqual([read("【작업용 BGM】하늘빛 - 새벽 노래").work, read("【작업용 BGM】하늘빛 - 새벽 노래").artists], [null, ["하늘빛"]], "제목에 가수가 따로 있으면 그 가수를 쓴다");
});

test('맨 앞의 부른 사람 소개("고등학생이 부른")는 떼고, 뒤에 "노래", "영상"이 오거나 "부른다면"이면 그대로 둔다', () => {
  assert.deepEqual(read("고등학생이 부른 하늘빛 - 새벽 노래"), { artists: ["하늘빛"], title: "새벽 노래", work: null, vocalSynth: false });
  assert.deepEqual([read("[레전드] 일반인이 놀러가서 부른 '새벽 노래' (하늘빛)").artists, read("[레전드] 일반인이 놀러가서 부른 '새벽 노래' (하늘빛)").title], [[], "새벽 노래"]);
  assert.equal(read("직장인이 부른 새벽 노래").title, "새벽 노래");
  assert.equal(read("어느 오타쿠가 부른 노래").title, "어느 오타쿠가 부른 노래");
  assert.equal(read("하나와 두리가 새벽 노래 부르는 영상").title, "하나와 두리가 새벽 노래 부르는 영상");
  assert.equal(read("버튜버가 새벽 노래를 부른다면?").title, "버튜버가 새벽 노래를 부른다면?");
});

test("커버댄스, cover dance, 춤 해시태그면 춤 영상 플래그가 켜지고 노래 커버는 아니다", () => {
  assert.equal(marksOf("밤하늘 커버댄스", "").dance, true);
  assert.equal(marksOf("밤하늘 cover dance", "").dance, true);
  assert.equal(marksOf("밤하늘 #dance", "").dance, true);
  assert.equal(marksOf("밤하늘 커버", "").dance, false);
});

test("「곡」 뒤의 이름: PV 표시와 통째로 붙은 버전 표기는 이름이 아니고, 이름 안의 하이픈은 이름의 일부다", () => {
  assert.deepEqual(read("【별빛 소녀】「새벽 노래」PV -full ver.-").artists, []);
  assert.deepEqual(read("「새벽 노래」 STAR-BAND (Live ver.)").artists, ["STAR-BAND"]);
  assert.deepEqual(read("「새벽 노래」 MV 하늘빛").artists, ["하늘빛"]);
});

test("버전 표기 떼기: 끝의 버전 표기만 떼고, 아주 긴 제목(파일 태그)도 곧바로 끝난다", () => {
  assert.equal(stripVersion("새벽 노래 (Live ver.)"), "새벽 노래");
  assert.equal(stripVersion("새벽 노래 - Remix"), "새벽 노래");
  assert.equal(stripVersion(`${"가".repeat(500)} (Remix)`), "가".repeat(500), "긴 제목도 끝의 표기는 뗀다");
  const started = performance.now();
  const piled = `${"(mix".repeat(1000)})x`;
  assert.equal(stripVersion(piled), piled);
  read(`「새벽 노래」 ${"(mix".repeat(1000)}`);
  stripVersion("- live ".repeat(1000));
  stripVersion(`${"a-b ".repeat(1000)}live`);
  assert.ok(performance.now() - started < 500, "버전 표기 검사가 제목 길이의 제곱으로 느려지지 않는다");
});

test("버전 표기 떼기: 제목 안의 하이픈, 앞쪽 대시, 다른 괄호를 넘어서까지 지우지 않고 버전 키워드는 단어 단위로만 본다", () => {
  assert.equal(stripVersion("새벽-노래 -둘째 밤- (하늘빛 ver.)"), "새벽-노래 -둘째 밤-");
  assert.equal(stripVersion("하늘빛 - 새벽 노래 - Full Album - 2014"), "하늘빛 - 새벽 노래");
  assert.equal(stripVersion("새벽 노래 - Live (2014)"), "새벽 노래");
  assert.equal(stripVersion("새벽 노래 - Re-edit"), "새벽 노래");
  assert.equal(stripVersion("새벽 노래 - Live at Budokan - 1978"), "새벽 노래", "버전 키워드 뒤의 대시부터 끝까지가 버전 표기다");
  assert.equal(stripVersion("Star-Band Live"), "Star-Band Live", "라틴 글자 사이의 하이픈은 닫는 대시가 없으면 버전 표기의 시작이 아니다");
  assert.equal(stripVersion("새벽 노래-full ver.-"), "새벽 노래");
  assert.equal(stripVersion("새벽 노래 - Remasterizado 2011"), "새벽 노래");
  for (const title of ["새벽 노래 - Underwater", "새벽 노래 (Alive)", "새벽 노래 - Silver Mixer", "Secret Love - Little Mix"]) assert.equal(stripVersion(title), title);
  assert.equal(stripVersion("새벽 노래 (Extended Mix)"), "새벽 노래");
  assert.equal(stripVersion("새벽 노래 -Mix-"), "새벽 노래");
  assert.equal(stripVersion("ABC-STAR BAND MIX-"), "ABC-STAR BAND MIX-", "이름 뒤의 MIX는 곡 제목일 수 있다");
  assert.equal(stripVersion("새벽 노래 (TVサイズ)"), "새벽 노래");
  assert.equal(stripVersion("새벽 노래 (TVサイズ・하늘빛)"), "새벽 노래 (TVサイズ・하늘빛)", "다른 가수가 부른 TV 사이즈 표기는 남긴다");
});

test("슬래시: 한쪽만 띄웠거나 라틴 문자가 아닌 글자에 붙은 것도 곡과 가수로 나누고, 라틴 문자나 숫자 사이에 붙은 것은 이름의 일부로 둔다", () => {
  assert.deepEqual(read("夜明けの歌 /星野りん").artists, ["星野りん"]);
  assert.deepEqual(read("夜明けの歌/ 星野りん").artists, ["星野りん"]);
  assert.deepEqual([read("夜明けの歌/星野りん").title, read("夜明けの歌/星野りん").artists], ["夜明けの歌", ["星野りん"]]);
  assert.deepEqual(read("AB/CD - Thunder Road"), { artists: ["AB/CD"], title: "Thunder Road", work: null, vocalSynth: false });
  assert.deepEqual(read("rollback/Q").artists, []);
  assert.deepEqual(read("Beyoncé/JAY-Z").artists, [], "악센트가 붙은 라틴 문자도 라틴 문자다");
  assert.deepEqual([read("Star Band - Thunder Road w/ Friend").artists, read("Star Band - Thunder Road w/ Friend").title], [["Star Band"], "Thunder Road w/ Friend"], "w/는 함께한 사람이다");
  assert.deepEqual(read("1/3の夢").artists, []);
});

test('콜론: "작곡가: 곡"은 콜론으로 나누고, 콜론 앞에 " - "가 있으면 "가수 - 곡: 부제"이므로 대시로 나눈다', () => {
  assert.deepEqual([read("하늘빛: 새벽 노래").artists, read("하늘빛: 새벽 노래").title], [["하늘빛"], "새벽 노래"]);
  assert.deepEqual([read("하늘빛 - 새벽 노래: 두 번째").artists, read("하늘빛 - 새벽 노래: 두 번째").title], [["하늘빛"], "새벽 노래: 두 번째"]);
});

test("보컬 합성 음원 이름: 슬래시 뒤가 이 이름들뿐이면(여럿이거나 SV 같은 버전 표시가 붙어도) 가수가 아니다", () => {
  for (const side of ["初音ミク", "歌愛ユキ、ナースロボ＿タイプＴ", "flower&歌愛ユキ", "重音テトSV"]) {
    const t = read(`夜明けの歌 / ${side}`);
    assert.deepEqual([t.artists, t.title, t.vocalSynth], [[], "夜明けの歌", true], side);
  }
  assert.deepEqual(read("夜明けの歌 / 星野りん、初音ミク").artists, ["星野りん", "初音ミク"], "사람 이름이 섞이면 가수다");
});

test("원곡 표시 (원작: 곡)은 원곡 정보로 떼고, 대괄호 안의 소괄호와 끝의 해시태그도 곡 제목에 남기지 않는다", () => {
  const parody = readTitle("하늘빛 - 새 노래 (원작: 옛 노래)", "다른 채널");
  assert.deepEqual([parody.artists, parody.title, parody.original], [["하늘빛"], "새 노래", "옛 노래"]);
  assert.deepEqual(read("【初音ミク(V4X)】 夜明けの歌【オリジナル】"), { artists: [], title: "夜明けの歌", work: null, vocalSynth: true });
  assert.equal(read("하늘빛 - 새벽 노래 #shorts #하늘빛").title, "새벽 노래");
  assert.equal(read("Symphony #5").title, "Symphony #5", "숫자로 시작하면 해시태그가 아니다");
  assert.equal(read("Star Band - #SELFIE").title, "#SELFIE", "구분자 바로 뒤의 해시태그는 곡 제목이다");
});

test("채널 이름 뒤에 붙여 쓴 대시로 가수와 곡을 나누고, 「곡」 뒤의 가수는 영상 종류 표시를 건너뛰고 괄호 속 구성원을 뗀다", () => {
  assert.deepEqual(read("하늘빛-새벽 노래", "하늘빛"), { artists: ["하늘빛"], title: "새벽 노래", work: null, vocalSynth: false });
  assert.deepEqual(read("하늘빛-새벽 노래", "다른 채널").artists, [], "채널 이름이 아니면 이름의 일부일 수 있다");
  assert.deepEqual(read("TVアニメ『作品』「夜明けの歌」ミュージックビデオ｜星空バンド(星野りん、月野ゆき)").artists, ["星空バンド"]);
});

test("음악이 아닌 영상 플래그: 트레일러와 소개 영상(음악을 가리키는 말이 없을 때)", () => {
  assert.equal(marksOf("『作品』セカンドトレーラー", "").video, true);
  assert.equal(marksOf("『作品』紹介動画", "").video, true);
  assert.equal(marksOf("『作品』トレーラー 主題歌", "").video, false);
});

test("녹음 제목: 괄호 속 영상 종류 표시와 보컬 합성 음원 표시는 떼고, 버전 표기와 끝의 기호는 남긴다", () => {
  assert.equal(cleanRecordingTitle("夜明けの歌 (Official Music Video)"), "夜明けの歌");
  assert.equal(cleanRecordingTitle("【初音ミク】夜明けの歌"), "夜明けの歌");
  assert.equal(cleanRecordingTitle("夜明けの歌 (TV size)"), "夜明けの歌 (TV size)");
  assert.equal(cleanRecordingTitle("LEVEL9 -starlight-"), "LEVEL9 -starlight-");
});

test("따옴표: 단어 안의 아포스트로피(You’re)와 한 글자 축약('n')은 따옴표가 아니다", () => {
  assert.equal(read("하늘빛 - 'You’re My Sky' Instrumental", "노래방 채널").title, "You’re My Sky");
  assert.deepEqual(read("Rock 'n' Roll Night - 하늘빛", "하늘빛"), { artists: ["하늘빛"], title: "Rock 'n' Roll Night", work: null, vocalSynth: false });
});

test("따옴표: '가수 - 곡 (부제 \"말\")'의 괄호 안 따옴표 부분은 곡 제목이 아니다", () => {
  assert.equal(read('하늘빛 - 새벽 노래 (Side "AB")', "하늘빛").title, "새벽 노래");
});

test('" | " 세그먼트 끝의 영상 종류 표시(Music Video, Lyric Video)와 "- 채널"은 뗀다', () => {
  assert.equal(read("새벽 노래 | 바람 Music Video - 하늘빛 게임즈", "하늘빛 게임즈").title, "새벽 노래 | 바람");
});

test("커버: 괄호 속 Covered by 앞의 수식어도 커버 문구로 떼고, 꾸미는 말로 쓴 '연주하는'은 둔다", () => {
  const t = readTitle("하늘빛 - 새벽 노래 Violin (Covered by 별빛 & 달빛)", "Violinist 별빛", { cover: true });
  assert.deepEqual([t.performers, t.title], [["별빛 & 달빛"], "새벽 노래"]);
  assert.equal(read("계산기로 연주하는 사람 공개", "채널", true).title, "계산기로 연주하는 사람 공개");
});

test('커버 곡 이름 끝의 부른 방식("- DUET", "ONE TAKE")과 가사 안내("| Lyrics Available")를 뗀다. 구분자 없는 Duet은 곡 이름이다', () => {
  assert.equal(read("새벽 노래 - DUET (하늘빛 & 별빛 Cover)", "하늘빛", true).title, "새벽 노래");
  assert.equal(read("하늘빛 - 새벽 노래 VOCAL DANCE ONE TAKE COVER", "별빛", true).title, "새벽 노래");
  assert.equal(read("새벽 노래 | Lyrics Available (Caption) | #worship Cover", "별빛", true).title, "새벽 노래");
  assert.equal(read("Flower Duet (Piano Cover)", "별빛", true).title, "Flower Duet");
  assert.equal(read("새벽 노래 ONE TAKE", "별빛").title, "새벽 노래 ONE TAKE", "커버가 아니면 그대로 둔다");
});

test("방송 클립(切り抜き)은 노래가 든 것만 빼고 곡이 아니다", () => {
  assert.equal(marksOf("플릭 입력 도전 #切り抜き", "").notASong, true);
  assert.equal(marksOf("새벽 노래 歌ってみた #切り抜き", "").notASong, false);
});

test("괄호 전체가 리믹스 표기면 리믹스한 사람까지 버전으로 남겨 이름이 다른 리믹스끼리 구분된다. 연도 리믹스는 리마스터처럼 합친다", () => {
  assert.equal(keptVersionOf("새벽 노래 (바람 Remix)"), "바람 Remix");
  assert.equal(keptVersionOf("새벽 노래 (Phonk Remix by 별빛)"), "Phonk Remix by 별빛");
  assert.notEqual(nameKey(mergeTitle("새벽 노래 (바람 Remix)")), nameKey(mergeTitle("새벽 노래 (구름 Remix)")));
  assert.equal(nameKey(mergeTitle("새벽 노래 (2019 Remix)")), nameKey(mergeTitle("새벽 노래")));
});

test('" | " 뒤의 소개 문구("Original Latin Song")는 곡 제목이 아니다', () => {
  assert.equal(readTitle("새벽 노래 | Original Latin Song", "하늘빛").title, "새벽 노래");
  assert.ok(readTitle("하늘빛 | Love Song", "별빛").title?.includes("Love Song"), "original이 없는 문구는 곡 이름일 수 있다");
});

test("피처링 표시: 로마자 단어 끝의 ft(Craft Lantern, Swift Harbor)는 이름의 일부다", () => {
  assert.deepEqual(splitFeat("Craft Lantern"), { main: "Craft Lantern", feat: [] });
  assert.deepEqual(splitFeat("Swift Harbor ft. Moon Rider"), { main: "Swift Harbor", feat: ["Moon Rider"] });
  assert.deepEqual(splitFeat("하늘빛feat.별빛"), { main: "하늘빛", feat: ["별빛"] });
  assert.deepEqual(splitFeat("A (feat. B)"), { main: "A", feat: ["B"] });
});

test('"곡 - 채널 / 영제"는 곡 - 가수 순서로 뒤집는다', () => {
  assert.deepEqual([read("새벽 노래 - 하늘빛 / Dawn Song", "하늘빛").artists, read("새벽 노래 - 하늘빛 / Dawn Song", "하늘빛").title], [["하늘빛"], "새벽 노래"]);
});

test('제목 끝의 "× TVアニメ『작품』"는 작품이고, 작품 종류 바로 뒤의 『』는 곡이 아니다', () => {
  assert.deepEqual(read("하늘빛 - 새벽 노래 × TVアニメ『별의 바다』", "하늘빛"), { artists: ["하늘빛"], title: "새벽 노래", work: "별의 바다", vocalSynth: false });
  assert.notEqual(read("TVアニメ『별의 바다』 노래 영상", "애니 공식").title, "별의 바다");
});

test("파싱한 곡 이름이 문장이면 끝 【곡】이 곡이고, '배경음악 설명 // 곡' 제목은 뒤쪽이 곡이다", () => {
  assert.equal(read("리코더로 불어봤습니다【새벽 노래】", "하늘빛").title, "새벽 노래");
  assert.deepEqual([read("Royalty Free Music // 푸른 하늘", "음원 공방").artists, read("Royalty Free Music // 푸른 하늘", "음원 공방").title], [[], "푸른 하늘"]);
});

test("KAITO, MEIKO는 머리표일 때만 보컬 합성 플래그를 켠다", () => {
  assert.equal(marksOf("【KAITO】새벽 노래", "").vocalSynth, true);
  assert.equal(marksOf("Kaito - 새벽 노래", "").vocalSynth, false);
  assert.deepEqual(read("Kaito - 새벽 노래", "Kaito").artists, ["Kaito"]);
});

test('밈 메들리("100 MEMES in 1 SONG"), 조회수 순위("Most Viewed")는 모음이다', () => {
  assert.equal(marksOf("100 MEMES in 1 SONG", "").compilation, true);
  assert.equal(marksOf("Top 10 Most Viewed Songs", "").compilation, true);
  assert.equal(marksOf("Song 2", "").compilation, false);
});

test("앨범 챕터 제목은 앞의 곡 번호와 끝의 타임스탬프를 뗀다", () => {
  assert.equal(chapterSongOf("별이 지고 있다 03:15"), "별이 지고 있다");
  assert.equal(chapterSongOf("01. 새벽 (1:02:03)"), "새벽");
  assert.equal(chapterSongOf("01 새벽"), "01 새벽", "구두점 없는 번호는 이어지는 번호일 때만 뗀다");
  assert.equal(chapterSongOf("01 새벽", true), "새벽");
});

test('"cover by 이름"이 있으면 다른 세그먼트의 "이름 cover"는 원곡자 후보로만 둔다. 세그먼트 끝의 노이즈 괄호를 떼고 부른 사람을 추출한다', () => {
  const readCover = (title: string, channel = "아무 채널") => {
    const t = readTitle(title, channel, { cover: true });
    return [t.title, t.performers, t.guessedPerformers];
  };
  assert.deepEqual(readCover("새벽 노래 | 하늘빛 Cover by 별빛"), ["새벽 노래", ["별빛"], ["하늘빛"]]);
  assert.deepEqual(readCover("새벽 노래 | 하늘빛 Cover")[1], ["하늘빛"], "cover by 이름이 없으면 세그먼트의 이름이 부른 사람이다");
  assert.deepEqual(readCover("하늘빛 - 새벽 노래 | 별빛 Cover (Lyrics)").slice(0, 2), ["새벽 노래", ["별빛"]]);
  assert.deepEqual(readCover("하늘빛 - 새벽 노래 | 별빛 Cover (달빛 Remix)")[1], [], "노이즈가 아닌 괄호는 떼지 않는다");
});

test('커버일 때 " - "로 나눈 세그먼트의 괄호 안에만 작품 표시가 있으면 괄호 부분만 작품이고, 나머지는 가수나 곡이다. 커버가 아니면 세그먼트 전체가 작품이다', () => {
  const cover = (title: string, channel = "아무 채널") => {
    const t = read(title, channel, true);
    return { artists: t.artists, title: t.title, work: t.work };
  };
  assert.deepEqual(cover("하늘빛 - 새벽 노래 (달빛 이야기 Soundtrack) Cover"), { artists: ["하늘빛"], title: "새벽 노래", work: "달빛 이야기" });
  assert.deepEqual(cover("새벽 노래 (달빛 이야기 OST) - 하늘빛 | Piano Cover", "피아노 채널"), { artists: ["새벽 노래"], title: "하늘빛", work: "달빛 이야기" });
  assert.deepEqual(cover("하늘빛(달빛 이야기 o.s.t) – 새벽 노래 cover"), { artists: ["하늘빛"], title: "새벽 노래", work: "달빛 이야기" });
  assert.equal(cover("하늘빛 - 새벽 노래 (From the Movie 달빛 이야기 Soundtrack) cover").work, "달빛 이야기");
  assert.deepEqual(read("하늘빛 - 새벽 노래 (달빛 이야기 Soundtrack)").artists, [], "커버가 아니면 세그먼트 전체가 작품이다");
  assert.deepEqual(cover("하늘빛 - 달빛 이야기 OST cover"), { artists: [], title: "하늘빛", work: "달빛 이야기" }, "괄호 밖에 작품 표시가 있는 세그먼트는 통째로 작품이다");
  assert.deepEqual(cover("하늘빛 - 달빛 이야기 OST (Original Soundtrack) cover").artists, [], "작품 표시가 괄호 안팎에 모두 있어도 통째로 작품이다");
  assert.deepEqual(cover("하늘빛 - (달빛 이야기 OST) cover").artists, [], "괄호뿐인 세그먼트는 통째로 작품이다");
  assert.equal(cover("하늘빛 - 새벽 노래 (Live) (달빛 이야기 OST) cover").title, "새벽 노래 (Live)", "작품 표시가 없는 괄호는 남긴다");
  assert.equal(cover("하늘빛 - 새벽 노래 (Movie Soundtrack Version) cover").title, "새벽 노래 (Movie Soundtrack Version)", "버전 표기 괄호는 작품 표시로 보지 않는다");
});
