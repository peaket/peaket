// 가림 열람 접속기록의 손님 주소(F-06-5 K3, admin_data_access.source_ip, docs/data.md).
// 규칙은 identity-svc admin-login.controller의 clientIpOf와 같다(docs/features/identity.md §6 '출발지' ③):
// 입구가 하나로 다시 쓴 x-forwarded-for 한 값이 IP 모양이면 그 값, 머리가 여럿이거나 쉼표로 이은 값·IP가 아닌 값은
// 연결 상대 주소(socket.remoteAddress), 둘 다 없으면 ''(부르는 쪽이 접속지 없음으로 503을 낸다).
// identity와 다른 점 하나: IPv6 영역 표시(`fe80::1%eth0`)는 믿지 않는다. 입구는 영역 표시 없는 줄인 꼴만 쓰고(docs/infra.md §4.1 '클라이언트 IP'),
// node:net isIP는 영역 표시를 IP로 받지만 source_ip(inet) 칸은 받지 않아 접속기록 쓰기가 실패한다.
// 값은 접속기록에만 쓰고 응답·로그에는 싣지 않는다.
import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

export function clientIpOf(req: Pick<FastifyRequest, 'headers' | 'socket'>): string {
  const h = req.headers['x-forwarded-for'];
  const v = (Array.isArray(h) ? (h.length === 1 ? h[0] : undefined) : h)?.trim();
  if (v && !v.includes('%') && isIP(v)) return v;
  return req.socket?.remoteAddress ?? '';
}
