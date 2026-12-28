// SCR-045 operator·commander가 처리하는 지급·대사·KYC 건의 안내와 처리 메모(d5 §7.6 '[우·결제사 잔액 대사 차이]'와 'operator·commander가 처리하는 정산 건의 화면').
// node --test가 이 파일만 읽으므로 런타임 의존을 두지 않는다.

const PAYOUT_GUIDE = '원인을 고쳐 다시 보내거나 파트너에게 계좌를 확인해 달라고 요청합니다. 지급이 됐는지 모르면 다시 보내기 전에 정산 지급 화면에서 결제사의 지금 상태를 확인합니다.';

/** 종류마다 무엇을 해야 하는지 한 줄(d5 §7.6 건 종류 표의 '처리 행동') */
const GUIDES: Readonly<Record<string, string>> = {
  SELLER_KYC_REQUIRED: '파트너에게 안내합니다. 기한이 지나도 승인되지 않으면 토스페이먼츠 상점관리자의 셀러 KYC 심사에서 상태를 보고, 제출 대기면 안내문을 다시 보내고 수정 요청이면 보완할 것을 알립니다. 승인되면 다음 지급 묶음에 들어갑니다.',
  PAYOUT_ERROR: PAYOUT_GUIDE,
  PAYOUT_FAILED: PAYOUT_GUIDE,
  PAYOUT_DELAYED: PAYOUT_GUIDE,
  PORTONE_PAYOUT_EXECUTION: '지급일 15시까지 포트원 콘솔에서 잔액을 다시 보고 실행합니다. 모자라면 실행하지 않고 잔액 부족을 적습니다. 실행한 기록은 정산 지급 화면에 남깁니다.',
  PORTONE_LEDGER_MISMATCH: 'commander가 포트원 콘솔의 입출금 내역과 파트너 화면을 확인합니다. 정당한 출금이 아니면 보안 사고로 넘깁니다. 계좌가 바뀌었으면 파트너가 정산 계좌를 다시 내야 지급 보류가 풀립니다.',
  PG_BALANCE_MISMATCH: '결제사 잔액은 지급 가능 금액과 정산 대기 금액을 더한 값입니다. 결제사 거래와 장부(승인·취소·수수료·지급)를 대조해 차이가 생긴 까닭을 적습니다. 잔액이 모자라는지는 정산 지급 화면에서 따로 봅니다.',
};

export const settlementOpsGuideOf = (kind: string): string | null => GUIDES[kind] ?? null;

export const MEMO_MAX = 2_000;

/** 결제사 잔액 대사 차이의 설명. 고른 것이 메모 앞에 붙는다 */
export const BALANCE_EXPLANATIONS = ['원 미만 끝수', '정산 대기 시점 차이', '그 밖의 원인'] as const;
export type BalanceExplanation = (typeof BALANCE_EXPLANATIONS)[number];

export interface OpsMemo {
  explanation: BalanceExplanation | null;
  text: string;
}

export const needsExplanation = (kind: string): boolean => kind === 'PG_BALANCE_MISMATCH';

/** 앞서 남긴 처리 기록을 이어 고칠 수 있게 되읽는다 */
export function memoOf(kind: string, resultNote: string | null): OpsMemo {
  const note = resultNote ?? '';
  const explanation = needsExplanation(kind) ? (BALANCE_EXPLANATIONS.find((x) => note.startsWith(`${x}: `)) ?? null) : null;
  return { explanation, text: explanation ? note.slice(explanation.length + 2) : note };
}

/** 보낼 결과 메모. 고칠 것이 있으면 그 까닭이다 */
export function memoNoteOf(kind: string, { explanation, text }: OpsMemo): { ok: true; note: string } | { ok: false; text: string } {
  if (needsExplanation(kind) && explanation === null) return { ok: false, text: '차이의 설명을 골라 주세요' };
  if (text.trim() === '') return { ok: false, text: needsExplanation(kind) ? '원인 메모를 적어 주세요' : '처리 메모를 적어 주세요' };
  const note = explanation === null ? text.trim() : `${explanation}: ${text.trim()}`;
  return [...note].length > MEMO_MAX ? { ok: false, text: '메모는 2,000자까지입니다' } : { ok: true, note };
}
