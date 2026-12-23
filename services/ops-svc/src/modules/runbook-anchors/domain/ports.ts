// 런북 앵커 편입의 포트(ADR-0535).
import type { AnchorObject, AnchorRecord, AnchorVersion } from './anchor.js';

/** 감사 앵커 버킷의 런북 자리(읽기만 한다) */
export interface RunbookAnchorSource {
  /**
   * runbook/v1/ 아래 모든 객체의 모든 판과 삭제 표시. 같은 객체의 판은 쓴 차례(옛것 먼저)다.
   * 최신 판만 보면 PARTIAL 뒤 다시 보낸 결과가 앞 결과를 가린다
   */
  listVersions(): Promise<{ readonly versions: readonly AnchorVersion[]; readonly deleteMarkers: readonly AnchorVersion[] }>;
  read(version: AnchorVersion): Promise<AnchorObject>;
}

export interface RunbookAnchorLedger {
  /** 이 앵커를 이미 체인에 넣었는가. 같은 사건 키를 다른 종류의 기록이 쓰고 있으면 'taken'이다 */
  stateOf(eventKey: string, recordType: AnchorRecord['recordType'], commandId: string): Promise<'absent' | 'imported' | 'taken'>;
  /** 체인에 한 번만 덧붙인다(사건 키와 체인 행이 한 트랜잭션) */
  append(eventKey: string, record: AnchorRecord): Promise<{ readonly seq: number; readonly duplicate: boolean }>;
}
