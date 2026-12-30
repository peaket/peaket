// 정산서 내려받기 파일의 내용(openapi createPartnerEventSettlementExport·createPartnerSettlementExport, FR-027·062, ADR-0537).
// 금액은 정산서에 저장된 값을 그대로 옮긴다. 다시 셈하지 않는다. 계좌는 은행과 끝 4자리만이고, 배상은 건수와 합계만이다(settlement §9).
import { REFUND_BANKS } from '@peaket/validation/refund-account';
import type { HoldReason, Pg, PgStore, ReceivableCause, ReceivableMoveRecord, StatementRecord, StatementStatus } from './settlement.js';

export type StatementFileFormat = 'CSV' | 'XLSX' | 'PDF';

/** 숫자는 금액·건수, 글자는 그 밖의 값이다 */
export type StatementCell = string | number;

export interface StatementSheet {
  name: string;
  header: readonly string[];
  rows: readonly (readonly StatementCell[])[];
}

/** 정산서에 닿은 미수금 이동과 그 회차의 청구를 까닭마다 모은 줄. 사람 단위 값은 없다 */
export interface ReceivableSummaryLine {
  /** 청구는 정산서가 아니라 회차에 붙어 null이다 */
  statementId: string | null;
  kind: NonNullable<ReceivableMoveRecord['kind']> | 'BILLED';
  cause: ReceivableCause;
  count: number;
  amount: number;
}

/** 정산서에서 상계한 금액을 까닭마다 모은다. 되돌린 상계는 뺀다(더하면 정산서의 상계 금액이다) */
export function offsetsByCause(lines: readonly ReceivableSummaryLine[], statementId: string): { cause: ReceivableCause; count: number; amount: number }[] {
  const byCause = new Map<ReceivableCause, { count: number; amount: number }>();
  for (const line of lines) {
    if (line.statementId !== statementId || (line.kind !== 'OFFSET' && line.kind !== 'REVERSAL')) continue;
    const sign = line.kind === 'OFFSET' ? 1 : -1;
    const sum = byCause.get(line.cause) ?? { count: 0, amount: 0 };
    byCause.set(line.cause, { count: sum.count + sign * line.count, amount: sum.amount + sign * line.amount });
  }
  return [...byCause].filter(([, { amount }]) => amount > 0).map(([cause, sum]) => ({ cause, ...sum }));
}

/** 회차를 사람이 알아보는 이름. 읽지 못했으면 undefined다 */
export interface EventLabel {
  title: string;
  startsAt: Date;
}

const PG_LABEL: Readonly<Record<Pg, string>> = { TOSS: '토스페이먼츠', PORTONE: '포트원' };
const STORE_LABEL: Readonly<Record<PgStore, string>> = { STANDARD: '일반', ESCROW: '에스크로', ONSITE: '현장 단말기' };
const STATUS_LABEL: Readonly<Record<StatementStatus, string>> = {
  CALCULATED: '계산됨',
  NOTIFIED: '통지됨',
  DISPUTED: '이의 처리 중',
  CONFIRMED: '확정',
  HELD: '지급 보류',
  SCHEDULED: '지급 예정',
  FAILED: '지급 실패',
  PAID: '지급 완료',
  CARRIED_OVER: '다음으로 이월',
  SUPERSEDED: '새 판으로 바뀜',
};
const HOLD_LABEL: Readonly<Record<HoldReason, string>> = {
  KYC: 'KYC 필요',
  ACCOUNT_CHANGE: '계좌 변경 3영업일',
  BALANCE: '잔액 부족',
  ACCOUNT_MISMATCH: '포트원 계좌 불일치',
  SALE_SUSPENDED: '판매 중지',
  RECALCULATION: '회차 취소·연기로 다시 계산 중',
};
const KIND_LABEL: Readonly<Record<ReceivableSummaryLine['kind'], string>> = {
  OFFSET: '상계',
  GUARANTEE: '보증 충당',
  BILLED: '청구(남은 금액)',
  COLLECTED: '회수',
  WRITE_OFF: '손실 처리',
  REVERSAL: '상계 되돌림',
  SUPERSEDED: '새 판으로 닫음',
};
const CAUSE_LABEL: Readonly<Record<ReceivableCause, string>> = {
  REFUND_AFTER_PAYOUT: '정산 뒤 환급',
  CHARGEBACK: '카드 이의제기',
  COMPENSATION_ADVANCE: '미리 지급한 배상금',
  NEGATIVE_STATEMENT: '앞 정산서의 모자란 금액',
};
const BANK_LABEL: Readonly<Record<string, string>> = Object.fromEntries(REFUND_BANKS.map((b) => [b.code, b.label]));

const KST = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

/** 'YYYY-MM-DD HH:mm'(KST) */
const kstMinute = (at: Date): string => KST.format(at);

function accountText(s: StatementRecord): string {
  if (s.payoutAccountLast4 === null) return '없음';
  const bank = s.payoutBankCode === null ? '' : `${BANK_LABEL[s.payoutBankCode] ?? `은행 코드 ${s.payoutBankCode}`} `;
  return `${bank}****${s.payoutAccountLast4}`;
}

type Column = readonly [title: string, valueOf: (s: StatementRecord) => StatementCell];

const MONEY_AND_STATE: readonly Column[] = [
  ['결제사', (s) => PG_LABEL[s.pg]],
  ['결제 상점', (s) => STORE_LABEL[s.pgStore]],
  ['판', (s) => s.revision],
  ['판매 대금(원)', (s) => s.grossAmount],
  ['환급(원)', (s) => s.refundAmount],
  ['중개수수료(원)', (s) => s.commissionAmount],
  ['수수료 부가세(원)', (s) => s.commissionVat],
  ['미수금 상계(원)', (s) => s.offsetAmount],
  ['수기 조정(원)', (s) => s.adjustmentAmount ?? 0],
  ['반품 배송비(원)', (s) => s.returnFeeAmount ?? 0],
  ['지급액(원)', (s) => s.payoutAmount],
  ['상태', (s) => STATUS_LABEL[s.status]],
  ['보류 사유', (s) => (s.status === 'HELD' && s.holdReason !== null ? HOLD_LABEL[s.holdReason] : '없음')],
  ['지급 예정일', (s) => s.payoutDate ?? '없음'],
  ['정산 계좌', accountText],
];

const UNKNOWN = '확인하지 못함';

function eventColumns(label: EventLabel | undefined): readonly Column[] {
  return [
    ['공연', () => label?.title ?? UNKNOWN],
    ['공연 시작(KST)', () => (label ? kstMinute(label.startsAt) : UNKNOWN)],
    ['회차 번호', (s) => s.eventId ?? '없음'],
  ];
}

const PERIOD_COLUMNS: readonly Column[] = [
  ['기간 시작', (s) => s.periodStart ?? '없음'],
  ['기간 끝', (s) => s.periodEnd ?? '없음'],
];

/** 파일에 담을 표. 미수금 내역이 없으면 정산서 표 하나다. 한 파일에는 같은 종류의 정산서만 담는다 */
export function statementSheets(statements: readonly StatementRecord[], receivables: readonly ReceivableSummaryLine[], label?: EventLabel): StatementSheet[] {
  const columns: readonly Column[] = [
    ['정산서 번호', (s) => s.statementId],
    ...(statements[0]?.kind === 'EVENT' ? eventColumns(label) : PERIOD_COLUMNS),
    ...MONEY_AND_STATE,
  ];
  const main: StatementSheet = { name: '정산서', header: columns.map(([title]) => title), rows: statements.map((s) => columns.map(([, valueOf]) => valueOf(s))) };
  if (receivables.length === 0) return [main];
  return [
    main,
    {
      name: '미수금 내역',
      header: ['정산서 번호', '구분', '까닭', '건수', '금액(원)'],
      rows: receivables.map((r) => [r.statementId ?? '회차 전체', KIND_LABEL[r.kind], CAUSE_LABEL[r.cause], r.count, r.amount]),
    },
  ];
}
