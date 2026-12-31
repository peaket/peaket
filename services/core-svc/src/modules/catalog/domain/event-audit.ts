// 관제가 회차를 바꾼 기록을 ops 감사로 보내는 저장소의 포트(event_scale_change, event_open_delay, event_extra_open_change).

export interface EventAuditRow {
  id: string;
  changedAt: Date;
}

export interface EventAuditStore<Row extends EventAuditRow> {
  /** 아직 보내지 못한 줄을 바꾼 시각 차례로 */
  unsent(limit: number): Promise<Row[]>;
  /** 처음 보낸 시각만 남긴다 */
  markSent(id: string, at: Date): Promise<void>;
  /** 거절 한 번을 센다. 정한 횟수(SELLER_CHANGE_AUDIT_MAX_REFUSALS)면 더 보내지 않는다 */
  refuse(id: string, at: Date): Promise<{ refusedCount: number; failed: boolean }>;
  backlog(): Promise<{ failed: number; oldestUnsentAt: Date | null }>;
}
