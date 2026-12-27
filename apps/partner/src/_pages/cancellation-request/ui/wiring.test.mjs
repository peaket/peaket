// SCR-044 회차 취소·연기 실제 화면의 배선 시험(BAT-421, docs/review/plans/BAT-421.md §4·§6).
// 정본: docs/design/d5-screen-blueprint.md §6.12, docs/frontend.md §4.1,
// docs/security/asvs/transfer-refund.md v5.0.0-3.2.2·v5.0.0-3.5.3.
// POST/GET 구분·멱등 키·확인 대화상자 뒤 전송·실무자 403 뒤 버튼 끔·내부 값 미표시를 소스로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PARTNER_API_SOURCE } from '../../../shared/lib/test-partner-api-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
// 실제 화면을 이루는 파일 모두. 미리보기만 쓰는 둘과, 그리지 않는 값을 주석으로 적은 값 해석(model/live.ts, live.test.mjs가 본다)은 뺀다
const NOT_LIVE_SCREEN = ['CancellationRequestPage.tsx', 'request.ts', 'live.ts'];
const live = ['./', '../model/']
  .flatMap((dir) => readdirSync(new URL(dir, import.meta.url)).filter((f) => /\.tsx?$/.test(f) && !NOT_LIVE_SCREEN.includes(f)).map((f) => read(dir + f)))
  .join('\n');
const page = read('./CancellationRequestPage.tsx');
const api = PARTNER_API_SOURCE;
const partner = read('../../../../../../packages/api-client/src/gen/endpoints/partner/partner.ts');

const count = (src, re) => (src.match(re) ?? []).length;
const methodOf = (src, name) => {
  const at = src.indexOf(`export const ${name} = async`);
  assert.ok(at >= 0, `${name} 생성 함수가 없다`);
  return /\bmethod: '([A-Z]+)'/.exec(src.slice(at, at + 2_000))?.[1];
};

test('[ASVS v5.0.0-3.5.3] transfer-refund:v5.0.0-3.5.3 SCR044_요청은_POST·상태는_GET이다', () => {
  assert.equal(methodOf(partner, 'createPartnerEventCancellation'), 'POST');
  assert.equal(methodOf(partner, 'getPartnerEventCancellation'), 'GET');
  assert.equal(methodOf(partner, 'getPartnerProduction'), 'GET');
  // 실제 호출은 공용 partner-live만 지난다
  // 공연은 공용 머리가 함께 읽을 수 있어 부르는 이름을 보지 않는다(한 번만 읽는지는 ET-11 ④가 화면으로 본다)
  for (const name of ['requestEventCancellation', 'cancellationQuery', 'useAttemptKeys']) {
    assert.match(live, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(api, /OPERATIONS\.createPartnerEventCancellation/);
  assert.match(api, /idempotencyKey,/);
  assert.match(api, /OPERATIONS\.getPartnerEventCancellation/);
  // 화면이 직접 fetch를 만들지 않는다
  assert.doesNotMatch(live, /\bfetch\s*\(/);
  assert.match(api, /import\('@\/shared\/api'\)/);
});

test('SCR044_요청은_확인_대화상자_뒤에만_POST하고_같은_본문은_같은_키다', () => {
  const open = live.slice(live.indexOf('const openConfirm'), live.indexOf('const request = async'));
  assert.match(open, /validateRequest\(/);
  assert.match(open, /setConfirmOpen\(true\)/);
  assert.doesNotMatch(open, /requestEventCancellation/, '확인 대화상자 전에는 보내지 않는다');

  assert.match(live, /confirmOpen && current \?/);
  assert.equal(count(live, /requestEventCancellation\(/g), 1, '요청을 내는 곳은 하나다');
  assert.equal(count(live, /void request\.send\(\)/g), 1, '보내기는 확인 대화상자 한 곳뿐이다');
  assert.match(live, /requestEventCancellation\(eventId, r\.body, key\)/);
  // 어느 키로 가는지(답을 잃은 때, 반려된 뒤, 다른 회차)는 send-request.test.mjs가 눌러서 본다
  // 보낸 뒤 그 회차의 상태를 다시 읽는지는 reread.test.mjs(ET-18 ⑧)가 눌러서 본다
  // 목업 공연 자료를 live에서 쓰지 않는다
  assert.doesNotMatch(live, /requireProduction|prd-|CANCELLATION_STATES/);
  assert.match(page, /!getProduction\(id\)/);
  assert.match(page, /<LiveCancellationRequest\b/);
  assert.match(page, /readPreview\(await searchParams, CANCELLATION_STATES, '요청 폼'\)/);
});

test('SCR044_실무자_403은_문구를_보이고_그_방문_동안_버튼을_끈다', () => {
  assert.match(live, /const REQUEST_ADMIN_REASON = '회차 취소·연기 요청은 파트너 관리자만 할 수 있습니다'/);
  assert.match(live, /<span className="banner-title">요청 권한 없음<\/span>/);
  // 역할을 아는 실무자에게 처음부터 꺼지는 것과 403 뒤에 꺼지는 것은 _app/layouts/member-role.test.mjs(SA-06 7-①·7-③)가 눌러서 본다(ADR-0508 결정 3).
  // 주소의 ?role=로 정하지 않는다
  assert.doesNotMatch(live, /searchParams[^\n]*role/);
});

test('SCR044_내부_값은_live에서_그리지_않는다', () => {
  for (const name of ['dryRun', 'perPg', 'judgedBy', 'compensationTargets', 'compensationTotal']) {
    assert.equal(live.includes(name), false, `${name}을 화면에 그리지 않는다`);
  }
  // 회차가 다르면 본문이 같아도 새 멱등 키를 쓴다
  assert.match(live, /attempts\.send\(eventId, JSON\.stringify\(r\.body\)/);
  // 파트너 상태의 진행률은 refundProgress 합계만 본다
  assert.match(live, /status\.refundProgress/);
  assert.match(live, /status\.refundProgress\.done/);
  assert.match(live, /status\.refundProgress\.total/);
  assert.match(live, /status\.refundProgress\.failed/);
  // 반려 사유·사유·증빙 참조는 서버 글을 텍스트로 그린다
  assert.match(live, /\{status\.rejectionReason\}/);
  assert.match(live, /\{status\.reason \?\? '—'\}/);
  assert.match(live, /\{status\.evidenceRef \?\? '—'\}/);
  assert.doesNotMatch(live, /dangerouslySetInnerHTML|\.innerHTML\b/);
  assert.doesNotMatch(live, /\b(?:e|err|problem)\.(?:title|detail)\b/);
});
