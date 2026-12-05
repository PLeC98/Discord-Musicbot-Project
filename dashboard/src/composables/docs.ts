// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 저장소로 가는 주소(첫 화면, 설명서 docs/). 저장소는 봇이 알려 준 소스 주소(SOURCE_REPO_URL, 없으면 원본 프로젝트)이고 기본 브랜치(HEAD)를 본다.
// 설명서는 주소 형식을 아는 곳(GitHub, GitLab)만 잇는다. 모르면 링크를 두지 않는다(틀린 주소로 보내느니 없는 편이 낫다)

import { ref } from "vue";

const repo = ref("");

/** 봇 정보(/api/bot)를 불러오면 호출한다 */
export function setDocsRepo(url: unknown): void {
  repo.value = typeof url === "string" ? url.replace(/\/+$/, "").replace(/\.git$/, "") : "";
}

/** 저장소 첫 화면의 주소와 이름(GitHub, GitLab, 그 밖은 null). 저장소를 모르면 null */
export function repoLink(): { url: string; host: "GitHub" | "GitLab" | null } | null {
  try {
    const host = new URL(repo.value).hostname;
    return { url: repo.value, host: host === "github.com" ? "GitHub" : host === "gitlab.com" ? "GitLab" : null };
  } catch {
    return null;
  }
}

/** 저장소 안 파일(예: docs/favicon.md)의 주소. 저장소를 모르거나 형식을 모르면 null */
export function docUrl(file: string): string | null {
  let host: string;
  try {
    host = new URL(repo.value).hostname;
  } catch {
    return null;
  }
  if (host === "github.com") return `${repo.value}/blob/HEAD/${file}`;
  if (host === "gitlab.com") return `${repo.value}/-/blob/HEAD/${file}`;
  return null;
}
