// 남이 준 주소(웹 푸시 구독·파트너 웹훅)로 요청을 보내기 전에 보는 IP 대역 검사. 정본: docs/api/guidelines.md §8 'SSRF 방지'.
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // 링크 로컬, 클라우드 메타데이터
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24], // 문서용
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // 성능 시험용
  ['198.51.100.0', 24], // 문서용
  ['203.0.113.0', 24], // 문서용
  ['224.0.0.0', 4], // 멀티캐스트
  ['240.0.0.0', 4], // 예약
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 127], // 미지정·루프백
  ['fc00::', 7], // ULA
  ['fe80::', 10], // 링크 로컬
  ['ff00::', 8], // 멀티캐스트
  // IPv4를 싣는 전환 대역. 사설 IPv4를 이 꼴로 감싸면 위 규칙을 비켜 간다
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // 지역 NAT64
  ['2001::', 32], // Teredo
  ['2002::', 16], // 6to4
  ['2001:db8::', 32], // 문서용
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** 이름을 해석한 IP가 공인 주소인가. IP가 아닌 글은 거짓이다. IPv4 사상 주소(::ffff:a.b.c.d)는 IPv4 규칙을 받는다 */
export function isPublicAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 0) return false;
  return !blocked.check(ip, version === 4 ? 'ipv4' : 'ipv6');
}
