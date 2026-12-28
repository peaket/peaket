// SCR-049 정산서 표의 거르기(d5 §7.10 ②): 종류·결제 상점·상태, 그리고 지급일과 상관없이 보기.
import type { ListOpsSettlementsParams } from '@peaket/api-client/model';

export type StoreChoice = 'TOSS_STANDARD' | 'TOSS_ESCROW' | 'TOSS_ONSITE' | 'PORTONE';

export interface StatementFilter {
  kind: '' | 'EVENT' | 'PRODUCT';
  store: '' | StoreChoice;
  status: string;
  /** 켜면 고른 지급일이 아니라 모든 지급일의 정산서를 본다(이의·보류가 어느 날에 있는지 모를 때) */
  isAnyDate: boolean;
}

export const ALL_STATEMENTS: StatementFilter = { kind: '', store: '', status: '', isAnyDate: false };

export const STORE_CHOICES: readonly { value: StoreChoice; label: string }[] = [
  { value: 'TOSS_STANDARD', label: '토스페이먼츠 일반' },
  { value: 'TOSS_ESCROW', label: '토스페이먼츠 에스크로' },
  { value: 'TOSS_ONSITE', label: '토스페이먼츠 현장 단말기' },
  { value: 'PORTONE', label: '포트원' },
];

/** 고를 수 있는 상태. 앞의 넷은 사람이 봐야 하는 것이다 */
export const STATUS_CHOICES = ['DISPUTED', 'HELD', 'FAILED', 'CARRIED_OVER', 'NOTIFIED', 'CONFIRMED', 'SCHEDULED', 'PAID'] as const;

const STORE_QUERY: Readonly<Record<StoreChoice, Pick<ListOpsSettlementsParams, 'pg' | 'pgStore'>>> = {
  TOSS_STANDARD: { pg: 'TOSS', pgStore: 'STANDARD' },
  TOSS_ESCROW: { pg: 'TOSS', pgStore: 'ESCROW' },
  TOSS_ONSITE: { pg: 'TOSS', pgStore: 'ONSITE' },
  PORTONE: { pg: 'PORTONE' },
};

export const isNarrowed = (f: StatementFilter): boolean => f.kind !== '' || f.store !== '' || f.status !== '';

export const statementParams = (payoutDate: string, f: StatementFilter): ListOpsSettlementsParams => ({
  ...(f.isAnyDate ? {} : { payoutDate }),
  ...(f.kind ? { kind: f.kind } : {}),
  ...(f.store ? STORE_QUERY[f.store] : {}),
  ...(f.status ? { status: f.status } : {}),
});
