import { ProblemError } from '@peaket/platform';

/** 승인 업무 목록의 이어 받을 자리: 앞 쪽의 마지막 줄과, 지금까지 보인 줄 수 */
export interface ApprovalListCursor {
  readonly requestedAt: string;
  readonly approvalId: string;
  readonly shown: number;
}

export const encodeListCursor = (c: ApprovalListCursor): string => Buffer.from(JSON.stringify([c.requestedAt, c.approvalId, c.shown]), 'utf8').toString('base64url');

export function decodeListCursor(raw: string): ApprovalListCursor {
  try {
    const [requestedAt, approvalId, shown] = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown[];
    if (typeof requestedAt === 'string' && Number.isFinite(Date.parse(requestedAt)) && typeof approvalId === 'string' && approvalId !== '' && Number.isSafeInteger(shown) && (shown as number) > 0) {
      return { requestedAt, approvalId, shown: shown as number };
    }
  } catch {
    // 아래에서 같은 400으로 거절한다
  }
  throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
}
