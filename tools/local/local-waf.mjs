// 로컬 WAF의 차단 목록 대역(local·ci 전용, ADR-0728). 관제의 '대역 차단'이 읽고 바꾸는 IP 집합 둘이다.
// 로컬에는 요청을 거르는 WAF가 없어 목록만 메모리에 둔다. 엣지 대역(local-edge.mjs)이 같은 주소에서 함께 낸다.
import { randomUUID } from 'node:crypto';

/** ops-svc가 읽는 차단 목록 둘의 이름과 ID(PEAKET_WAF_IPSET_V4·V6) */
export const LOCAL_WAF_IP_SETS = Object.freeze({ IPV4: 'local-blocked-v4', IPV6: 'local-blocked-v6' });

/** WAF의 IP 집합 대역. 바꿀 때마다 잠금 토큰이 바뀌고, 낡은 토큰으로는 바꾸지 못한다 */
function memoryIpSets() {
  const sets = new Map(Object.entries(LOCAL_WAF_IP_SETS).map(([version, id]) => [id, { version, addresses: [], lockToken: randomUUID() }]));
  const fail = (type) => ({ status: 400, body: { __type: type, message: type } });
  return {
    GetIPSet({ Id }) {
      const set = sets.get(Id);
      if (!set) return fail('WAFNonexistentItemException');
      return { status: 200, body: { LockToken: set.lockToken, IPSet: { Name: Id, Id, ARN: `arn:aws:wafv2:local:000000000000:regional/ipset/${Id}/${Id}`, IPAddressVersion: set.version, Addresses: set.addresses } } };
    },
    UpdateIPSet({ Id, Addresses, LockToken }) {
      const set = sets.get(Id);
      if (!set) return fail('WAFNonexistentItemException');
      if (LockToken !== set.lockToken) return fail('WAFOptimisticLockException');
      sets.set(Id, { ...set, addresses: Addresses, lockToken: randomUUID() });
      return { status: 200, body: { NextLockToken: sets.get(Id).lockToken } };
    },
  };
}

/** AWS SDK가 부르는 요청(X-Amz-Target)에 맞는 처리 함수를 고른다. 다른 요청이면 undefined */
export function wafRoutes() {
  const ipSets = memoryIpSets();
  return (req) => {
    const action = /^AWSWAF_\d+\.(\w+)$/.exec(req.headers['x-amz-target'] ?? '')?.[1];
    return action && Object.hasOwn(ipSets, action) ? ipSets[action] : undefined;
  };
}
