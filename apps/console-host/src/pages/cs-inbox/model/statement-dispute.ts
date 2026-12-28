// SCR-045 정산 이의 건의 정산서와 이의, 기각과 수기 조정 요청의 화면 규칙(d5 §7.6 '[우·정산 이의]', docs/features/settlement.md §4.2·§4.3, openapi CsCaseDetail.statementDispute).
// node --test가 이 파일만 읽으므로 런타임 의존을 두지 않는다.

export type DisputeReason = 'GROSS_AMOUNT' | 'REFUND_AMOUNT' | 'COMMISSION' | 'OFFSET' | 'OTHER';

const REASON_LABELS: Readonly<Record<DisputeReason, string>> = {
  GROSS_AMOUNT: '판매 대금이 다름',
  REFUND_AMOUNT: '환급액이 다름',
  COMMISSION: '중개수수료가 다름',
  OFFSET: '상계 금액이 다름',
  OTHER: '그 밖의 이의',
};
const STATUS_LABELS: Readonly<Record<string, string>> = {
  CALCULATED: '계산됨',
  NOTIFIED: '통지됨',
  DISPUTED: '이의 중',
  CONFIRMED: '확정',
  HELD: '보류',
  SCHEDULED: '지급 예정',
  FAILED: '지급 실패',
  PAID: '지급 완료',
  CARRIED_OVER: '다음 정산서로 이월',
  SUPERSEDED: '새 정산서로 바뀜',
};
const RESULT_TEXTS: Readonly<Record<string, string>> = {
  ADJUSTED: '이의를 인정해 정산서를 조정했습니다.',
  DISMISSED: '이의를 기각했습니다.',
  SUPERSEDED: '정산서를 다시 계산해 이 이의는 닫혔습니다.',
};

export interface StatementDisputeView {
  statementId: string;
  disputeId: string;
  kindLabel: string;
  eventId: string | null;
  /** 상품 정산서의 주. 회차 정산서면 null */
  periodText: string | null;
  amounts: { label: string; value: string }[];
  payout: string;
  statusLabel: string;
  dueAt: string | null;
  reason: DisputeReason;
  reasonLabel: string;
  detail: string | null;
  disputedAt: string | null;
  /** 아직 기각하거나 조정하지 않은 이의인가 */
  isOpen: boolean;
  /** 끝난 이의의 결과. 열려 있으면 null */
  resultText: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const won = (v: number): string => `${v < 0 ? '−' : ''}₩${Math.abs(v).toLocaleString('ko-KR')}`;
const isReason = (v: unknown): v is DisputeReason => typeof v === 'string' && Object.hasOwn(REASON_LABELS, v);

const AMOUNTS: readonly { key: string; label: string }[] = [
  { key: 'grossAmount', label: '판매 대금' },
  { key: 'refundAmount', label: '환급' },
  { key: 'commissionAmount', label: '중개수수료' },
  { key: 'commissionVat', label: '부가세' },
  { key: 'offsetAmount', label: '상계' },
];

/** 상세 응답의 statementDispute. 칸이 없거나 금액을 읽지 못하면 null이다(0원으로 채우지 않는다) */
export function statementDisputeOf(raw: unknown): StatementDisputeView | null {
  const d = isRecord(raw) && isRecord(raw.statementDispute) ? raw.statementDispute : null;
  if (!d) return null;
  const statementId = textOf(d.statementId);
  const disputeId = textOf(d.disputeId);
  const status = textOf(d.status);
  if (!statementId || !disputeId || !status || !isReason(d.disputeReasonCode)) return null;
  if (![...AMOUNTS.map((a) => d[a.key]), d.payoutAmount].every(Number.isSafeInteger)) return null;
  const isOpen = status === 'DISPUTED' && textOf(d.disputeResult) === null;
  return {
    statementId,
    disputeId,
    kindLabel: d.kind === 'PRODUCT' ? '상품 정산서' : '회차 정산서',
    eventId: textOf(d.eventId),
    periodText: textOf(d.periodStart) && textOf(d.periodEnd) ? `${String(d.periodStart)} ~ ${String(d.periodEnd)}` : null,
    amounts: AMOUNTS.map(({ key, label }) => ({ label, value: won(d[key] as number) })),
    payout: won(d.payoutAmount as number),
    statusLabel: STATUS_LABELS[status] ?? '확인 필요',
    dueAt: textOf(d.disputeDueAt),
    reason: d.disputeReasonCode,
    reasonLabel: REASON_LABELS[d.disputeReasonCode],
    detail: textOf(d.disputeDetail),
    disputedAt: textOf(d.disputedAt),
    isOpen,
    resultText: isOpen ? null : (RESULT_TEXTS[String(d.disputeResult)] ?? '이 이의는 이미 끝났습니다.'),
  };
}

export const LEAD_ONLY_TEXT = '정산 이의의 기각과 수기 조정 요청은 CS 책임자(cs_lead)가 합니다';
export const DISMISSAL_REASON_MAX = 2_000;
export const EVIDENCE_NOTE_MAX = 2_000;

export function dismissalIssue(reason: string): string | null {
  const length = reason.trim().length;
  if (length === 0) return '기각하는 까닭을 적어 주세요';
  return length > DISMISSAL_REASON_MAX ? '기각하는 까닭은 2,000자까지입니다' : null;
}

export type AdjustmentDraft = { ok: true; amount: number; evidenceNote: string } | { ok: false; field: 'amount' | 'evidenceNote'; text: string };

/** 조정 금액(±)과 근거 메모를 읽는다. '그 밖의 이의'는 서버도 근거 메모를 요구한다 */
export function adjustmentDraftOf(input: { amount: string; evidenceNote: string }, reason: DisputeReason): AdjustmentDraft {
  const compact = input.amount.replaceAll(',', '').replace('−', '-').trim();
  const amount = /^[+-]?\d+$/.test(compact) ? Number(compact) : Number.NaN;
  if (!Number.isSafeInteger(amount) || amount === 0) return { ok: false, field: 'amount', text: '조정 금액을 0이 아닌 숫자(원)로 적어 주세요. 지급을 줄이면 앞에 −를 붙입니다' };
  const evidenceNote = input.evidenceNote.trim();
  if (evidenceNote.length > EVIDENCE_NOTE_MAX) return { ok: false, field: 'evidenceNote', text: '근거 메모는 2,000자까지입니다' };
  if (reason === 'OTHER' && evidenceNote === '') return { ok: false, field: 'evidenceNote', text: '그 밖의 이의를 인정할 때는 근거 메모가 필요합니다' };
  return { ok: true, amount, evidenceNote };
}

/** 적은 금액이 지급을 늘리는지 줄이는지. 숫자가 아니면 null */
export function adjustmentEffectText(amount: string): string | null {
  const draft = adjustmentDraftOf({ amount, evidenceNote: '' }, 'GROSS_AMOUNT');
  return draft.ok ? `지급액을 ${won(Math.abs(draft.amount))} ${draft.amount > 0 ? '늘립니다' : '줄입니다'}` : null;
}

const PROBLEM_TEXTS: Readonly<Record<string, string>> = {
  'settlement-not-disputed': '이미 끝난 이의입니다. 지금 상태를 다시 불러왔습니다.',
  'settlement-dispute-not-open': '이미 끝난 이의입니다. 지금 상태를 다시 불러왔습니다.',
  'settlement-adjustment-dispute-not-open': '이미 끝난 이의입니다. 지금 상태를 다시 불러왔습니다.',
  'settlement-state-conflict': '정산서가 그사이 바뀌었습니다. 다시 불러온 상태를 확인해 주세요.',
  'settlement-adjustment-pending': '이 정산서에 승인을 기다리는 조정이 이미 있습니다. 승인 업무에서 확인해 주세요.',
  'settlement-adjustment-not-allowed': '지금 상태의 정산서는 조정할 수 없습니다.',
  'settlement-adjustment-dispute-mismatch': '이의의 내용이 바뀌었습니다. 다시 불러온 상태를 확인해 주세요.',
  'settlement-adjustment-note-required': '이 이의를 인정하려면 근거 메모가 필요합니다.',
};

/** 기각·조정 요청의 거절. reload면 정산서의 지금 상태를 다시 읽는다 */
export function disputeProblemOf(e: unknown): { text: string; reload: boolean } {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  const type = typeof p.type === 'string' ? (p.type.split('/').pop() ?? '') : '';
  const text = PROBLEM_TEXTS[type];
  if (text) return { text, reload: p.status === 409 || type === 'settlement-adjustment-dispute-mismatch' };
  if (p.status === 403) return { text: `${LEAD_ONLY_TEXT}.`, reload: false };
  if (p.status === 404) return { text: '정산서를 찾지 못했습니다.', reload: true };
  if (p.status === 400 || p.status === 422) return { text: '적은 내용을 확인해 주세요.', reload: false };
  return { text: '정산 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
}
