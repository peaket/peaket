// 팬 조회(SCR-066, F-06-5)의 티켓·양도 읽기 값과 순수 규칙. 어댑터는 이 파일의 포트만 구현한다(architecture §3.1).
/** 한 쪽 최대 건수 [가정](openapi 목록 limit). 더 큰 값을 주면 INVALID_ARGUMENT다 */
export const FAN_PAGE_LIMIT_MAX = 100;
/** limit을 비웠을 때 쓰는 기본 건수 */
export const FAN_PAGE_LIMIT_DEFAULT = 50;

export interface FanPageQuery {
  readonly after: string | null;
  readonly limit: number;
}

export interface FanTicketRow {
  readonly ticketId: string;
  readonly orderId: string;
  readonly eventId: string;
  readonly seatLabel: string;
  readonly status: string;
  readonly transferLocked: boolean;
  readonly holderIsPayer: boolean;
}

export interface FanTicketPage {
  readonly items: readonly (FanTicketRow & { readonly issuedAtMs: number })[];
  readonly nextCursor: string | null;
}

export interface FanTransferRow {
  readonly offerId: string;
  readonly ticketId: string;
  readonly direction: 'SENT' | 'RECEIVED';
  readonly counterpartAccountId: string;
  readonly status: string;
  readonly createdAtMs: number;
  readonly closedAtMs: number | null;
}

export interface FanTransferPage {
  readonly items: readonly (FanTransferRow & { readonly counterpartNicknameMasked: string | null })[];
  readonly nextCursor: string | null;
}

export interface FanTicketReads {
  listTickets(accountIds: readonly string[], q: FanPageQuery): Promise<FanTicketPage>;
  listTransfers(accountIds: readonly string[], q: FanPageQuery): Promise<FanTransferPage>;
}

/** 닉네임 가림(양도 상대). ops-svc fan-lookup과 같은 규칙 */
export function maskNickname(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const chars = [...value.trim()];
  return chars.length === 0 ? null : `${chars[0]}***`;
}

/** 목록 커서(마지막 행의 키셋 값)를 화면이 해석하지 않도록 불투명한 base64url로 감싼다 */
export function encodeCursor(key: string): string {
  return Buffer.from(JSON.stringify({ v: 1, k: key }), 'utf8').toString('base64url');
}

/** 잘못된 커서는 undefined(INVALID_ARGUMENT). 빈 값은 null(첫 쪽) */
export function decodeCursor(raw: string | undefined): string | null | undefined {
  if (raw === undefined || raw === '') return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { v?: unknown; k?: unknown };
    if (v.v !== 1 || typeof v.k !== 'string' || v.k.length === 0) return undefined;
    return v.k;
  } catch {
    return undefined;
  }
}
