// 스냅샷 묶음 가운데 설정 DB 사본(이름, 종류, 시각). 새것부터
import * as snapshots from "../../src/store/snapshots.ts";

function settingsSnapshots() {
  return snapshots
    .sets()
    .filter((set) => set.bytes.settings !== undefined)
    .map((set) => ({ name: `settings-${set.key}.db`, kind: set.kind, at: set.at }));
}

export { settingsSnapshots };
