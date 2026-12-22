// 파트너 알림함에 한 줄 넣기(ADR-0509 결정 2). 일이 바뀌는 그 트랜잭션의 tx로 부른다. 넣기 하나뿐이라 부르는 쪽의 잠금 시간을 거의 늘리지 않는다.
// 부르는 역할(core_ops·core_notify)은 넣기 권한만 있다. 충돌 대상을 적으면 그 칸을 읽을 권한이 필요하므로 대상 없이 둔다(유일 제약이 거른다).
import { randomUUID } from 'node:crypto';
import type { DbTransaction } from '@peaket/platform';
import type { PartnerInboxEntry } from '../../domain/partner-inbox.js';
import { partnerInbox } from './schema.js';

/** 새로 넣었으면 true, 같은 논리 열쇠가 이미 있으면 false. 지표는 부르는 쪽이 커밋된 뒤에 센다 */
export async function insertPartnerInbox(tx: DbTransaction, entry: PartnerInboxEntry): Promise<boolean> {
  const r = await tx
    .insert(partnerInbox)
    .values({ id: randomUUID(), promoterId: entry.promoterId, logicalKey: entry.logicalKey, kind: entry.kind, vars: { ...entry.vars }, targetId: entry.targetId, createdAt: entry.createdAt })
    .onConflictDoNothing();
  return (r.rowCount ?? 0) > 0;
}
