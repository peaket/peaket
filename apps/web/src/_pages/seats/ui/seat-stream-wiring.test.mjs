// 좌석 화면이 실시간 연결 부품을 직접 만들지 않고 Worker에 맡기는지 소스를 읽어 본다(FE-T11, docs/frontend.md §5.2, ADR-0240, BAT-182).
// 화면 시험은 브라우저에서 돌지 않으므로(단위 시험) 배선의 모양만 고정한다. 실제 구독·델타는 Worker 단위 시험(T1~T6)과 5만 석 화면 시험이 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = new URL('./SeatsLive.tsx', import.meta.url);
const source = readFileSync(SRC, 'utf8');
const summarySource = readFileSync(new URL('./LiveSummary.tsx', import.meta.url), 'utf8');
const code = source
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');

test('FE-T11 화면은 첫 그림(ready)에서 stream을 한 번만 보내고 탭 보임도 알린다', () => {
  assert.match(code, /m\.type === 'ready'/);
  assert.match(code, /type: 'stream'/);
  assert.match(code, /streamUrl\(ORIGINS\.api!, eventId\)/);
  assert.match(code, /expiresAtMs: admissionExpiryMs\(adm\.admissionToken\)/);
  // 다시 그릴 때(ready가 또 와도) 두 번째 stream을 보내지 않는다
  assert.match(code, /let streamSent = false/);
  assert.match(code, /if \(!streamSent\)/);
  assert.match(code, /streamSent = true/);
  // 숨긴 탭 규칙: 첫 stream 전에 지금 보임을 알리고, visibilitychange마다 알린다
  assert.match(code, /type: 'visibility', visible: document\.visibilityState !== 'hidden'/);
  assert.match(code, /addEventListener\('visibilitychange', onVisibility\)/);
  assert.match(code, /removeEventListener\('visibilitychange', onVisibility\)/);
});

test('FE-T11 화면은 Worker의 connection을 XState 기계에 넣고 배너를 그린다', () => {
  assert.match(code, /import \{ connectionEvent, connectionMachine \} from '\.\.\/model\/connection-machine'/);
  assert.match(code, /const connActor = createActor\(connectionMachine\)/);
  assert.match(code, /m\.type === 'connection'/);
  assert.match(code, /const ev = connectionEvent\(m\.state, m\)/);
  assert.match(code, /connActor\.send\(ev\)/);
  // 4401 만료는 ended('예매 시간이 끝났습니다'), 무효·권한 없음은 invalid('세션 무효')다(감독 결정 2026-11-20)
  assert.match(code, /snap\.context\.endReason === 'token-expired' \? 'ended' : 'invalid'/);
  assert.match(code, /connectionBanner\(connection\.state, connection\.degraded\)/);
  assert.match(code, /\{liveBanner \? \(/);
  assert.match(code, /<NoticeBanner/);
  // sections·metrics도 받는다(구독 요약·종단 지연)
  assert.match(code, /m\.type === 'sections'/);
  assert.match(code, /m\.type === 'metrics'/);
  assert.match(code, /data-delta-e2e-ms/);
});

test('SCR-010 프레즌스는 구매 세션을 연 첫 그림 뒤에 시작하고, 종료된 화면에 늦은 Worker 메시지가 와도 되살리지 않는다', () => {
  // 안내 띠가 끼고 빠져도 좌석맵 호스트(캔버스)가 remount되지 않게 한 컴포넌트로 묶는다
  assert.match(code, /function SeatNotices/);
  assert.match(code, /<SeatNotices\s+liveBanner=\{liveBanner\}/);
  assert.match(code, /const startPresenceNow = \(\) => \{/);
  // ready(스냅샷 첫 사용으로 서버 세션이 열린 뒤)에서만 시작한다
  assert.match(code, /m\.type === 'ready'\) \{\s*if \(!drawn\) void b\.restore\(\);\s*drawn = true;\s*startPresenceNow\(\);/);
  assert.match(code, /if \(!live \|\| endedRef\.current\) return;/);
});

test('FE-T11 화면은 연결 부품(createSeatConnection·WebSocket)을 직접 부르지 않는다', () => {
  assert.doesNotMatch(code, /createSeatConnection/);
  assert.doesNotMatch(code, /new WebSocket/);
  assert.doesNotMatch(code, /peaket\.seats\.v1/);
  // 소켓은 Worker 안에서만 연다. 화면은 @peaket/seatmap의 createSeatMap과 메시지로만 말한다
  assert.match(code, /createSeatMap\(\{/);
  assert.match(code, /mapRef\.current\?\.send\(\{ type: 'stream'/);
});

test('SCR-010 좌석 클릭이 곧바로 홀드·해제이고 요약은 확정된 held에서만 결제하기로 이동한다', () => {
  assert.match(code, /if \(m\.selectable\) void b\.pick\(\{ seatId: m\.seatId, label: m\.label, tier: m\.tier, \.\.\.\(m\.restrictedView \? \{ restrictedView: true \} : \{\}\) \}, m\.seatIndex\)/);
  assert.match(code, /onSeat=\{\(seat, seatIndex\) => void bookingRef\.current\?\.pick\(seat, seatIndex\)\}/);
  assert.doesNotMatch(code, /onHold=/);
  assert.doesNotMatch(summarySource, /좌석 홀드하기/);
  assert.doesNotMatch(code, /pickAndHold/);
  assert.match(summarySource, /onReleaseSeat \? onReleaseSeat\(seat\.seatId\) : onRelease\(\)/);
  assert.match(summarySource, /phase === 'held' \? \(/);
  assert.match(summarySource, /결제하기/);
  assert.match(summarySource, /좌석을 골라 주세요/);
});

test('SCR-010 좌석맵 빈 곳은 끌기(grab·끄는 동안 grabbing) 커서이고 고를 수 있는 좌석 위는 손 모양이다', () => {
  assert.match(code, /let baseCursor = 'grab'/);
  assert.match(code, /canvas\.style\.cursor = baseCursor/);
  assert.match(code, /baseCursor = m\.selectable \? 'pointer' : m\.overSeat \? '' : 'grab'/);
  assert.match(code, /dragging \? 'grabbing' : baseCursor/);
  assert.match(code, /commands\.some\(\(c\) => c\.type === 'pan'\)/);
  assert.match(code, /canvas\.addEventListener\('pointerleave', onLeave\)/);
});

test('FIX-seat-mine 저장한 홀드 좌석은 첫 그림 전에 mineSeatIds로 넘기고, 복원 실패 때 표시를 되돌린다', () => {
  assert.match(code, /function savedHoldSeatIds\(eventId: string\): string\[\]/);
  assert.match(code, /mineSeatIds: savedHoldSeatIds\(eventId\)/);
  assert.match(code, /savedHoldSeatIds: \(\) => savedHoldSeatIds\(eventId\)/);
  const runtime = readFileSync(new URL('../model/booking-runtime.ts', import.meta.url), 'utf8');
  assert.match(runtime, /const initialIds = d\.savedHoldSeatIds\?\.\(\) \?\? \[\]/);
  assert.match(runtime, /if \(r === 'gone'\) \{\s*clearInitialMine\(\);/);
  assert.match(runtime, /const stale = initialIds\.filter\(\(id\) => !restored\.has\(id\)\)/);
});

test('FIX-auto 자동 배정 결과 카드는 좌석·금액·결과 유형과 결제하기·반납을 제공한다', () => {
  assert.match(code, /function AutoResult\(/);
  assert.match(code, /AUTO_RESULT_LABEL/);
  assert.match(code, /결제 금액/);
  assert.match(code, /href=\{checkoutHref\}/);
  assert.match(code, /반납하고 직접 고르기/);
  assert.match(code, /\.release\(\)/);
  assert.match(code, /setAuto\('choose'\)/);
  assert.doesNotMatch(code, /const showSummary = phase === 'ready' && booking && \(auto === null \|\| autoView === 'done'\)/);
});

test('ADR-0491 세션 시계는 홀드 뒤에도 보이고, 세션 또는 홀드 2분 이하에서 연장 안내, 3분 안쪽 좌석 복귀는 세션을 끝낸다', () => {
  assert.match(code, /const sessionTimer = sessionLeft === null \? null : purchaseClock\(sessionLeft\)/);
  assert.match(code, /const nearHold = heldLeft !== null && heldLeft > 0 && heldLeft <= EXTEND_PROMPT_MS/);
  assert.match(code, /const nearSession = sessionLeft !== null && sessionLeft > 0 && sessionLeft <= EXTEND_PROMPT_MS/);
  assert.match(code, /writeSelectionDeadline\(eventId, adm\.admissionToken, ms, sessionStorage\)/);
  assert.match(code, /if \(initialDeadline - browserClock\(\)\.now\(\) <= CHECKOUT_GRACE_MS\)/);
  assert.match(code, /addEventListener\('pageshow', check\)/);
  assert.match(code, /addEventListener\('popstate', check\)/);
});

test('FE-T11 SR-09 ① 좌석 화면은 경합에서 진 좌석들을 지도 메시지 resyncSeats로 넘긴다', () => {
  // 실행부에 넘기는 부품 안에서, 받은 좌석 ID를 모두 지금 지도에 보낸다
  const deps = /createBooking\(\{([\s\S]*?)\n\s*\}\);/.exec(code)?.[1] ?? '';
  assert.match(deps, /markReleasedOnMap:/);
  const line = /refreshSeatsOnMap: \((\w+)\) => (.*)/.exec(deps);
  assert.ok(line, 'createBooking에 refreshSeatsOnMap을 준다');
  const [, ids, body] = line;
  assert.match(body, /^mapRef\.current\?\.send\(\{/);
  assert.match(body, /type: 'resyncSeats'/);
  assert.ok(body.includes(`seatIds: [...${ids}]`), body);
});
