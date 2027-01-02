// F-06-5 SCR-066 배선 시험: 실제 경로는 연결 화면을 쓰고, 디자인 보드는 ?state= 미리보기에만 남긴다.
// 화면이 계약의 생성 호출을 쓰고, 원문을 브라우저 저장소에 두지 않는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 찾기·열람·승인 요청은 CS 처리함과 함께 쓰는 조각에 있다 */
const DESK = '../../../features/fan-desk/';
const screenSource = () => pageSource(new URL('../', import.meta.url));
/** 연결 화면을 이루는 원본 전부(부품과 화면 훅) */
const connectedSource = () => [screenSource(), ...['model/use-fan-reveal.ts', 'model/use-approval-request.ts', 'ui/RevealDialog.tsx', 'ui/ApprovalRequestDialog.tsx'].map((file) => read(DESK + file))].join('\n');

test('F-06-5 SCR066_ 실제 경로는 연결 화면을 쓰고 디자인 보드는 ?state= 미리보기에만 남긴다', () => {
  const page = read('./Page.tsx');
  assert.match(page, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(page, /import \{ ConnectedPage \} from '\.\/ConnectedPage'/);
  const connected = connectedSource();
  assert.doesNotMatch(connected, /board-[dmt]|MainD|MainT|MainM|valsD|PreviewSwitcher/);
  for (const call of ['searchFan(', 'useQuery(fanQuery(', 'revealFan(', 'useInfiniteQuery({ ...fanOrdersQuery(', 'useInfiniteQuery({ ...fanTicketsQuery(', 'useInfiniteQuery({ ...fanTransfersQuery(', 'useInfiniteQuery({ ...fanQueueQuery(', 'useInfiniteQuery({ ...fanCasesQuery(']) {
    assert.ok(connected.includes(call), `${call} 배선이 없다`);
  }
  assert.match(connected, /tabsFor\(/);
  assert.match(connected, /unmaskPlan\(/);
});

test('F-06-5 SCR066_ 읽기·열람 경로는 계약의 생성 호출을 모두 쓴다', () => {
  const src = read(`${DESK}model/fans-api.ts`);
  for (const name of ['createOpsFanLookup', 'createOpsFanSearch', 'getOpsFan', 'createOpsFanUnmasking', 'listOpsFanOrders', 'listOpsFanTickets', 'listOpsFanTransfers', 'listOpsFanQueueEntries', 'listOpsFanCases']) {
    assert.match(src, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(src, /ensureConsoleApi/);
  // 찾는 값은 본문으로만 보낸다(주소·로그 금지)
  assert.match(src, /createOpsFanLookup\(body\)/);
  assert.match(src, /createOpsFanSearch\(body\)/);
  assert.doesNotMatch(src, /[?&](orderNo|reservationNo|memberCode|name|phone|email)=/);
});

test('F-06-5 SCR066_ 원문은 화면 메모리에만 두고 브라우저 저장소에 쓰지 않는다', () => {
  const connected = connectedSource();
  assert.doesNotMatch(connected, /localStorage|sessionStorage|indexedDB/);
  assert.match(connected, /useState<Revealed \| null>/);
  assert.match(connected, /setDialog\(null\)/);
  // 서버 글은 글자 노드로만 그린다(dangerouslySetInnerHTML 금지)
  assert.doesNotMatch(connected, /dangerouslySetInnerHTML/);
  assert.match(connected, /열람 사유:/);
});

test('F-06-5 SCR066_ 깊은 주소(/customers/{accountId})가 라우터에 있다', () => {
  const router = read('../../../app/router.tsx');
  assert.match(router, /path: 'customers'/);
  assert.match(router, /path: 'customers\/:accountId'/);
  assert.match(router, /scr-066/);
});

// 2026-12-04 kind 확인 결함 K2(계획 F-06-5 '남은 몫 2026-12-04'): 보존 끝 계정의 [열람]이 까닭 없이 비활성이라 410 안내에 닿지 않았다.
// 정본: d5 CMP-001 disabled-with-reason, 계획 F-06-5 §1 '화면'(410 안내). 켜짐·까닭 값은 model/reveal.test.mjs(⑫ 세부 1~3·5)가,
// 단추·안내의 접근성(aria-describedby가 가리키는 까닭 요소, role="status")은 account-reveal.test.mjs(⑫ 세부 6)가 그려서 본다.
// 이 시험은 연결 화면이 그 부품과 값을 쓰는지만 본다(시험 리뷰 TR-03: 화면 안 다른 role="status"·어디든 있는 410 글자로 통과하지 않게 좁혔다).
test('F-06-5 ⑫ 세부 4 계정 요약은 AccountReveal 부품 둘(단추·보존 끝 안내)에 revealStateOf 값을 넘기고, 열람이 410이면 켠 상태를 revealStateOf 둘째 인자로 넘겨 요약 단추를 막는다', () => {
  const connected = connectedSource();
  assert.match(connected, /import \{[^}]*\brevealStateOf\b[^}]*\} from '\.\.\/model\/reveal'/);
  assert.match(connected, /import \{[^}]*\bAccountRevealButton\b[^}]*\} from '\.\/AccountReveal'/);
  assert.match(connected, /import \{[^}]*\bRetentionNotice\b[^}]*\} from '\.\/AccountReveal'/);
  const tagOf = (name) => {
    const at = connected.indexOf(`<${name}`);
    assert.ok(at >= 0, `<${name}>을 그리지 않는다`);
    return connected.slice(at, connected.indexOf('/>', at));
  };
  assert.match(tagOf('AccountRevealButton'), /\bstate=\{/);
  assert.match(tagOf('AccountRevealButton'), /\bonReveal=\{/);
  assert.match(tagOf('RetentionNotice'), /\bstate=\{/);
  // 가린 값 유무만 본 옛 조건(까닭 없는 비활성)은 남지 않는다
  assert.doesNotMatch(connected, /disabled=\{!hasMasked\}/);
  // 410: 열람 결과의 410 분기에서 켜는 상태 하나(useState)가 revealStateOf의 둘째 인자로 간다(부품 props로 넘기면 같은 이름)
  const gone = /status === 410[\s\S]{0,300}?\bset([A-Z]\w*)\(true\)/.exec(connected);
  assert.ok(gone, '열람 410 분기에서 켜는 상태가 없다');
  const flag = gone[1][0].toLowerCase() + gone[1].slice(1);
  assert.ok(connected.includes(`const [${flag}, set${gone[1]}] = useState`), `${flag} 상태(useState)가 없다`);
  assert.match(connected, new RegExp(`revealStateOf\\([^()]*,\\s*(?:p\\.)?${flag}\\b`));
  // 다른 계정을 열면 그 상태를 거둔다: 상태를 든 부품을 계정마다 새로 만든다(동작은 fan-reads.test.mjs)
  assert.match(connected, /<FanAccount key=\{accountId\} accountId=\{accountId\} \/>/);
  // 그 상태는 열람 훅에 있고, 훅은 계정 부품만 부른다(연결 화면이 부르면 계정을 바꿔도 남는다)
  assert.ok(read(`${DESK}model/use-fan-reveal.ts`).includes(`const [${flag}, set${gone[1]}] = useState(false)`), `${flag}가 열람 훅의 상태가 아니다`);
  assert.match(read('./FanAccount.tsx'), /export function FanAccount\([\s\S]*\buseFanReveal\(/);
  assert.equal(screenSource().match(/(?<!function )\buseFanReveal\(/g).length, 1, '계정 부품 말고도 열람 훅을 부른다');
  // 410 상태는 화면 메모리에만 둔다
  assert.doesNotMatch(connected, /localStorage|sessionStorage|indexedDB/);
});
