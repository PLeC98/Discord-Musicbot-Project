// 판정: 청취 기록의 재생 항목 키와 요청 키.
//   재생 항목 키    음원 키(yt:, sc:, dl:). 디스코드 첨부 파일은 링크를 받을 때마다 바뀌는 서명(ex, is, hm)을 떼고 센다
//   요청 키        직접 링크는 주소 그대로 남기지 않고 항목 키와 같은 해시로 바꾼다(주소에 토큰이 들어 있을 수 있다)

import { audioKeyOf, md5 } from "./audio-key-of.ts";
import { inputKind } from "./input-kind.ts";

const DISCORD_CDN = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const SIGNED_PARAMS = ["ex", "is", "hm"];

// 디스코드 첨부 파일 주소에서 서명을 뗀 것. 그 밖의 주소와 주소가 아닌 것은 그대로
function unsigned(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (!DISCORD_CDN.has(parsed.hostname)) return url;
  for (const name of SIGNED_PARAMS) parsed.searchParams.delete(name);
  return parsed.toString();
}

/** 재생 항목 키. 모르면 null */
function itemKeyOf(audioUrl: string | null | undefined): string | null {
  if (inputKind(audioUrl) === "direct") return `dl:${md5(unsigned(String(audioUrl)))}`;
  return audioKeyOf(audioUrl);
}

/** 기록에 남길 요청 키. 직접 링크는 항목 키와 같은 해시, 나머지(유튜브, 스포티파이 링크, 자동재생의 소스:id)는 그대로 */
function requestKeyOf(requestKey: string | null | undefined): string | null {
  if (!requestKey) return null;
  return inputKind(requestKey) === "direct" ? `dl:${md5(unsigned(requestKey))}` : requestKey;
}

export { itemKeyOf, requestKeyOf };
