// F-06-5 ⑬ 세부 4 열람 접속기록의 손님 주소 규칙(2026-12-04 kind 확인 결함 K3, 계획 F-06-5 '남은 몫 2026-12-04').
// 정본: docs/infra.md §4.1 '클라이언트 IP'(입구가 정한 주소 하나로 x-forwarded-for를 다시 쓴다. IPv4는 점 넷 꼴, IPv6는 줄인 꼴),
// docs/features/identity.md §6 '출발지' ③(게이트웨이가 다시 쓴 값 하나만 받는다. 머리가 여럿이거나 쉼표로 이은 값은 IP가 아니므로 연결 상대 주소),
// docs/data.md admin_data_access.source_ip. 값은 core test/client-ip.test.ts의 표를 따르되, 머리가 둘 이상(배열)이면 identity 규칙대로 연결 주소다.
// 구현 전 트리에는 inbound/client-ip.ts가 없어 가져오기부터 실패한다.
import { Socket } from 'node:net';
import { describe, expect, test } from 'vitest';
import { clientIpOf } from '../src/modules/fan-lookup/inbound/client-ip.js';

type Req = Parameters<typeof clientIpOf>[0];

/** 연결되지 않은 소켓에 상대 주소만 붙인다(포트를 열지 않는다) */
function socketFrom(remoteAddress: string | undefined): Socket {
  const s = new Socket();
  Object.defineProperty(s, 'remoteAddress', { value: remoteAddress });
  return s;
}

const req = (headers: Req['headers'], remoteAddress: string | undefined): Req => ({ headers, socket: socketFrom(remoteAddress) });
const xff = (value: string | string[] | undefined, remoteAddress: string | undefined): Req => req(value === undefined ? {} : { 'x-forwarded-for': value }, remoteAddress);

const CONN = '10.244.0.181';

describe('F-06-5 ⑬ 세부 4 손님 주소 규칙 [ASVS v5.0.0-16.3.2]', () => {
  test('F-06-5 ⑬ 세부 4 입구가 다시 쓴 머리 하나가 IP 모양이면 그 값이고, 머리 둘·쉼표 목록·포트·괄호·IP 아님·빈 값·공백뿐·IPv6 영역 표시·다른 앞단 머리는 연결 상대 주소, 둘 다 없으면 빈 문자열이다 [ASVS v5.0.0-16.3.2]', () => {
    // 믿는 쪽: 머리 하나, IP 모양
    expect(clientIpOf(xff('203.0.113.7', CONN))).toBe('203.0.113.7');
    expect(clientIpOf(xff(' 203.0.113.7 ', CONN))).toBe('203.0.113.7');
    expect(clientIpOf(xff('2001:db8::7', CONN))).toBe('2001:db8::7');
    expect(clientIpOf(xff(['203.0.113.7'], CONN))).toBe('203.0.113.7');
    // IPv4 대응 IPv6도 IP 모양 한 값이라 그대로 둔다(접속기록 점검은 대역을 셀 때 정규화한다, OPS-275 ⑬)
    expect(clientIpOf(xff('::ffff:203.0.113.7', CONN))).toBe('::ffff:203.0.113.7');

    // 믿지 않는 쪽: 입구가 다시 쓰지 않은 모양
    // 배열은 주입·가짜 요청 전용 모양이다. 실제 Node HTTP는 같은 머리 둘을 쉼표 목록 하나로 합친다(다음 줄)
    expect(clientIpOf(xff(['198.51.100.9', '203.0.113.7'], CONN))).toBe(CONN);
    expect(clientIpOf(xff('198.51.100.9, 203.0.113.7', CONN))).toBe(CONN);
    expect(clientIpOf(xff('203.0.113.7:443', CONN))).toBe(CONN);
    expect(clientIpOf(xff('[2001:db8::7]', CONN))).toBe(CONN);
    expect(clientIpOf(xff('203.0.113.256', CONN))).toBe(CONN);
    expect(clientIpOf(xff('not-an-ip', CONN))).toBe(CONN);
    expect(clientIpOf(xff('', CONN))).toBe(CONN);
    expect(clientIpOf(xff('   ', CONN))).toBe(CONN);
    // 입구는 영역 표시 없는 줄인 꼴만 쓴다(infra §4.1). node:net isIP는 영역 표시를 IP로 받지만 admin_data_access.source_ip(inet)는 받지 않는다
    expect(clientIpOf(xff('fe80::1%eth0', CONN))).toBe(CONN);
    expect(clientIpOf(xff(undefined, CONN))).toBe(CONN);
    // x-forwarded-for 밖의 앞단 머리는 읽지 않는다(입구가 들어올 때 지우는 머리, infra §4.1 입구 규칙 2)
    expect(clientIpOf(req({ 'x-real-ip': '203.0.113.7', forwarded: 'for=203.0.113.7' }, CONN))).toBe(CONN);

    // 둘 다 없으면 빈 문자열(부르는 쪽이 접속지 없음으로 503을 낸다, ⑬ 세부 3)
    expect(clientIpOf(xff(undefined, undefined))).toBe('');
    expect(clientIpOf(xff('not-an-ip', undefined))).toBe('');
    expect(clientIpOf(xff(['198.51.100.9', '203.0.113.7'], undefined))).toBe('');
  });
});
