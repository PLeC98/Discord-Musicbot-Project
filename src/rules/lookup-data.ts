// 곡 정보 외부 조회가 저장하는 결과의 모양. 응답 원문이 아니라 판정이 쓸 수 있는 칸을 넉넉히 뽑은 것이다(규칙을 바꿔도 다시 묻지 않게).
// 요청과 응답 읽기는 sources/track-lookup, 언제 무엇을 물을지는 rules/track-lookup이 정한다

/** MusicBrainz 가수 이름 표기(별칭). locale: 그 표기를 쓰는 언어(ja, ko, en 등), primary: 그 언어의 대표 표기, type: Artist name, Legal name, Search hint 등 */
type MbAlias = { name: string; sortName: string | null; locale: string | null; primary: boolean; type: string | null };

/** 장르와 MusicBrainz 투표 수(iTunes, VocaDB처럼 수가 없으면 null) */
type GenreVote = { name: string; count: number | null };

/** 녹음의 가수 표기 하나. name은 녹음에 적힌 표기, artistName은 가수 항목의 이름 */
type MbCredit = { name: string; joinphrase: string; artistId: string; artistName: string; artistSortName: string | null };

/** MusicBrainz 녹음. 검색 결과면 score(0 ~ 100)가 있다. 녹음 조회면 genres, isrcs, works가 있다(검색과 ISRC 조회에는 없어 빈 배열) */
type MbRecording = {
  id: string;
  title: string;
  lengthMs: number | null;
  disambiguation: string;
  video: boolean;
  firstRelease: string | null;
  credits: MbCredit[];
  score: number | null;
  genres: GenreVote[];
  isrcs: string[];
  works: Array<{ id: string; title: string; type: string | null }>;
};

/** MusicBrainz 가수. 검색 결과면 score가 있고 genres가 없다 */
type MbArtist = { id: string; name: string; sortName: string | null; type: string | null; country: string | null; disambiguation: string; score: number | null; aliases: MbAlias[]; genres: GenreVote[] };

/** iTunes 곡 하나(글자 정보만. 미리듣기, 앨범아트는 쓰지 않는다). releaseDate: 수록 앨범의 날짜 */
type ItunesSong = { trackId: number; artistId: number | null; artistName: string; trackName: string; collectionName: string | null; genre: string | null; releaseDate: string | null; lengthMs: number | null; country: string | null };

/** VocaDB 곡. names: 언어마다의 표기, tags: 태그와 그 갈래(Genres 등)와 투표 수 */
type VocaSong = { id: number; name: string; songType: string | null; publishDate: string | null; names: Array<{ value: string; language: string | null }>; tags: Array<{ name: string; category: string | null; count: number }> };

/** AcoustID 결과 하나(지문이 맞은 것). score: 0 ~ 1, recordings: 그 지문에 이어진 녹음과 제출 수(sources. 많을수록 많은 사람이 이 녹음으로 냈다) */
type AcoustidResult = { score: number; recordings: Array<{ id: string; title: string | null; lengthMs: number | null; artists: Array<{ id: string; name: string }>; sources: number }> };

/** 곡 정보에 남기는 장르 하나. source: 장르를 준 곳 */
type TrackGenre = { name: string; count: number | null; source: "file-tags" | "musicbrainz" | "itunes" | "vocadb" };

/** 조회 하나의 결과: 찾았다(값), 없다는 답을 받았다, 바빠서 거절됐다(잠시 뒤 다시), 실패했다(연결, 서버 오류, 읽을 수 없는 응답) */
type Fetched<T> = { kind: "found"; value: T } | { kind: "none" } | { kind: "busy"; retryAfterMs: number | null } | { kind: "failed"; reason: string };

export type { TrackGenre, MbAlias, GenreVote, MbCredit, MbRecording, MbArtist, ItunesSong, VocaSong, AcoustidResult, Fetched };
