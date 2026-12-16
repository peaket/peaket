// 정렬 방식 안내 글의 한 원천(POL-004, 소유자 결정 2026-12-14·2026-12-16, 계획 OWNER-decisions-2026-12-16 설계 2,
// 계획 OWNER-sort-notice-2026-12-16 '글(정본)').
// 공연 상세와 결제 화면이 저마다 글을 갖고 있다가 하이브리드 글이 갈라졌다. 기대 글은 정본의 글을 옮겨 적었고 구현에서 가져오지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('FR-003 SORT-HYBRID ③ 공연 상세와 결제 화면은 같은 안내 파일을 읽는다', async () => {
  const shared = await import('./sort-notice.ts');
  const detail = await import('../../_pages/event-detail/model/content.ts');
  // 글만 같은 사본이 아니라 같은 객체다
  assert.equal(detail.SORT_NOTICE, shared.SORT_NOTICE);
  assert.equal(detail.sortNoticeText, shared.sortNoticeText);

  assert.deepEqual(shared.SORT_NOTICE, {
    HYBRID: {
      title: '정렬 방식 · 하이브리드',
      body: 'PEAKET은 하이브리드 대기 방식을 운영합니다. 오픈 전 대기열과 오픈 후 대기열 방식 두 가지를 사용합니다.',
      steps: [
        { when: '오픈 전', text: '대기실에 입장하실 수 있습니다. 대기실에 입장한 인원은 예매 오픈 시 우선적으로 대기열에 입장할 수 있는 순번이 부여됩니다. 대기실 안에서는 순번이 랜덤으로 부여됩니다. 일찍 들어와도 유리하지 않습니다.' },
        { when: '오픈 후', text: '대기실 인원이 대기열에 먼저 입장한 후 선착순으로 대기열에 입장하실 수 있습니다.' },
      ],
    },
    // 나머지 두 방식은 걸음(steps)이 없고 글이 그대로다
    PREQUEUE_SHUFFLE: {
      title: '정렬 방식 · 사전 셔플',
      body: '오픈 전에 들어온 분은 오픈 시각에 무작위로 순번을 받습니다. 일찍 들어와도 유리하지 않습니다. 오픈 후에 오신 분은 대기실 참가자 모두의 뒤에 도착 순으로 섭니다.',
    },
    FIFO: {
      title: '정렬 방식 · 선착순',
      body: '오픈 직후 2초 안에 도착한 분들은 같은 시각에 온 것으로 보고 무작위로 순서를 정합니다. 그 뒤에 오신 분은 도착 순으로 섭니다. 순서를 정하는 동안에는 순번이 보이지 않습니다. 오픈 직후 약 20초 안에 순번이 정해지고, 그 뒤 차례대로 입장합니다.',
    },
  });
});
