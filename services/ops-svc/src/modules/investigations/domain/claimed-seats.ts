// 외부 게시물이 말하는 좌석 글에서 좌석 이름을 꺼낸다(forensic-replay §6.7.8, ADR-0619).
// 구역·열·번호가 모두 적힌 좌석만 꺼낸다. 'R석 2연석'처럼 어느 자리인지 모르는 글로 남의 표를 지목하지 않는다.

/** 게시물 하나에서 대조할 좌석 수 [가정]. ticket-svc ListFraudTickets가 한 번에 받는 수와 같다 */
export const MAX_CLAIMED_SEATS = 20;

const SEATS = /(?:([^\s,/()[\]]+?구역)\s*)?(\d{1,3}|[A-Z]{1,2}|[가-힣])\s*열\s*((?:\d{1,4}\s*번?\s*(?:[·,/&~-]|및|와|과)\s*)*\d{1,4})\s*번/g;

const numbersOf = (list: string): number[] => {
  const out: number[] = [];
  // '14~16'은 그 사이를 모두, 나머지는 하나씩
  for (const m of list.matchAll(/(\d+)(?:\s*번?\s*[~-]\s*(\d+))?/g)) {
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (to < from || to - from >= MAX_CLAIMED_SEATS) continue;
    for (let n = from; n <= to; n += 1) out.push(n);
  }
  return out;
};

/** 'A구역 3열 14·15번 2연석' → ['A구역 3열 14번', 'A구역 3열 15번']. 구역을 다시 적지 않으면 앞 좌석의 구역을 잇는다 */
export function claimedSeatLabels(text: string): string[] {
  const normalized = text.normalize('NFKC').toUpperCase().replace(/[∼〜–—]/g, '~').replace(/[・•ㆍ]/g, '·').replace(/\s+구역/g, '구역');
  const labels = new Set<string>();
  let section: string | undefined;
  for (const m of normalized.matchAll(SEATS)) {
    section = m[1] ?? section;
    if (section === undefined) continue;
    for (const n of numbersOf(m[3]!)) labels.add(`${section} ${m[2]}열 ${n}번`);
  }
  return [...labels].slice(0, MAX_CLAIMED_SEATS);
}
