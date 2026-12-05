// 결정 기록 표의 행 모양(F-04-21, migrations/0061_decision_record.sql, docs/data.md decision_record).
// SQL은 Drizzle SQL형 빌더로 쓰고, 이 파일은 형만 둔다(ADR-0037 결정 1).
export interface DecisionRecordRow {
  readonly id: string;
  readonly event_id: string;
  readonly trigger_rule: string;
  readonly trigger_stage: string;
  readonly kind: string;
  readonly summary: string;
  readonly decision: string;
  readonly evidence_strength: string;
  readonly expected_effect: { metric: string; target: string; checkAfterEvents: number } | string;
  readonly revert_condition: string;
  readonly ref: string | null;
  readonly partner_response: string;
  readonly status: string;
  readonly check_result: string | null;
  readonly decided_by: string;
  readonly decided_at: Date | string;
  readonly version: number | string;
}
