// 제어 gRPC의 실패 답(정리 목록 lane4:41 F-02-1 RV-09, CLEANUP-ops 2026-12-24). 안쪽 오류 글을 부르는 쪽에 주지 않는다.
import { expect, test } from 'vitest';
import { controlFailure } from '../src/control/control-server.js';

test('CTLERR ② [ASVS v5.0.0-16.5.1] 우리가 정한 거절만 그 글을 주고, 저장소 오류는 INTERNAL과 일반 문구다', () => {
  expect(controlFailure(Object.assign(new Error('scope는 회차 ID여야 한다'), { code: 3 }), 'control-failed')).toEqual({ code: 3, message: 'scope는 회차 ID여야 한다' });
  // PostgreSQL·Redis 드라이버의 글자 부호는 gRPC 상태가 아니다
  for (const e of [Object.assign(new Error('relation \"sale_control\" 오류'), { code: '57P01' }), new Error('connect ECONNREFUSED 10.0.0.5'), Object.assign(new Error('안쪽'), { code: 13 }), '글자', null]) expect(controlFailure(e, 'control-failed')).toEqual({ code: 13, message: 'control-failed' });
});
