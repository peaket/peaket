// 분석 저장소에 넘기는 운영 기록 한 줄(docs/features/analytics.md §3.2 brz_ops_command·brz_ops_case·brz_slo_snapshot, ADR-0703, ADR-0726).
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

/**
 * 온세일 창(판매 시작 10분 전부터 60분 뒤까지) 동안 한 단계가 받은 요청과 실패, 그리고 목표.
 * 지표에는 회차 라벨이 없어 그 시간대의 서비스 전체 값이다(docs/observability.md §4 'SLO 기록 규칙과 원천'과 같은 셈)
 */
export interface SloRecordRow {
  readonly event_id: string;
  /** hold·payment_accept·payment_confirm·seat_status·queue_entry */
  readonly journey: string;
  readonly window_from: string;
  readonly window_to: string;
  readonly requests: number;
  readonly errors: number;
  /** 목표 성공률(예 0.9995) */
  readonly target: number;
}

/** 한 단계의 창 합계 */
export type SloWindow = Pick<SloRecordRow, 'journey' | 'requests' | 'errors' | 'target'>;

export interface SloSource {
  /** 창이 끝난 때에서 거꾸로 센 단계마다의 합계. 기록이 없는 단계는 빠진다(0으로 지어내지 않는다) */
  window(fromMs: number, toMs: number): Promise<readonly SloWindow[]>;
}

/** 판매가 시작된 회차(core-svc 온세일 일정) */
export interface OnsaleOpens {
  opensBetween(fromMs: number, toMs: number): Promise<readonly { readonly eventId: string; readonly opensAtMs: number; readonly extra?: boolean }[]>;
}

/** close-runner INTAKE_TARGETS의 하위 폴더 이름 */
export type OpsRecordFolder = 'ops-command' | 'ops-case' | 'ops-slo';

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
