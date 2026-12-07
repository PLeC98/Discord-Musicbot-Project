// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 모든 응답에 붙는 보안 헤더. 정적 에셋 응답에도 붙어야 하므로 체인 맨 앞에 등록한다.
//
// Helmet을 쓰지 않는 이유: 기본 14종 중 이 앱에서 값이 있는 건 아래 4개 + CSP뿐이고,
// 나머지는 무의미하거나 운영 환경을 깨뜨린다. 특히 켜면 안 되는 것.
//   HSTS  모든 응답에 붙이면 localhost, IP, 다른 이름으로 열어 본 브라우저가 그 호스트를 HTTPS 전용으로 오래 기억한다.
//         https 공개 주소의 호스트로 온 HTTPS 응답에만 따로 붙인다(dashboard/browser-side의 strictTransport).
//   COEP  CORP/CORS 헤더 없는 외부 리소스를 차단한다 → 외부 CDN 썸네일이 전부 깨진다.
//   COOP  OAuth를 팝업 방식으로 바꾸면 조용히 깨진다.
// 끄는 설정이 켜는 설정보다 길어지므로 직접 쓴다.

// img-src를 https: 전체로 여는 이유: 썸네일이 유튜브, 스포티파이, 사운드클라우드, 디스코드
// CDN에서 온다. 호스트 화이트리스트는 플랫폼이 CDN을 바꾸는 순간 이미지를 조용히 깨뜨린다.
// blob: 은 화면이 앨범 아트, 봇 프로필 이미지를 블러 처리해 만든 배경 이미지다(dashboard/src/theme/art.ts). 빠지면 배경이 비어 보인다.
// media-src의 blob: 은 로그인 배경 영상이다: hls.js가 MediaSource를 blob: 주소로 영상에 붙인다. 빠지면 영상이 막혀 정지 이미지만 보인다.
// connect-src의 디스코드 CDN은 봇 정보 탭의 로고다: 봇 아바타(움직이는 GIF)의 프레임을 풀려면 바이트를 fetch 해야 한다(<img> 를 캔버스에 그리면 첫 프레임만 나온다).
//
// style-src에 'unsafe-inline'이 없는 근거: 빌드 산출물에 인라인 <style>도 style= 속성도
// 없고, 컴포넌트의 :style 바인딩은 CSSOM(el.style)이라 CSP 대상이 아니다.
import type { NextFunction, Request, Response } from "express";

const CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob: https:", "connect-src 'self' https://cdn.discordapp.com", "media-src 'self' blob:", "font-src 'self'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'"].join("; ");

function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff"); // 정적 파일을 서빙하므로 MIME 스니핑 차단
  res.setHeader("X-Frame-Options", "DENY"); // 대시보드가 iframe에 들어갈 용례 없음
  res.setHeader("Referrer-Policy", "no-referrer"); // 외부 링크로 내부 주소, 포트가 새지 않게
  next();
}

export { securityHeaders, CSP };
