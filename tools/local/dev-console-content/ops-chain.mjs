// ops DB: 감사 사슬(audit_chain)과 엮인 기록. 운영 명령과 개인정보 접속기록이다.
// - 사슬은 손으로 넣지 않는다. ops-svc의 저장소·도메인 함수로 넣어 해시가 이어지게 한다(mac은 서버의 체인 작업자가 1초 안에 채운다).
// - 이미 있는 명령·기록은 건너뛰므로 몇 번 돌려도 사슬이 늘지 않는다. 사슬에 든 기록은 --clean으로도 지우지 않는다(지우면 '변조'로 드러난다).
// - 모든 넣기를 트랜잭션 하나에 담는다. 반쯤 만든 명령(보냈지만 답이 없는 DISPATCHED)을 정비 작업이 보지 못한다.
// - 제어 원장(control_version)·설정 사건(outbox)은 쓰지 않는다. 받는 서비스로 아무것도 나가지 않는다.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DAY, HOUR, MIN, iso, uid } from './lib.mjs';
import { EXPORTS, exportCount, exportIdOf } from './core.mjs';
import { ANCHOR, STORIES } from './ops-notices.mjs';

const retainUntil = (ms) => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear() + 2, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
};

/** 명령 하나의 이야기. steps의 첫 칸은 만든 때부터 지난 분이다 */
function commandPlan(w) {
  const { minho, sujin, second } = w.staff;
  const op = { id: minho, role: 'operator' };
  const co = { id: sujin, role: 'commander' };
  const co2 = { id: second, role: 'commander' };
  const event = (key) => w.eventOf.get(key).id;
  const story = (name, minute) => w.anchor - STORIES[name].hoursAgo * HOUR + minute * MIN;
  const ago = (hours) => w.anchor - hours * HOUR;
  const fest = event('byeolmuri-fest');
  const folk = event('dalbit-folk');
  const run = (m = 0.2) => [['dispatch', m], ['ack', m + 0.1]];
  const at1 = story('bots', 10);
  return [
    { key: 'pay-auto-target', type: 'ADMISSION_TARGET', system: true, event: fest, params: { eventId: fest, target: 3000, fromTarget: 5000 }, reason: '결제사 응답이 3초를 넘어 입장 인원을 자동으로 줄였습니다', at: story('payment', 9), steps: [['ack', 0.1], ['revert', 41, op, '결제 확인 시간이 평소로 돌아와 되돌립니다']] },
    { key: 'pay-banner', type: 'LOBBY_BANNER', event: fest, params: { eventId: fest, templateId: 'payment-confirm-delay' }, by: op, reason: '결제 확인이 늦어 대기실에 안내를 띄웁니다', at: story('payment', ANCHOR.minute), steps: [...run(), ['revert', 42, op, '결제가 정상으로 돌아와 안내를 내립니다']] },
    { key: 'pay-fallback', type: 'DEGRADED_MODE', event: fest, params: { mode: 'PAYMENT_PG_FALLBACK', scope: 'EVENT', eventIds: [fest], toPg: 'TOSS' }, by: co, reason: '포트원 응답이 계속 늦어 이 회차의 새 결제를 토스로 돌립니다', at: story('payment', 18), steps: [['approve', 3, op, '응답 그래프를 확인했습니다'], ...run(3.1), ['revert', 44, co, '포트원 응답이 돌아와 원래 결제사로 되돌립니다']] },
    { key: 'pay-restore', type: 'ADMISSION_TARGET', event: fest, params: { eventId: fest, target: 5000 }, by: op, reason: '결제가 안정돼 입장 목표를 원래대로 올립니다', at: story('payment', 55), dryRun: targetDryRun(3000, 5000, 2710), steps: [...run(), ['compare', 6, 2000]] },
    { key: 'bot-level', type: 'BOT_LEVEL', params: { level: 'AGGRESSIVE', reassessMode: 'ENFORCE' }, by: co, reason: '1분에 1,200건씩 들어오는 자동 진입을 막습니다', at: story('bots', 6), steps: [['approve', 2, op, '실제 관객의 진입 수는 평소와 같습니다'], ...run(2.1), ['revert', 180, co, '자동 진입이 평소 수준으로 줄었습니다']] },
    { key: 'bot-block-range', type: 'BLOCK_ASN_IP', params: { cidrs: ['203.0.113.0/28', '198.51.100.16/28'], expiresAt: iso(at1 + 6 * HOUR) }, by: op, reason: '같은 대역에서 초당 40건씩 들어옵니다', at: at1, dryRun: countDryRun([['requests5m', 12_040], ['entryAttempts5m', 3_310]]), steps: [['approve', 2, co, '대역 안에 통신사 공용 주소가 없습니다'], ...run(2.2), ['expire', 361, 'all-ranges-removed']] },
    { key: 'bot-block-asn', type: 'BLOCK_ASN_IP', params: { asns: [64500], expiresAt: iso(story('bots', 16) + 12 * HOUR) }, by: op, reason: '진입의 38%가 한 통신망에서 옵니다', at: story('bots', 16), dryRun: countDryRun([['requests5m', 30_220]], ['entryAttempts5m']), steps: [['approve', 4, co, '클라우드 사업자 통신망이라 일반 관객이 쓰지 않습니다'], ...run(4.2), ['expire', 721, 'all-ranges-removed']] },
    { key: 'bot-log', type: 'LOG_LEVEL', params: { service: 'queue-svc', level: 'DEBUG' }, by: op, reason: '막힌 진입의 요청 모양을 자세히 봅니다', at: story('bots', 15), steps: [...run(), ['expire', 31, 'expired']] },
    { key: 'seat-pause', type: 'ADMISSION_PAUSE', event: folk, params: { eventId: folk }, by: op, reason: '좌석 저장소와 판매 기록이 어긋나 입장을 멈춥니다', at: story('seats', 2), steps: [...run(), ['extend', 8, op, '원인을 찾는 중이라 10분 더 멈춥니다'], ['expire', 19, 'expired']] },
    { key: 'seat-kill', type: 'KILL_SWITCH', event: folk, params: { scope: 'EVENT', eventIds: [folk] }, by: co, reason: '세 자리가 두 번 팔렸을 수 있어 판매를 멈춥니다', at: story('seats', 3), dryRun: countDryRun([['paymentSessions', 37], ['purchaseSessions', 412], ['holdsPerSecond5m', 18], ['paymentAcceptsPerSecond5m', 4], ['waiting', 2_860]]), steps: [...run(), ['revert2', 63, co, op, '좌석 저장소를 다시 만들고 세 자리를 모두 확인했습니다', '중복 판매 0건을 확인했습니다'], ['review', 20 * 60, co, { trigger: 'MONEY_OR_SEAT_SUSPICION', triggerDetail: '좌석 저장소가 재시작한 뒤 세 자리의 상태가 판매 기록과 달랐습니다. 두 번 팔릴 수 있어 먼저 멈췄습니다.', actionsNote: '저장소를 판매 기록에서 다시 만들고, 세 자리의 주문을 한 건씩 확인했습니다.', impactNote: '66분 동안 새 판매가 멈췄습니다. 중복 판매는 없었습니다.', followUps: [{ task: '재시작 뒤 판매 기록과 자동으로 견주기', owner: '좌석 담당' }] }], ['confirm', 40 * 60, co2, 'APPROPRIATE', '돈과 좌석이 걸린 의심이라 먼저 멈춘 판단이 맞습니다']] },
    { key: 'seat-banner', type: 'LOBBY_BANNER', event: folk, params: { eventId: folk, templateId: 'sale-paused' }, by: op, reason: '판매를 멈춘 동안 대기실에 안내를 띄웁니다', at: story('seats', 5), steps: [...run(), ['revert', 63, op, '판매를 다시 열어 안내를 내립니다']] },
    { key: 'seat-degraded', type: 'DEGRADED_MODE', event: folk, params: { mode: 'STATE_DEGRADED', scope: 'EVENT', eventIds: [folk] }, by: co, reason: '좌석 상태 갱신이 늦어 대기 상태 갱신 간격을 늘립니다', at: story('seats', 8), steps: [['approve', 3, op, '읽기 부하를 확인했습니다'], ...run(3.1), ['revert', 60, co, '갱신 지연이 풀렸습니다']] },
    { key: 'automation-stop', type: 'AUTOMATION_STOP', params: { scope: 'PLATFORM' }, by: co, reason: '지표가 5분 동안 비어 자동 조치가 틀린 값으로 움직일 수 있습니다', at: ago(80), steps: [...run(), ['revert2', 240, co, op, '지표 수집이 돌아왔습니다', '최근 한 시간의 지표를 확인했습니다'], ['review', 26 * 60, co, { trigger: 'METRIC_OR_INPUT_ERROR', triggerDetail: '지표 수집기가 멈춰 최근 5분의 값이 비었습니다.', whyNoSecondApproval: '자동 조치가 30초마다 돌아 기다릴 수 없었습니다.', actionsNote: '네 시간 동안 사람이 직접 입장 목표를 봤습니다.', followUps: [{ task: '지표가 비면 자동 조치가 스스로 멈추게 하기', owner: '관측 담당' }] }]] },
    { key: 'sale-stop', type: 'SALE_STOP', event: event('suspended'), params: { eventId: event('suspended') }, by: op, reason: '판매자 신원을 확인할 때까지 판매를 멈춥니다', at: ago(30.2), steps: [['approve', 6, co, '국세청 조회 결과를 확인했습니다'], ['dispatch', 6.2], ['succeed', 6.4]] },
    { key: 'sale-resume', type: 'SALE_RESUME', event: event('suspended'), params: { eventId: event('suspended') }, by: op, reason: '판매자가 새 사업자등록증을 냈습니다', at: ago(12), steps: [['reject', 7, co, '대표자 이름이 아직 다릅니다. 정보 변경을 먼저 마쳐 주세요']] },
    { key: 'scale', type: 'SCALE_CHANGE', event: fest, params: { eventId: fest, scale: 'MEDIUM' }, by: op, reason: '오픈 알림 신청이 예상의 두 배입니다', at: ago(13 * 24), steps: [['dispatch', 0.2], ['succeed', 0.5]] },
    { key: 'feature-off', type: 'FEATURE_OFF', params: { flag: 'reviews' }, by: op, reason: '후기 저장이 느려 예매에 영향을 줄 수 있습니다', at: ago(98), steps: [...run(), ['revert', 35, op, '후기 저장이 돌아왔습니다']] },
    { key: 'takedown', type: 'TAKEDOWN', params: { noticeId: uid('takedown', 'n4') }, by: op, reason: '기관 통보에 따라 글을 가립니다', at: ago(65), steps: run() },
    { key: 'log-retry', type: 'LOG_LEVEL', params: { service: 'payment-svc', level: 'DEBUG' }, by: op, reason: '결제 확인이 늦는 까닭을 자세히 봅니다', at: story('payment', 11), steps: [['dispatch', 0.2], ['fail', 0.4, 'ack-timeout'], ['retry', 2, op], ['ack', 2.2], ['expire', 33, 'expired']] },
    { key: 'pg-assign', type: 'PG_ASSIGN', event: event('motungi-reading'), params: { eventId: event('motungi-reading'), primaryPg: 'TOSS', fallbackPg: 'PORTONE' }, by: op, reason: '토스 점검이 끝나 기본 결제사를 되돌립니다', at: ago(47), steps: run() },
    { key: 'banner-failed', type: 'LOBBY_BANNER', event: fest, params: { eventId: fest, templateId: 'entry-delay' }, by: op, reason: '오픈 직전 접속이 몰려 안내를 띄웁니다', at: ago(20), steps: [['dispatch', 0.2], ['fail', 0.5, 'ack-timeout']] },
    { key: 'cancel-event', type: 'EVENT_CANCEL', event: event('sorimaru-newyear'), params: { eventId: event('sorimaru-newyear') }, by: op, reason: '출연자 건강 문제로 공연을 열 수 없습니다', at: ago(5 * 24 + 3), steps: [['approve', 5, co, '파트너의 공문을 확인했습니다'], ['dispatch', 5.2], ['succeed', 6]] },
    { key: 'cancel-rejected', type: 'EVENT_CANCEL', event: fest, params: { eventId: fest }, by: op, reason: '비 예보가 있어 취소를 요청합니다', at: ago(10 * 24), steps: [['reject', 8, co, '예보가 바뀔 수 있어 사흘 전에 다시 정합니다']] },
    { key: 'bot-level-expired', type: 'BOT_LEVEL', params: { level: 'RELAXED' }, by: co, reason: '사람 확인이 너무 자주 나온다는 문의가 있습니다', at: ago(150), steps: [['approval-expired', 10.5]] },
    { key: 'target-now', type: 'ADMISSION_TARGET', event: fest, params: { eventId: fest, target: 5500 }, by: op, reason: '좌석이 넉넉해 입장 목표를 조금 올립니다', at: ago(1.6), dryRun: targetDryRun(5000, 5500, 4630), steps: [...run(), ['compare', 6, 500]] },
    { key: 'log-core', type: 'LOG_LEVEL', params: { service: 'core-svc', level: 'TRACE' }, by: op, reason: '공연 상세가 느린 까닭을 찾습니다', at: ago(97.8), steps: [...run(), ['revert', 12, op, '원인을 찾아 되돌립니다']] },
    // 승인 대기. 원래 10분 뒤 저절로 닫히지만 화면에서 볼 수 있게 이 한 건만 기한을 2주로 늘린다. 아직 열지 않은 더미 회차라 승인해도 팔리는 좌석이 없다
    { key: 'pending-stop', type: 'SALE_STOP', event: event('motungi-reading'), params: { eventId: event('motungi-reading') }, by: op, reason: '포스터의 공연 날짜가 틀려 판매 준비를 멈춥니다', at: ago(0.2), steps: [], approvalDays: 14 },
  ];
}

const counted = (key, value, atMs = 0) => ({ key, value, source: 'prometheus', measuredAt: iso(atMs) });
function targetDryRun(current, target, used) {
  return (atMs) => ({
    counted: [counted('currentTarget', current, atMs), counted('slotsUsed', used, atMs), counted('soonAdmitted', 60, atMs), counted('inFlight', 30, atMs), counted('avgDwellSeconds', 240, atMs), counted('servingRateCap', 60, atMs)],
    predicted: [{ key: 'vacancy', value: target - used - 90, formula: 'targetNew − slotsUsed − soonAdmitted − inFlight', inputs: { targetNew: target, slotsUsed: used, soonAdmitted: 60, inFlight: 30 }, assumptions: [] }],
    unavailable: [{ key: 'admitRatio', source: 'prometheus', reason: 'no-sample' }],
    limits: { admissionTargetMax: 8000, admissionTargetMin: 1000 },
  });
}
function countDryRun(values, missing = []) {
  return (atMs) => ({ counted: values.map(([k, v]) => counted(k, v, atMs)), predicted: [], unavailable: missing.map((key) => ({ key, source: 'waf', reason: 'source-unavailable' })), limits: {} });
}

/** 접속기록. 내려받기는 core의 명단 내려받기 기록과 같은 ID를 쓴다 */
function accessPlan(w) {
  const rows = [];
  const add = (key, daysAgo, o) => {
    const at = Math.floor(w.anchor - daysAgo * DAY);
    rows.push({ id: o.id ?? uid('access', key), adminAccountId: o.by, actorRole: o.role, promoterId: o.promoter ?? null, action: o.action, targetKind: o.kind, eventId: o.event ?? null, filter: o.filter ?? {}, occurredAtMs: at, reason: o.reason ?? null, targetCount: o.count, format: o.format ?? null, sourceIp: o.ip ?? '203.0.113.24', sourceService: o.service ?? 'core-svc', recordedAtMs: at + 1_000, retainUntilMs: retainUntil(at) });
  };
  for (const x of EXPORTS) {
    const e = w.eventOf.get(x.event);
    add(x.key, x.daysAgo, { id: exportIdOf(x), by: e.promoter.adminId, role: 'partner_admin', promoter: e.promoter.id, action: 'DOWNLOAD', kind: 'ATTENDEE_LIST', event: e.id, reason: x.reason, count: exportCount(w, x), format: x.format, ip: `203.0.113.${20 + e.promoter.n}` });
  }
  const shipping = [['byeolmuri', '응원봉 출고 명단', 84, 'CSV', 0.4], ['byeolmuri', '택배사 송장 등록', 84, 'XLSX', 0.5], ['hanbit', '프로그램북 출고 명단', 31, 'CSV', 4], ['dodam', '포스터 출고 명단', 17, 'XLSX', 6], ['sorimaru', '반품 회수 요청', 5, 'CSV', 8], ['byeolmuri', '늦은 출고 확인', 12, 'CSV', 11], ['onnuri', '기념 티켓 발송', 46, 'PDF', 13], ['hanbit', '주소 오류 확인', 3, 'CSV', 15], ['dodam', '재발송 명단', 6, 'XLSX', 16]];
  shipping.forEach(([key, reason, count, format, daysAgo], i) => {
    const p = w.promoterOf.get(key);
    add(`shipping-${i}`, daysAgo, { by: p.adminId, role: 'partner_admin', promoter: p.id, action: 'DOWNLOAD', kind: 'SHIPPING_LIST', reason, count, format, filter: { statuses: i % 2 ? ['READY'] : ['READY', 'SHIPPED'] }, ip: `203.0.113.${20 + p.n}` });
  });
  ['dalmuri', 'byeolmuri-fest', 'hanbit-jazz', 'dalbit-folk'].forEach((key, i) => {
    const e = w.eventOf.get(key);
    add(`list-extra-${i}`, 2.5 + i * 3, { by: e.promoter.adminId, role: 'partner_admin', promoter: e.promoter.id, action: 'DOWNLOAD', kind: 'ATTENDEE_LIST', event: e.id, reason: ['현장 재출력', '초대 손님 자리 확인', '정산 대조', '단체석 확인'][i], count: w.orders.filter((o) => o.event === e && o.sold).length, format: ['PDF', 'CSV', 'XLSX', 'PDF'][i] });
    add(`view-${i}`, 2.6 + i * 3, { by: e.promoter.adminId, role: 'partner_admin', promoter: e.promoter.id, action: 'LIST', kind: 'ATTENDEE_LIST', event: e.id, count: Math.min(100, w.orders.filter((o) => o.event === e && o.sold).length), filter: { limit: 100 } });
  });
  [[2, ['NAME', 'PHONE'], 0.2], [4, ['PHONE'], 0.8], [7, ['NAME'], 1.4], [9, ['EMAIL'], 2.2], [2, ['PHONE'], 3.1], [14, ['NAME', 'PHONE', 'EMAIL'], 5], [20, ['PHONE'], 8], [11, ['NAME'], 12]].forEach(([n, fields, daysAgo], i) =>
    add(`unmask-${i}`, daysAgo, { by: i % 3 === 2 ? w.staff.jun : w.staff.daeun, role: i % 3 === 2 ? 'cs_lead' : 'cs_agent', action: 'VIEW_UNMASKED', kind: 'FAN_PROFILE', reason: '문의를 처리하려고 본인을 확인했습니다', count: 1, filter: { targetAccountId: w.fans[n].id, fields }, service: 'ops-svc', ip: '198.51.100.12' }),
  );
  ['d2', 'd3', 'd4'].forEach((key, i) => add(`data-request-${i}`, 1 + i * 1.5, { by: i === 1 ? w.staff.sujin : w.staff.minho, role: i === 1 ? 'commander' : 'operator', action: 'VIEW_UNMASKED', kind: 'DATA_REQUEST', count: 1, filter: { requestId: uid('data-request', key) }, service: 'ops-svc', ip: '198.51.100.10' }));
  ['d5', 'd6'].forEach((key, i) => add(`data-export-${i}`, 11 + i * 10, { by: w.staff.minho, role: 'operator', action: 'DATA_EXPORT', kind: 'DATA_REQUEST', count: i === 0 ? 1 : 214, reason: '기관 제출 파일을 받았습니다', filter: { requestId: uid('data-request', key) }, service: 'ops-svc', ip: '198.51.100.10' }));
  ['open-macro', 'open-limit', 'cleared'].forEach((key, i) => add(`fraud-${i}`, 0.6 + i, { by: w.staff.jun, role: 'cs_lead', action: 'VIEW_UNMASKED', kind: 'FRAUD_CASE', count: 1, filter: { work: 'FRAUD_CASE_VIEW', caseId: uid('fraud-case', key) }, service: 'ops-svc', ip: '198.51.100.12' }));
  return rows;
}

async function loadOps(serverRoot) {
  createRequire(join(serverRoot, 'services', 'ops-svc', 'package.json'))('reflect-metadata');
  const at = (...parts) => import(pathToFileURL(join(serverRoot, ...parts)).href);
  const ops = ['services', 'ops-svc', 'dist', 'modules'];
  const [platform, store, writes, review, access] = await Promise.all([
    at('packages', 'platform', 'dist', 'index.js'), at(...ops, 'commands', 'adapters', 'db', 'drizzle-command-store.js'), at(...ops, 'commands', 'domain', 'command-writes.js'), at(...ops, 'commands', 'domain', 'post-review.js'), at(...ops, 'audit', 'data-access.js'),
  ]);
  return { createDatabase: platform.createDatabase, DrizzleCommandStore: store.DrizzleCommandStore, writes, review, DrizzleAdminDataAccessStore: access.DrizzleAdminDataAccessStore };
}

/** 원장·설정 사건 쓰기를 뺀 쓰기 문. 다시 읽을 값(current)은 원래 것을 그대로 준다 */
const quiet = (writer) => new Proxy(writer, { get: (t, k) => (k === 'assignControlVersion' || k === 'setting' || k === 'applyCheck' ? undefined : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });

async function playStep(lib, store, id, step, atMs, base) {
  const { writes: d, review } = lib;
  const [name, , actor, a, b, c] = step;
  const go = (fn) => store.mutate(id, (w) => fn(quiet(w)));
  const revertResult = (from, nowMs, fromPending) => go((w) => d.writeRevertResult(w, { ok: true, actorRef: from.actorRef, actorRole: from.actorRole, fromPending, nowMs }));
  switch (name) {
    case 'approve':
    case 'reject':
      return go((w) => d.writeDecision(w, { accountId: actor.id, role: actor.role, decision: name === 'approve' ? 'APPROVED' : 'REJECTED', reason: a, nowMs: atMs }));
    case 'approval-expired':
      return go((w) => d.closeIfApprovalExpired(w, atMs));
    case 'dispatch':
      return go((w) => d.writeDispatched(w, { nowMs: atMs }));
    case 'retry':
      return go((w) => d.writeDispatched(w, { nowMs: atMs, actor: { accountId: actor.id, role: actor.role } }));
    case 'ack':
    case 'succeed':
      return go((w) => d.writeSucceeded(w, { nowMs: atMs, ackedAtMs: atMs }));
    case 'fail':
      return go((w) => d.writeFailed(w, { reason: actor, nowMs: atMs }));
    case 'expire':
      return go((w) => d.writeAutoExpired(w, { reason: actor, nowMs: atMs }));
    case 'extend': {
      const s = await go((w) => d.writeExtendStart(w, { accountId: actor.id, role: actor.role, reason: a, nowMs: atMs }));
      if (s.status !== 'DISPATCH') throw new Error(`연장하지 못했다: ${s.status}`);
      return go((w) => d.writeExtendResult(w, { ok: true, expiresAtMs: s.expiresAtMs, actorRef: s.actorRef, actorRole: s.actorRole, nowMs: atMs + 300 }));
    }
    case 'revert': {
      const s = await go((w) => d.writeRevertRequest(w, { accountId: actor.id, role: actor.role, reason: a, nowMs: atMs }));
      if (s.status !== 'DISPATCH') throw new Error(`되돌리지 못했다: ${s.status}`);
      return revertResult(s, atMs + 400, false);
    }
    case 'revert2': {
      const s = await go((w) => d.writeRevertRequest(w, { accountId: actor.id, role: actor.role, reason: b, nowMs: atMs }));
      if (s.status !== 'PENDING') throw new Error(`되돌리기 승인을 요청하지 못했다: ${s.status}`);
      const v = await go((w) => d.writeDecision(w, { accountId: a.id, role: a.role, decision: 'APPROVED', reason: c, nowMs: atMs + 3 * MIN }));
      if (!v.revert) throw new Error(`되돌리기를 승인하지 못했다: ${v.status}`);
      return revertResult(v.revert, atMs + 3 * MIN + 500, true);
    }
    case 'compare':
      return go((w) => d.writeComparison(w, { comparison: { version: 1, measuredAt: iso(atMs), pairs: [{ key: 'vacancy', predicted: base.vacancy, actual: base.vacancy - 60, diff: -60 }], actual: [], unavailable: [] }, nowMs: atMs }));
    case 'review':
      return go(async (w) => {
        const report = review.postReviewReportOf(w.current.type, a);
        const confirmDueAtMs = atMs + 7 * DAY;
        await w.postReviews.submit({ report, submittedAtMs: atMs, confirmDueAtMs, late: false });
        const ref = await w.actor('ACTOR', w.current.round ?? 0, actor.id, atMs);
        await w.audit('POST_REVIEW_SUBMITTED', { submitterRef: ref, trigger: report.trigger, late: false, reportSha256: d.recordDigest(report), confirmDueAt: iso(confirmDueAtMs) }, atMs);
        await w.event({ type: 'POST_REVIEW_SUBMITTED', actorRef: ref, actorRole: actor.role, reason: report.triggerDetail, detail: { trigger: report.trigger, late: false }, nowMs: atMs });
      });
    case 'confirm':
      return go(async (w) => {
        const ref = await w.actor('ACTOR', w.current.round ?? 0, actor.id, atMs);
        await w.postReviews.confirm({ reviewerRef: ref, assessment: a, confirmedAtMs: atMs, soloSelfReview: false, late: false });
        await w.audit('POST_REVIEW_CONFIRMED', { reviewerRef: ref, assessment: a, late: false, soloSelfReview: false, commentSha256: d.recordDigest(b) }, atMs);
        await w.event({ type: 'POST_REVIEW_CONFIRMED', actorRef: ref, actorRole: actor.role, reason: b, detail: { assessment: a, late: false, soloSelfReview: false }, nowMs: atMs });
      });
    default:
      throw new Error(`모르는 단계다: ${name}`);
  }
}

async function playCommand(lib, store, w, c) {
  const id = uid('command', c.key);
  if (await store.find(id)) return false;
  let dryRun;
  if (c.dryRun) {
    const { emptyDryRun } = lib.writes;
    dryRun = { ...emptyDryRun({ type: c.type, params: c.params }), ...c.dryRun(c.at) };
  }
  await store.insert({ commandId: id, type: c.type, reason: c.reason, params: c.params, requestedBy: c.by?.id ?? '', requestedRole: c.by?.role ?? 'system', ...(c.event ? { eventId: c.event } : {}), nowMs: c.at, ...(dryRun ? { dryRun } : {}), ...(c.system ? { system: true } : {}) });
  const vacancy = dryRun?.predicted?.[0]?.value ?? 0;
  for (const step of c.steps) {
    const atMs = Math.floor(c.at + step[1] * MIN);
    if (atMs > w.anchor) continue;
    // 승인이 필요 없는 명령에 적어 둔 승인 단계는 지나간다(차단 명령은 대역에 따라 달라진다)
    if (step[0] === 'approve' && (await store.find(id)).state !== 'PENDING_APPROVAL') continue;
    await playStep(lib, store, id, step, atMs, { vacancy });
  }
  if (c.approvalDays) await store.mutate(id, (x) => x.patch({ approvalExpiresAtMs: w.anchor + c.approvalDays * DAY, nowMs: c.at }));
  return true;
}

const ROLLBACK = Symbol('rollback');
/**
 * 명령과 접속기록을 한 트랜잭션에 넣는다. commit이 거짓이면 끝까지 넣어 본 뒤 되돌린다
 * @param {{ serverRoot: string, databaseUrl: string, recordedIds: ReadonlySet<string>, commit: boolean }} o recordedIds는 이미 있는 접속기록 ID
 */
export async function applyOpsChain(w, { serverRoot, databaseUrl, recordedIds, commit }) {
  const lib = await loadOps(serverRoot);
  const database = lib.createDatabase({ url: databaseUrl, applicationName: 'peaket-dev-console-content', max: 2 });
  const out = { commands: 0, accesses: 0, states: {} };
  try {
    await database.transaction(async (tx) => {
      const one = { db: tx, transaction: (fn) => fn(tx) };
      const store = new lib.DrizzleCommandStore(one);
      const accesses = new lib.DrizzleAdminDataAccessStore(one);
      const units = [
        ...commandPlan(w).map((c) => ({ at: c.at, run: async () => { if (await playCommand(lib, store, w, c)) out.commands += 1; const s = (await store.find(uid('command', c.key))).state; out.states[s] = (out.states[s] ?? 0) + 1; } })),
        ...accessPlan(w).map((r) => ({ at: r.recordedAtMs, run: async () => {
          // 시각이 돌릴 때마다 달라 '같은 ID·다른 내용'이 된다. 이미 있으면 넣어 보지 않는다
          if (recordedIds.has(r.id)) return;
          const result = await accesses.record(r);
          if (result !== 'recorded') throw new Error(`접속기록을 넣지 못했다: ${result}`);
          out.accesses += 1;
        } })),
      ].sort((a, b) => a.at - b.at);
      for (const u of units) await u.run();
      if (!commit) throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK && e?.cause !== ROLLBACK) throw e;
  } finally {
    await database.close().catch(() => undefined);
  }
  return out;
}
