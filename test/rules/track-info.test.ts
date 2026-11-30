// src/rules/track-info.ts: 곡 정보 판정. 출처가 준 이름만 확인된 것으로 쓰고, 음원이 직접 준 이름을 요청한 쪽의 이름보다 먼저 본다

import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeTrack, nameKey, type TrackInput } from "../../src/rules/track-info.ts";

const input = (over: Partial<TrackInput> = {}): TrackInput => ({ key: "yt:aaa", kind: "track", raw: null, rawSource: null, requests: [], ...over });
const music = (artist: string, track: string, credits: string[]) => ({ v: 1, title: "영상", music: { artist, track, album: "앨범", releaseYear: 2020 }, credits });

test("근거가 없으면 모르는 곡이고 이름을 읽지 않는다. 라이브와 라디오는 방송이다", () => {
  assert.deepEqual([judgeTrack(input()).kind, judgeTrack(input()).evidence, judgeTrack(input()).title], ["unknown", "none", null]);
  assert.equal(judgeTrack(input({ kind: "live", requests: [{ spotify: { id: "s", releaseDate: null, title: "곡", artists: ["가수"], album: null } }] })).kind, "broadcast");
  assert.equal(judgeTrack(input({ kind: "radio" })).kind, "broadcast");
});

test("유튜브 자동 생성 음원: Associated Performer 줄이 있으면 그 이름들, 없으면 첫 이름만. 발매 연도는 Released on 줄에서", () => {
  const withPerformer = judgeTrack(input({ raw: music("Aimer, 作曲家", "残響散歌", ["Provided to YouTube by Sony", "Associated Performer: Aimer", "Composer: 作曲家", "Released on: 2022-01-12"]), rawSource: "yt-dlp" }));
  assert.deepEqual([withPerformer.artists, withPerformer.title, withPerformer.album, withPerformer.releaseYear, withPerformer.evidenceSource], [["Aimer"], "残響散歌", "앨범", 2022, "youtube-music"]);
  const firstOnly = judgeTrack(input({ raw: music("YOASOBI, Ayase", "アイドル", ["Provided to YouTube by Sony"]), rawSource: "yt-dlp" }));
  assert.deepEqual([firstOnly.artists, firstOnly.releaseYear], [["YOASOBI"], null]);
  const notGenerated = judgeTrack(input({ raw: music("가수", "곡", []), rawSource: "yt-dlp" }));
  assert.notEqual(notGenerated.evidenceSource, "youtube-music", "Provided to YouTube 줄이 없으면 yt-dlp의 가수 칸을 쓰지 않는다");
});

test("파일 태그, 사운드클라우드의 레이블 정보", () => {
  const file = judgeTrack(input({ key: "dl:1", kind: "file", raw: { v: 1, title: "곡", artist: "가수 A, 가수 B feat. 가수 C", album: null, year: "2003", genre: "Rock" }, rawSource: "file-tags" }));
  assert.deepEqual([file.artists, file.featured, file.releaseYear, file.genres, file.evidenceSource], [["가수 A", "가수 B"], ["가수 C"], 2003, [{ name: "Rock", count: null, source: "file-tags" }], "file-tags"]);
  const sc = judgeTrack(input({ key: "sc:a/b", raw: { v: 1, title: "올린 제목", artists: ["Forss"], track: "Flickermood", releaseDate: "20030602" }, rawSource: "yt-dlp" }));
  assert.deepEqual([sc.artists, sc.title, sc.releaseYear, sc.evidenceSource], [["Forss"], "Flickermood", 2003, "soundcloud-label"]);
  assert.equal(judgeTrack(input({ key: "sc:a/c", raw: { v: 1, title: "제목", artists: [], track: null }, rawSource: "yt-dlp" })).evidence, "none");
});

test("요청한 쪽의 이름: Spotify 링크, 확신도 high이고 가수 이름이 실제 가수인 자동재생 후보. 음원이 직접 준 이름이 있으면 그것이 먼저다", () => {
  const spotify = { spotify: { id: "s", releaseDate: "2018-01-10", title: "Lemon", artists: ["米津玄師"], album: "Lemon" } };
  const viaSpotify = judgeTrack(input({ requests: [{ autoplay: { confidence: "high", artistIs: "artist", artist: "다른 가수", title: "다른 곡" } }, spotify] }));
  assert.deepEqual([viaSpotify.artists, viaSpotify.title, viaSpotify.releaseYear, viaSpotify.evidenceSource], [["米津玄師"], "Lemon", 2018, "spotify"], "Spotify가 자동재생 후보보다 먼저");
  const autoplay = judgeTrack(input({ requests: [{ autoplay: { confidence: "high", artistIs: "artist", artist: "가수", title: "곡" } }] }));
  assert.deepEqual([autoplay.artists, autoplay.evidenceSource], [["가수"], "autoplay"]);
  for (const weak of [
    { confidence: "medium", artistIs: "artist" },
    { confidence: "high", artistIs: "work" },
    { confidence: "high", artistIs: "channel" },
  ])
    assert.equal(judgeTrack(input({ requests: [{ autoplay: { ...weak, artist: "가수", title: "곡" } }] })).evidence, "none", JSON.stringify(weak));
  const own = judgeTrack(input({ raw: music("Aimer", "残響散歌", ["Provided to YouTube by Sony"]), rawSource: "yt-dlp", requests: [spotify] }));
  assert.equal(own.evidenceSource, "youtube-music");
});

test("같은 곡을 합치는 키는 표기 차이(대소문자, 띄어쓰기, 기호, 전각)를 무시한다", () => {
  assert.equal(nameKey("Ｚａｎｋｙｏ Sanka!"), nameKey("zankyosanka"));
  const a = judgeTrack(input({ requests: [{ spotify: { id: "1", releaseDate: null, title: "Lemon", artists: ["Kenshi Yonezu"], album: null } }] }));
  const b = judgeTrack(input({ key: "yt:bbb", requests: [{ spotify: { id: "2", releaseDate: null, title: "lemon ", artists: ["kenshi yonezu"], album: null } }] }));
  assert.equal(a.songKey, b.songKey);
});

test("합치는 키: Live, Remaster 같은 버전은 원곡과 합치고, Remix, Instrumental은 따로 둔다. 커버와 파생은 원곡과 키가 다르다", () => {
  const yt = (title: string, channel: string, cards: unknown[] = []) => judgeTrack(input({ raw: { v: 1, title, channel, tags: [], descriptionHead: "", credits: [], cards, category: "Music" }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  const original = yt("가수 - 곡 (Official MV)", "가수");
  const live = yt("가수 - 곡 (Live)", "가수");
  const remix = yt("가수 - 곡 (Remix)", "가수");
  assert.equal(original.evidence, "confirmed");
  assert.equal(live.songKey, original.songKey);
  assert.notEqual(remix.songKey, original.songKey);
  assert.equal(remix.version, "Remix");
  const cover = yt("곡 - 가수 / 부른 사람 (Cover)", "부른 사람");
  assert.equal(cover.kind, "cover");
  assert.notEqual(cover.songKey, original.songKey);
});

test("카드: 사람 카드는 곡 카드로 읽지 않고, 작곡가 카드가 있으면(재즈가 아니면) 작곡가의 곡이다", () => {
  const raw = (title: string, cards: unknown[]) => ({ v: 1, title, channel: "채널", tags: [], descriptionHead: "", credits: [], cards, category: "Music" });
  const person = judgeTrack(input({ raw: raw("어떤 영상", [{ title: "Arden Cho", subtitle: "American entertainer (born 1985)", secondary: null, kind: "entity" }]), rawSource: "yt-dlp", lengthMs: 150_000 }));
  assert.notEqual(person.evidence, "confirmed");
  const classical = judgeTrack(input({ raw: raw("Beethoven - Für Elise", [{ title: "Ludwig van Beethoven", subtitle: "German composer (1770–1827)", secondary: null, kind: "entity" }]), rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.deepEqual([classical.artists, classical.evidenceSource], [["Ludwig van Beethoven"], "composer-card"]);
  const jazz = judgeTrack(input({ raw: raw("Autumn Leaves (jazz trio)", [{ title: "Joseph Kosma", subtitle: "Hungarian-French composer (1905–1969)", secondary: null, kind: "entity" }]), rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.notEqual(jazz.evidenceSource, "composer-card");
});

test("모음과 곡이 아닌 영상: 순위, 작업용, 긴 영상은 곡 카드가 있어도 곡으로 세지 않는다", () => {
  const card = [{ title: "Dream Girls", subtitle: "I.O.I", secondary: "", kind: "song" }];
  const top = judgeTrack(input({ raw: { v: 1, title: "[TOP 10] Best Debut Songs", channel: "채널", tags: [], descriptionHead: "", credits: [], cards: card, category: "Music" }, rawSource: "yt-dlp", lengthMs: 300_000 }));
  assert.deepEqual([top.kind, top.evidence], ["unknown", "none"]);
  const long = judgeTrack(input({ raw: { v: 1, title: "어떤 영상", channel: "채널", tags: [], descriptionHead: "", credits: [], cards: card, category: "Music" }, rawSource: "yt-dlp", lengthMs: 45 * 60_000 }));
  assert.equal(long.kind, "unknown");
  const beat = judgeTrack(input({ raw: { v: 1, title: "[FREE] Indie Type Beat", channel: "채널", tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, rawSource: "yt-dlp", lengthMs: 160_000 }));
  assert.equal(beat.kind, "not-music");
});

test("곡 카드의 곡이 영상 제목에 있으면 제목의 단어(Learn, Best) 때문에 모음이나 강의로 보지 않는다", () => {
  const card = [{ title: "Learn to Fly", subtitle: "Foo Fighters", secondary: "", kind: "song" }];
  const mv = judgeTrack(input({ raw: { v: 2, title: "Foo Fighters - Learn To Fly (Official HD Video)", channel: "foofightersVEVO", tags: [], descriptionHead: "", credits: [], cards: card, category: "Music" }, rawSource: "yt-dlp", lengthMs: 240_000 }));
  assert.deepEqual([mv.kind, mv.evidence, mv.artists], ["song", "confirmed", ["Foo Fighters"]]);
});

test("이름 합치기: 라틴 글자의 악센트는 떼고, 가나의 탁점과 한글은 그대로 둔다", () => {
  assert.equal(nameKey("Für Elise"), nameKey("Fur Elise"));
  assert.equal(nameKey("Beyoncé"), "beyonce");
  assert.notEqual(nameKey("がっこう"), nameKey("かっこう"));
  assert.equal(nameKey("나연"), "나연");
});

// 소리로 찾은 녹음(AcoustID): 카드보다 뒤, 제목 읽기보다 앞
const heardInput = (title: string, channel: string, heard: TrackInput["heard"], cards: unknown[] = [], category = "Music") => input({ raw: { v: 1, title, channel, tags: [], descriptionHead: "", credits: [], cards, category }, rawSource: "yt-dlp", lengthMs: 200_000, heard });
const HEARD = { artists: ["米津玄師"], title: "Lemon", lengthMs: 205_000 };

test("소리로 찾은 녹음은 이름을 못 읽은 영상과 후보에 이름을 주고(근거 acoustid), 제목 읽기로 정한 것보다 앞선다", () => {
  const none = judgeTrack(heardInput("재업로드 영상", "아무 채널", HEARD));
  assert.deepEqual([none.kind, none.artists, none.title, none.evidence, none.evidenceSource], ["song", ["米津玄師"], "Lemon", "confirmed", "acoustid"]);
  const titled = judgeTrack(heardInput("Kenshi Yonezu - Lemon", "Kenshi Yonezu", HEARD));
  assert.deepEqual([titled.artists, titled.evidenceSource], [["米津玄師"], "acoustid"]);
});

test("소리로 찾은 녹음보다 카드가 앞서고, 커버는 원곡 필드에만 쓰고, 길이가 15초 넘게 다르거나 음악 아님, 모음이면 쓰지 않는다", () => {
  const card = judgeTrack(heardInput("영상", "아무 채널", HEARD, [{ title: "다른 곡", subtitle: "다른 가수", secondary: "앨범", kind: "song" }]));
  assert.deepEqual([card.artists, card.title, card.evidenceSource], [["다른 가수"], "다른 곡", "card"]);
  const cover = judgeTrack(heardInput("Lemon (cover) - 부른 사람", "부른 사람", HEARD));
  assert.deepEqual([cover.kind, cover.original], ["cover", "米津玄師"]);
  const longer = judgeTrack(heardInput("재업로드 영상", "아무 채널", { ...HEARD, lengthMs: 230_000 }));
  assert.notEqual(longer.evidenceSource, "acoustid");
  const lecture = judgeTrack(heardInput("강의 영상", "아무 채널", HEARD, [], "Education"));
  assert.deepEqual([lecture.kind, lecture.evidenceSource], ["not-music", null]);
  const mix = judgeTrack(heardInput("米津玄師 BEST 모음", "아무 채널", HEARD));
  assert.deepEqual([mix.kind, mix.evidenceSource], ["unknown", null]);
});

test("라디오 제목: 앞의 ' - '로 나눠 확인된 곡으로 읽는다(따옴표, 버전, 객원, 여러 가수). 나뉘지 않으면 곡이 아니다", () => {
  const radio = (title: string) => judgeTrack(input({ key: `seg:${title}`, title, segment: "radio" }));
  const vivaldi = radio(`Antonio Vivaldi - L'estate da "Le quattro stagioni"`);
  assert.deepEqual([vivaldi.kind, vivaldi.evidence, vivaldi.evidenceSource, vivaldi.artists, vivaldi.title], ["song", "confirmed", "radio-title", ["Antonio Vivaldi"], `L'estate da "Le quattro stagioni"`]);
  const feat = radio("Kid Abstrakt, The Deli - O Sonhador (feat. Someone) (Remastered)");
  assert.deepEqual([feat.artists, feat.featured, feat.title], [["Kid Abstrakt", "The Deli"], ["Someone"], "O Sonhador (Remastered)"]);
  for (const title of ["Dance Wave!", " - 곡만", "가수만 - ", ""]) {
    const none = radio(title);
    assert.deepEqual([none.kind, none.evidence], ["unknown", "none"], JSON.stringify(title));
  }
});

test("믹스: 20분 넘고 챕터 다섯 이상에 챕터 제목의 과반이 가수와 곡이면 mix. 과반이 아니면 영상 하나로 판정한다", () => {
  const video = (titles: string[], minutes = 30) => judgeTrack(input({ raw: { v: 1, title: "작업용 BGM 모음", channel: "채널", chapters: titles.map((title, i) => ({ start: i, end: i + 1, title })) }, lengthMs: minutes * 60_000 }));
  const songs = ["Aimer - 残響散歌", "YOASOBI - アイドル", "Ado - 唱", "LiSA - 紅蓮華", "Eve - 廻廻奇譚"];
  assert.equal(video([...songs, "Outro"]).kind, "mix");
  assert.notEqual(video(["Intro", "Part 1", "Part 2", "Part 3", "Ado - 唱", "Eve - 廻廻奇譚"]).kind, "mix");
  assert.notEqual(video(songs, 10).kind, "mix", "20분이 안 되면 믹스가 아니다");
});

test("챕터 제목: 믹스 영상의 곡 카드 중 그 챕터에 든 것 하나만 근거로 쓴다(카드가 여럿이어도 모음으로 읽지 않는다)", () => {
  const cards = [
    { title: "アイドル", subtitle: "YOASOBI", secondary: "アイドル", kind: "song" },
    { title: "唱", subtitle: "Ado", secondary: "唱", kind: "song" },
    { title: "紅蓮華", subtitle: "LiSA", secondary: "紅蓮華", kind: "song" },
  ];
  const chapter = (title: string) => judgeTrack(input({ key: `seg:${title}`, title, raw: { cards }, segment: "chapter" }));
  const ado = chapter("Ado - 唱");
  assert.deepEqual([ado.evidence, ado.evidenceSource, ado.artists], ["confirmed", "card", ["Ado"]]);
  assert.equal(chapter("Eve - 廻廻奇譚").evidence, "candidate");
});

test("믹스: 음악 아님 표시가 있거나 음악과 먼 카테고리의 긴 영상은 챕터 제목이 가수와 곡 꼴이어도 믹스가 아니다", () => {
  const chapters = ["Aimer - 残響散歌", "YOASOBI - アイドル", "Ado - 唱", "LiSA - 紅蓮華", "Eve - 廻廻奇譚"].map((title, i) => ({ start: i, end: i + 1, title }));
  const video = (over: Record<string, unknown>) => judgeTrack(input({ raw: { v: 1, title: "음악사 강의", channel: "채널", chapters, ...over }, lengthMs: 60 * 60_000 }));
  assert.notEqual(video({ category: "Education" }).kind, "mix");
  assert.notEqual(video({ category: "Music", title: "歌枠 アーカイブ" }).kind, "mix", "노래 방송 다시보기의 챕터는 부른 사람의 커버라 원곡 가수의 곡으로 세지 않는다");
  assert.equal(video({ category: "Music" }).kind, "mix");
});

test("타이업 곡의 작품: 가수가 부른 곡이어도 제목이 밝히는 애니, 게임, 드라마를 작품으로 둔다. 시즌 표기와 앞머리 꼬리표는 뗀다", () => {
  const workOf = (title: string, channel = "가수") => judgeTrack(input({ raw: { v: 2, title, channel, tags: [], descriptionHead: "", credits: [], cards: [], category: "Music", music: { artist: null, track: null, album: null, releaseYear: null } }, rawSource: "yt-dlp", lengthMs: 200_000 })).work;
  assert.equal(workOf("Daoko「TACTIC」- TVアニメ『転生したらスライムだった件』第4期OP主題歌"), "転生したらスライムだった件");
  assert.equal(workOf("ClariS 『コネクト』 Music Video 【TVアニメ「魔法少女まどか☆マギカ」オープニングテーマ】"), "魔法少女まどか☆マギカ");
  assert.equal(workOf('スピラ・スピカ MV『アオとキラメキ』(TV anime "My Dress-Up Darling" Season 2 Opening Theme)'), "My Dress-Up Darling");
  assert.equal(workOf('Tougen Anki - Opening FULL "OVERNIGHT" by THE ORAL CIGARETTES (Lyrics)'), "Tougen Anki");
  assert.equal(workOf("Yakusoku by Kyoko Hori | Horimiya Full Ending Song"), "Horimiya");
  assert.equal(workOf("[Romaji/EngSub] Durarara x2 Shou ED Full [Never Say Never]"), "Durarara x2 Shou");
  assert.equal(workOf("Super Driver AMV - Suzumiya Haruhi Season 2 Full OP Song"), "Suzumiya Haruhi");
  assert.equal(workOf("美少女戦士セーラームーンop曲ムーンライト伝説"), "美少女戦士セーラームーン");
  assert.equal(workOf("奥井雅美 「輪舞-revolution」 | 少女革命ウテナ | オープニング"), "少女革命ウテナ");
  assert.equal(workOf("Camellia - #1f1e33 (from Arcaea)"), "Arcaea");
  assert.equal(workOf("[MV] 가수 - 곡 (눈물의 여왕 OST Part.2)"), "눈물의 여왕");
  // 타이업이 아닌 것: 클래식 작품번호(Op.), 이름(Ed), 「」만 있는 곡 제목
  assert.equal(workOf("Beethoven: Symphony No. 5 in C Minor, Op. 67, 1st movement", "Classical"), null);
  assert.equal(workOf("Photograph - Ed Sheeran", "Ed Sheeran"), null);
  assert.equal(workOf("YOASOBI「アイドル」Official Music Video", "Ayase / YOASOBI"), null);
});

test("출처가 이름을 준 곡도 사운드트랙 앨범이면 그 작품이다. 파생 곡의 작품 칸(밈 주제)은 그대로다", () => {
  const named = (album: string) => judgeTrack(input({ raw: { v: 2, title: "곡", channel: "가수 - Topic", tags: [], descriptionHead: "Provided to YouTube by X", credits: [], cards: [], category: "Music", music: { artist: "가수", track: "곡", album, releaseYear: 2020 } }, rawSource: "yt-dlp", lengthMs: 200_000 }));
  assert.equal(named("Genshin Impact - The Wind and The Star Traveler (Original Game Soundtrack)").work, "Genshin Impact");
  assert.equal(named("鬼滅の刃 オリジナルサウンドトラック").work, "鬼滅の刃");
  assert.equal(named("보통 앨범").work, null);
});

test('앨범과 출처의 곡 이름에서도 작품: 앞머리 【작품】, 앨범의 타이업 표기, From "작품", Original Score, 사운드트랙 앨범 뒤의 부제는 뗀다', () => {
  const spotify = (title: string, album: string) => judgeTrack(input({ requests: [{ spotify: { id: "s", releaseDate: null, title, artists: ["가수"], album } }] })).work;
  assert.equal(spotify("Ponpon Shit", "Cyberpunk 2077: Radio, Vol. 2 (Original Soundtrack)"), "Cyberpunk 2077");
  assert.equal(spotify("Rite Of Passage", "Cyberpunk 2077 - Original Score"), "Cyberpunk 2077");
  assert.equal(spotify('No Save Point - From "Cyberpunk 2077"', "No Save Point"), "Cyberpunk 2077");
  assert.equal(spotify("Choke Hold", "The Phantom Files (From Cyberpunk 2077)"), "Cyberpunk 2077");
  assert.equal(spotify("ファティマ", "ファティマ (TVアニメ「シュタインズ･ゲート ゼロ」OPテーマ)"), "シュタインズ・ゲート ゼロ");
  assert.equal(spotify("スカイクラッドの観測者", "スカイクラッドの観測者 (ゲーム「STEINS;GATE」OP)"), "STEINS;GATE");
  assert.equal(spotify("不可思議のカルテ", "【青春ブタ野郎はバニーガール先輩の夢を見ない】不可思議のカルテ"), "青春ブタ野郎はバニーガール先輩の夢を見ない");
  assert.equal(spotify("JOINT", "SAVIA"), null);
});

test("괄호 안의 (작품 ending theme)는 괄호 안의 작품만, 괄호를 열고 닫지 않은 앞부분은 작품으로 두지 않는다", () => {
  const workOf = (title: string, channel = "가수") => judgeTrack(input({ raw: { v: 2, title, channel, tags: [], descriptionHead: "", credits: [], cards: [], category: "Music", music: { artist: null, track: null, album: null, releaseYear: null } }, rawSource: "yt-dlp", lengthMs: 200_000 })).work;
  assert.equal(workOf("いめ44「感情の数理」feat. 初音ミク (MAHOUTEQ! ending theme)", "いめ44"), "MAHOUTEQ!");
});
