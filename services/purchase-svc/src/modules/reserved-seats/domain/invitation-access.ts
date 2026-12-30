// 파트너가 초대권 목록에서 손님 이름을 본 기록(사건 audit.data-accessed, POL-023, ADR-0712 결정 8).
// 한 번 볼 때 사건 하나다. 받는 쪽은 ops-svc admin_data_access다. 이름과 번호는 싣지 않는다.
import { isIP } from 'node:net';

export const DATA_ACCESSED_TOPIC = 'audit.data-accessed';

export interface InvitationViewer {
  readonly accountId: string;
  readonly role: string;
  readonly promoterId: string;
  readonly clientIp: string;
}

export interface InvitationListAccess {
  readonly eventKey: string;
  readonly sourceService: 'purchase-svc';
  readonly actorAccountId: string;
  readonly actorRole: string;
  readonly action: 'LIST';
  readonly targetKind: 'INVITATION_LIST';
  readonly promoterId: string;
  readonly eventId: string;
  readonly pageLimit: number;
  readonly targetCount: number;
  readonly sourceIp: string;
  readonly occurredAt: string;
}

/** @throws Error 보는 사람이나 접속지를 모른다. 그때는 이름을 주지 않는다 */
export function invitationListAccess(q: { eventKey: string; viewer: InvitationViewer; eventId: string; pageLimit: number; count: number; nowMs: number }): InvitationListAccess {
  const { viewer } = q;
  if (viewer.role === '') throw new Error('초대권 접속기록의 역할이 비었다');
  if (isIP(viewer.clientIp) === 0) throw new Error('초대권 접속기록의 접속지가 IP 모양이 아니다');
  return {
    eventKey: q.eventKey,
    sourceService: 'purchase-svc',
    actorAccountId: viewer.accountId,
    actorRole: viewer.role,
    action: 'LIST',
    targetKind: 'INVITATION_LIST',
    promoterId: viewer.promoterId,
    eventId: q.eventId,
    pageLimit: q.pageLimit,
    targetCount: q.count,
    sourceIp: viewer.clientIp,
    occurredAt: new Date(q.nowMs).toISOString(),
  };
}
