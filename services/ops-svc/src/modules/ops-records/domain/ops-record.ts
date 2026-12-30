// 분석 저장소에 넘기는 운영 기록 한 줄(docs/features/analytics.md §3.2 brz_ops_command·brz_ops_case, ADR-0703).
// 사유 글, 관리 계정, 팬 계정, 대상 번호는 싣지 않는다. 칸 이름은 브론즈 표와 같다.

export interface CommandRecordRow {
  readonly command_id: string;
  readonly seq: number;
  readonly command_kind: string;
  /** 명령 사건 이름(CREATED·ACKED 등) */
  readonly type: string;
  readonly actor_role: string;
  readonly event_id: string;
  readonly reason_code: string;
  readonly occurred_at: string;
  /** 명령의 지금 상태 */
  readonly result: string;
  readonly dry_run: 0 | 1;
}

export interface CaseRecordRow {
  readonly case_id: string;
  readonly kind: string;
  readonly status: string;
  readonly event_id: string;
  readonly reason_code: string;
  readonly opened_at: string;
  readonly due_at: string | null;
  readonly closed_at: string | null;
  readonly outcome: string;
}

/** close-runner INTAKE_TARGETS의 하위 폴더 이름 */
export type OpsRecordFolder = 'ops-command' | 'ops-case';

export interface OpsRecordSource {
  /** sinceMs 뒤에 명령이나 이의가 바뀐 회차 */
  changedEvents(sinceMs: number): Promise<readonly string[]>;
  commands(eventId: string): Promise<readonly CommandRecordRow[]>;
  cases(eventId: string): Promise<readonly CaseRecordRow[]>;
}

/** 분석 수집 자리. 같은 내용을 다시 써도 결과가 같아야 한다 */
export interface OpsRecordIntake {
  write(folder: OpsRecordFolder, eventId: string, body: string): Promise<void>;
}

/** 한 줄에 하나씩, 마지막 줄에도 줄 끝을 붙인다(마감 실행기가 쓰다 만 파일을 가려낸다) */
export const jsonLines = (rows: readonly object[]): string => rows.map((r) => `${JSON.stringify(r)}\n`).join('');
