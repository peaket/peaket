// R-T5 양도 경합의 갈래와 응답 가르기(docs/features/transfer-refund.md §4·§5·§9·§11). k6 시나리오·판정 도구·Node 시험이 같은 파일을 읽는다(node: 모듈을 쓰지 않는다).
// 반복 하나가 표 한 장을 쓰고, 그 표를 노리는 두 동작을 한꺼번에 보낸다. 표를 다시 쓰지 않으므로 '진행 중 요청이 있다' 같은 409는 경합이 아니라 준비 잘못이다.

/** 갈래마다 함께 보내는 두 동작. offer는 먼저 양도 요청을 만든다는 뜻, accept는 먼저 수락까지 끝낸다는 뜻이다 */
export const RACE_BRANCHES = Object.freeze({
  'accept-withdraw': Object.freeze({ before: ['offer'], race: ['accept', 'withdraw'] }),
  'reject-withdraw': Object.freeze({ before: ['offer'], race: ['reject', 'withdraw'] }),
  'return-return': Object.freeze({ before: ['offer', 'accept'], race: ['return1', 'return2'] }),
  'accept-cancel': Object.freeze({ before: ['offer'], race: ['accept', 'cancel'] }),
  'scan-cancel': Object.freeze({ before: [], race: ['scan', 'cancel'] }),
  'accept-scan': Object.freeze({ before: ['offer'], race: ['accept', 'scan'] }),
});
export const BRANCH_NAMES = Object.freeze(Object.keys(RACE_BRANCHES));
/** 반복 i의 갈래. 여섯을 고르게 돌린다 */
export const branchOf = (i) => BRANCH_NAMES[i % BRANCH_NAMES.length];
/** 두 요청을 싣는 차례를 한 바퀴마다 뒤집는다. 한쪽이 늘 먼저 나가지 않게 한다 */
export const flipped = (i) => Math.floor(i / BRANCH_NAMES.length) % 2 === 1;

const OK = Object.freeze({ offer: 201 });
/** 졌을 때 받아야 할 답. 여기 없는 4xx·5xx는 진짜 오류다 */
const LOST = Object.freeze({
  'accept-withdraw': { accept: ['409 transfer-not-offered'], withdraw: ['409 transfer-not-offered'] },
  'reject-withdraw': { reject: ['409 transfer-not-offered'], withdraw: ['409 transfer-not-offered'] },
  // 먼저 돌려준 뒤에는 보유자가 아니라 404다(남의 표가 있는지 알리지 않는다)
  'return-return': { return1: ['404 not-found'], return2: ['404 not-found'] },
  'accept-cancel': { accept: ['409 transfer-not-offered', '409 ticket-ended'] },
  // 회차 취소는 갈래마다 회차를 따로 써서 409가 나올 까닭이 없고, 스캔 수신은 거절도 200으로 답한다
  'scan-cancel': {},
  // 스캔이 먼저면 수락은 409다(§9 4번)
  'accept-scan': { accept: ['409 entry-started', '409 entry-recorded'] },
});

/** 문제 응답의 type은 짧은 이름이거나 그 이름으로 끝나는 주소다 */
const slugOf = (type) => (typeof type === 'string' ? type.split('/').pop() : '');

/**
 * 응답 하나: 'ok'(그 동작이 됐다) · 'lost'(경합에서 졌을 때의 정상 거절) · 'error'(그 밖 전부).
 * 앞 준비 단계(offer, return-return의 accept)는 질 상대가 없어 'lost'가 없다.
 */
export function classify(branch, action, status, type) {
  if (status === (OK[action] ?? 200)) return 'ok';
  const b = RACE_BRANCHES[branch];
  if (!b) throw new Error(`모르는 갈래다: ${branch}`);
  return b.race.includes(action) && (LOST[branch][action] ?? []).includes(`${status} ${slugOf(type)}`) ? 'lost' : 'error';
}

/** k6에 알릴 예상 상태(http_req_failed가 정상 거절을 세지 않게 한다). 종류까지 가르는 것은 classify다 */
export function expectedStatusesOf(branch, action) {
  const lost = RACE_BRANCHES[branch].race.includes(action) ? (LOST[branch][action] ?? []) : [];
  return [...new Set([OK[action] ?? 200, ...lost.map((s) => Number(s.split(' ')[0]))])];
}

/** 응답만으로 승자를 가릴 수 있는 갈래에서 이긴 수가 하나가 아니면 참. 스캔·회차 취소 갈래는 200이 승리를 뜻하지 않아 DB로 가린다 */
export function httpWinnerProblem(branch, results) {
  const { race } = RACE_BRANCHES[branch];
  if (race.includes('scan') || race.includes('cancel')) return false;
  return race.filter((a) => results[a] === 'ok').length !== 1;
}
