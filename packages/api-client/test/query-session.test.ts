// 로그인한 사람이 바뀐 것을 이 탭과 다른 탭이 아는지(docs/frontend.md §3.1.1 '캐시 비우기'). 다른 탭은 진짜 BroadcastChannel로 말한다.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

type Session = typeof import('../src/query/session');
let session: Session;
let otherTab: BroadcastChannel;
let changes: number;
let onPageShow: (e: PageTransitionEvent) => void;
let stopListening: () => void;
const heard: unknown[] = [];

beforeEach(async () => {
  // 창이 있는 곳(브라우저)에서만 채널을 연다
  vi.stubGlobal('window', { addEventListener: (_: 'pageshow', fn: typeof onPageShow) => (onPageShow = fn) });
  vi.resetModules();
  session = await import('../src/query/session');
  otherTab = new BroadcastChannel('peaket.session');
  heard.length = 0;
  otherTab.onmessage = (e) => heard.push((e as MessageEvent<unknown>).data);
  changes = 0;
  stopListening = session.onIdentityChange(() => (changes += 1));
});
afterEach(() => {
  // 앞 시험이 읽은 모듈도 살아서 같은 채널을 듣는다
  stopListening();
  otherTab.close();
  vi.unstubAllGlobals();
});

test('FE-T50 ⑯ 처음 확인한 사람은 바뀐 것이 아니고, 계정이나 역할이 달라지면 바뀐 것이다', () => {
  session.confirmIdentity('a:viewer');
  session.confirmIdentity('a:viewer');
  expect(changes).toBe(0);
  session.confirmIdentity('a:commander');
  expect(changes).toBe(1);
});

test('FE-T50 ⑰ 다른 탭이 로그아웃하거나 다른 계정으로 로그인하면 이 탭도 안다', async () => {
  session.confirmIdentity('a');
  otherTab.postMessage({ identity: 'a' });
  otherTab.postMessage({ identity: 'b' });
  await vi.waitFor(() => expect(changes).toBe(1));
  otherTab.postMessage('logout');
  await vi.waitFor(() => expect(changes).toBe(2));
});

test('FE-T50 ⑰-2 누구의 값을 들고 있는지 모르는 탭은 다른 탭이 누구라고 알리면 받아 둔 것을 버린다', async () => {
  otherTab.postMessage({ identity: 'b' });
  await vi.waitFor(() => expect(changes).toBe(1));
  session.confirmIdentity('b');
  expect(changes).toBe(1);
});

test('FE-T50 ⑰-3 다시 로그인한 것은 이 탭만 비우고, 같은 사람이면 다른 탭은 그대로다', async () => {
  session.confirmIdentity('a');
  session.forgetSession();
  expect(changes).toBe(1);
  session.confirmIdentity('a');
  await vi.waitFor(() => expect(heard).toEqual([{ identity: 'a' }, { identity: 'a' }]));
  expect(changes).toBe(1);
});

test('FE-T50 ⑰-4 뒤로 가기로 되살아난 문서는 받아 둔 것을 버린다. 처음 연 문서는 아니다', () => {
  const show = (persisted: boolean) => onPageShow({ persisted } as PageTransitionEvent);
  show(false);
  expect(changes).toBe(0);
  show(true);
  expect(changes).toBe(1);
});

test('FE-T50 ⑱ 이 탭의 일을 다른 탭에 알린다. 떠나는 로그아웃은 다른 탭에만 알린다', async () => {
  session.confirmIdentity('a');
  session.endSessionInOtherTabs();
  expect(changes).toBe(0);
  session.endSessionInEveryTab();
  expect(changes).toBe(1);
  await vi.waitFor(() => expect(heard).toEqual([{ identity: 'a' }, 'logout', 'logout']));
});
