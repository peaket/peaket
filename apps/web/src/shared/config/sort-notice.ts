// 정렬 방식 안내 글(POL-004)의 한 원천. 공연 상세(SCR-002 ②)와 결제 화면(SCR-011 ④)이 함께 읽는다.
// shared는 entities를 가져올 수 없어 방식 이름을 글자로 적는다.

export interface SortNotice {
  title: string;
  body: string;
  /** 오픈 전·후처럼 때마다 다른 설명 */
  steps?: readonly { when: string; text: string }[];
}

/** 정렬 방식 고지(POL-004). 하이브리드 문구는 소유자가 정했다(2026-12-14, '일찍 들어와도 유리하지 않습니다'는 2026-12-16에 더함).
 * 대기실·고객센터·판매 조건·공연 등록 위저드는 같은 글을 따로 적고 tools/ci/sort-notice-shared.test.mjs가 묶는다 */
export const SORT_NOTICE: Record<'HYBRID' | 'PREQUEUE_SHUFFLE' | 'FIFO', SortNotice> = {
  HYBRID: {
    title: '정렬 방식 · 하이브리드',
    body: 'PEAKET은 하이브리드 대기 방식을 운영합니다. 오픈 전 대기열과 오픈 후 대기열 방식 두 가지를 사용합니다.',
    steps: [
      { when: '오픈 전', text: '대기실에 입장하실 수 있습니다. 대기실에 입장한 인원은 예매 오픈 시 우선적으로 대기열에 입장할 수 있는 순번이 부여됩니다. 대기실 안에서는 순번이 랜덤으로 부여됩니다. 일찍 들어와도 유리하지 않습니다.' },
      { when: '오픈 후', text: '대기실 인원이 대기열에 먼저 입장한 후 선착순으로 대기열에 입장하실 수 있습니다.' },
    ],
  },
  PREQUEUE_SHUFFLE: {
    title: '정렬 방식 · 사전 셔플',
    body: '오픈 전에 들어온 분은 오픈 시각에 무작위로 순번을 받습니다. 일찍 들어와도 유리하지 않습니다. 오픈 후에 오신 분은 대기실 참가자 모두의 뒤에 도착 순으로 섭니다.',
  },
  FIFO: {
    title: '정렬 방식 · 선착순',
    body: '오픈 직후 2초 안에 도착한 분들은 같은 시각에 온 것으로 보고 무작위로 순서를 정합니다. 그 뒤에 오신 분은 도착 순으로 섭니다. 순서를 정하는 동안에는 순번이 보이지 않습니다. 오픈 직후 약 20초 안에 순번이 정해지고, 그 뒤 차례대로 입장합니다.',
  },
};

/** 고지를 한 문단으로(예매 안내사항 모달) */
export const sortNoticeText = (n: SortNotice): string => [n.body, ...(n.steps ?? []).map((x) => `${x.when}: ${x.text}`)].join(' ');
