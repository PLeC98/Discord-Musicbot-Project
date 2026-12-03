// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// DB 스냅샷의 형식. 화면도 import하므로 Node 없는 모듈이다.

/** 스냅샷에 담는 DB(파일 이름에서 .db를 뺀 것). 뜨고 정리하는 차례다 */
const SNAPSHOT_DBS = ["settings", "users", "listening"] as const;
type SnapshotDb = (typeof SNAPSHOT_DBS)[number];

/** daily: 하루 한 번, before-import, before-restore, before-reset: 불러오기, 복원, 초기화로 바꾸기 전 */
type SnapshotKind = "daily" | "before-import" | "before-restore" | "before-reset";
/** 스냅샷 파일 하나. at: 이름의 시각(ms), bytes: 크기(바이트) */
type Snapshot = { name: string; kind: SnapshotKind; at: number; bytes: number };
/** 같은 종류와 시각의 묶음. key: 묶음 이름(복원 요청에 보낸다), bytes: DB마다 사본 크기(바이트, 묶음에 없는 DB는 빠진다) */
type SnapshotSet = { key: string; kind: SnapshotKind; at: number; bytes: Partial<Record<SnapshotDb, number>> };
/** DB마다 마지막으로 뜬 사본의 검사. at: 검사한 시각(ms) */
type SnapshotCheck = { db: SnapshotDb; at: number; ok: boolean };
/** 다음 기동에 복원하려고 예약한 묶음과 DB */
type StagedSnapshot = { key: string; dbs: SnapshotDb[] };
/** 백업 탭의 목록. staged: 예약한 복원(없으면 null), checks: 이번 실행에서 뜬 사본의 검사 결과(뜬 적이 없는 DB는 빠진다), broken: 남아 있는 깨진 DB 파일 사본의 이름 */
type SnapshotsView = { rows: SnapshotSet[]; staged: StagedSnapshot | null; checks: SnapshotCheck[]; broken: string[] };

export { SNAPSHOT_DBS };
export type { SnapshotDb, SnapshotKind, Snapshot, SnapshotSet, SnapshotCheck, StagedSnapshot, SnapshotsView };
