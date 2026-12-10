// SCR-011 결제 전 부정 예매 양도 잠금 안내(d5 §5.11, R-T31 ⑬, ADR-0173 결정 3).
// 이 계정에 이 회차의 결제자(PAYER) 소명 요청이 있고 잠금이 살아 있을 때만 안내한다. 결제 버튼은 막지 않는다.
// Node 시험 실행기가 그대로 읽으므로 런타임 import 없이 지울 수 있는 TS 문법만 쓴다.
import type { FraudAppealViewPage } from '@peaket/api-client/model';

export interface CheckoutFraudLock {
  /** 잠금이 풀리는 가장 늦은 때(서버가 준 ISO 시각) */
  lockExpiresAt: string;
}

/** 이 회차의 결제자 잠금 항목(여럿이면 첫 항목). 없으면 undefined */
export function checkoutFraudLockFrom(page: FraudAppealViewPage | undefined, eventId: string): CheckoutFraudLock | undefined {
  const hit = page?.items?.find((a) => a.eventId === eventId && a.party === 'PAYER' && a.lockActive === true && typeof a.lockExpiresAt === 'string');
  return hit?.lockExpiresAt ? { lockExpiresAt: hit.lockExpiresAt } : undefined;
}

/**
 * GET /v1/fraud-appeal-requests의 첫 쪽만 보고 이 회차 잠금을 고른다(쪽을 넘기지 않는다, 결제 화면 경로를 무겁게 하지 않는다).
 * 실패·401·깨진 본문은 안내 없이 undefined다(거부하지 않으므로 결제를 막지 않는다).
 */
export async function loadCheckoutFraudLock(fetchImpl: typeof fetch, eventId: string): Promise<CheckoutFraudLock | undefined> {
  try {
    const res = await fetchImpl('/v1/fraud-appeal-requests', { method: 'GET', headers: { accept: 'application/json' } });
    if (!res.ok) return undefined;
    return checkoutFraudLockFrom((await res.json()) as FraudAppealViewPage, eventId);
  } catch {
    return undefined;
  }
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 잠금 기한을 안내 글에 넣는 모양('12월 19일 10:00', 한국 표준시)으로 바꾼다 */
export function lockExpiresText(lockExpiresAt: string): string {
  const d = new Date(Date.parse(lockExpiresAt) + KST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * SCR-011 주문·결제의 '부정 예매 조사로 양도가 잠기는 회차' warning 상자(d5 §5.11, 약관법 제3조 제3항 설명의무, ADR-0173 결정 3).
 * 이 계정에 이 회차의 PAYER 소명 요청이 있고 lockActive가 참일 때만 보인다. 결제 버튼은 그대로다.
 * 결제 첫 화면에서 entities/appeal의 부정 예매 범주 표·목업까지 싣지 않으려고 이 문구만 결제 로컬 모듈에 둔다(CIFIX-WB ②, F-05-11).
 */
export function checkoutLockWarning(lockExpiresAtText: string): string {
  return `이 회차 표는 부정 예매 조사가 끝날 때까지(늦어도 ${lockExpiresAtText}) 양도가 잠깁니다. 입장과 직접 취소(취소 수수료 기준대로)는 그대로 할 수 있습니다`;
}
