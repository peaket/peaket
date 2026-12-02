// 팬 조회(SCR-066, F-06-5)의 purchase 쪽 읽기 값. 부르는 쪽은 ops-svc뿐이다.
// 주문의 예매자 이름·전화번호 원문은 unmask 응답에만 싣고, 목록은 가린 값만 준다.
export interface FanOrderRecord {
  readonly orderId: string;
  readonly bookingNo: string | null;
  readonly eventId: string;
  readonly status: string;
  readonly amount: number;
  readonly createdAtMs: number;
  /** 주문에 저장된 예매자 원문. 응답으로 나갈 때 가린다 */
  readonly buyerName: string | null;
  readonly buyerPhone: string | null;
}

export interface FanOrderPage {
  readonly items: readonly FanOrderRecord[];
  readonly nextCursor: string | null;
}

export interface FanOrderQuery {
  /** 마지막 줄의 (createdAtMs, orderId). 첫 쪽이면 null */
  readonly before: { readonly createdAtMs: number; readonly orderId: string } | null;
  readonly limit: number;
}

export interface FanOrderReads {
  /** 예매번호(13자리)나 주문 ID로 그 주문의 계정을 찾는다. 없으면 undefined */
  accountOf(ref: string): Promise<string | undefined>;
  /** 계정 묶음의 주문을 최신순으로 준다(limit+1을 받아 다음 쪽을 가른다) */
  list(accountIds: readonly string[], q: FanOrderQuery): Promise<FanOrderPage>;
  /** 그 계정 묶음의 주문 하나. 없거나 남의 주문이면 undefined */
  find(orderId: string, accountIds: readonly string[]): Promise<FanOrderRecord | undefined>;
}

/** 이름 가림: ops-svc fan-lookup과 같은 규칙(첫 글자·끝 글자만) */
export function maskName(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const chars = [...value.trim()];
  if (chars.length === 0) return null;
  if (chars.length === 1) return '*';
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

/** 휴대폰 번호 가림: 끝 네 자리만 남긴다 */
export function maskPhone(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length === 0) return null;
  if (digits.length < 4) return '****';
  return `****${digits.slice(-4)}`;
}

/** 내부 HTTP 커서는 `createdAtMs|orderId`다. ops-svc fan-lookup 커서와 같은 모양이라 그대로 넘긴다 */
export function encodeCursor(createdAtMs: number, orderId: string): string {
  return `${createdAtMs}|${orderId}`;
}

/** 잘못된 커서는 undefined(400으로 답한다). 빈 값은 null(첫 쪽) */
export function decodeCursor(raw: string | undefined): { createdAtMs: number; orderId: string } | null | undefined {
  if (raw === undefined || raw === '') return null;
  const at = raw.indexOf('|');
  if (at <= 0) return undefined;
  const createdAtMs = Number(raw.slice(0, at));
  const orderId = raw.slice(at + 1);
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) return undefined;
  return { createdAtMs, orderId };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
