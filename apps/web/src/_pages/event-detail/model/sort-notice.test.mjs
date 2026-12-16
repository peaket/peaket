// 공연 상세 '정렬 방식 · 하이브리드' 안내 문구(소유자 요청 2026-12-14 원문, ADR-0461 관련 요청 8, 리뷰 RV-06).
// 기대 문구는 소유자가 적어 준 글이다. 띄어쓰기('입장 하실'→'입장하실' 등)와 서비스 이름(PEAKET)만 맞췄다.
// '오픈 전' 끝 문장은 소유자 결정 2026-12-16(계획 OWNER-sort-notice-2026-12-16 '글(정본)')으로 더했다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SORT_NOTICE, sortNoticeText } from './content.ts';

test('FR-003 SORT-HYBRID ① 하이브리드 안내는 소유자 문구대로 소개 한 줄과 오픈 전·오픈 후 두 걸음이다', () => {
  const n = SORT_NOTICE.HYBRID;
  assert.equal(n.title, '정렬 방식 · 하이브리드');
  assert.equal(n.body, 'PEAKET은 하이브리드 대기 방식을 운영합니다. 오픈 전 대기열과 오픈 후 대기열 방식 두 가지를 사용합니다.');
  assert.deepEqual(n.steps, [
    { when: '오픈 전', text: '대기실에 입장하실 수 있습니다. 대기실에 입장한 인원은 예매 오픈 시 우선적으로 대기열에 입장할 수 있는 순번이 부여됩니다. 대기실 안에서는 순번이 랜덤으로 부여됩니다. 일찍 들어와도 유리하지 않습니다.' },
    { when: '오픈 후', text: '대기실 인원이 대기열에 먼저 입장한 후 선착순으로 대기열에 입장하실 수 있습니다.' },
  ]);
});

test('FR-003 SORT-HYBRID ② 낭독·요약용 한 줄 글에도 두 걸음이 차례대로 들고, 옛 문구는 남지 않는다', () => {
  const line = sortNoticeText(SORT_NOTICE.HYBRID);
  assert.ok(line.indexOf('오픈 전: 대기실에 입장하실 수 있습니다.') > 0, line);
  assert.ok(line.indexOf('오픈 후: 대기실 인원이') > line.indexOf('오픈 전:'), line);
  assert.equal(line.includes('오픈 시각에 무작위로 순번을 받습니다'), false);
});
