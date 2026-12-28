// SCR-032 법정 조치의 모델 시험(F-03-7 T7~T14, FR-033·034·063·064, ASVS v5.0.0-8.1.2·14.2.1, 시험 먼저).
// 정본: docs/features/control-tower.md §9(점검표·자료 요청 상태 P1~P8·의무별 기한·접속기록 점검), §9.1(통지 문안),
// docs/design/d5-screen-blueprint.md §7.5(화면 글·상태), openapi ComplianceNotice·DataRequest·SecurityIncident·IncidentFilingCreate.
// 기한 경계는 2시간·6시간 양쪽을 본다. 구현 전 트리에는 model/compliance.ts가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const load = () => import('./compliance.ts');
const HOUR = 60 * 60_000;
const AT = '2026-11-23T11:00:00.000Z';
const AT_MS = Date.parse(AT);
const SHA = 'd2684315' + 'a'.repeat(56);

const notice = (over = {}) => ({
  view: 'FULL',
  noticeId: '1a2b3c4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e',
  requester: 'AGENCY',
  agencyName: '한국콘텐츠진흥원',
  dueAt: new Date(AT_MS + 5 * HOUR).toISOString(),
  status: 'OPEN',
  receivedAt: AT,
  deadline: 'H24',
  reviewIds: ['9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'],
  summary: '암표 의심 게시물 통보',
  documents: [],
  takenDownAt: null,
  withdrawnAt: null,
  ...over,
});

const dataRequest = (over = {}) => ({
  view: 'FULL',
  requestId: '2b3c4d5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f',
  requester: 'POLICE',
  agencyName: '서울경찰청 사이버수사대',
  kind: 'CDR',
  dueAt: new Date(AT_MS + 48 * HOUR).toISOString(),
  status: 'PENDING_APPROVAL',
  receivedAt: AT,
  legalBasis: '형사소송법 제215조 제2항',
  purpose: '부정 예매 조사',
  subjects: [{ kind: 'ACCOUNT_ID', value: 'acc-1' }],
  dataItems: ['BOOKINGS', 'ACCESS_LOGS'],
  periodFrom: '2026-11-01T00:00:00.000Z',
  periodTo: '2026-11-20T00:00:00.000Z',
  refusalReason: null,
  documents: [],
  extraction: {
    dataItems: ['BOOKINGS'],
    periodFrom: '2026-11-01T00:00:00.000Z',
    periodTo: '2026-11-10T00:00:00.000Z',
    rowCounts: { BOOKINGS: 12 },
    reason: '결제 내역만 필요합니다',
    requestedAt: AT,
    requesterRole: 'operator',
    approvalExpiresAt: new Date(AT_MS + 24 * HOUR).toISOString(),
  },
  decisions: [],
  submission: null,
  retainUntil: '2033-11-23T11:00:00.000Z',
  ...over,
});

const incident = (over = {}) => ({
  view: 'FULL',
  incidentId: '3c4d5e6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a',
  kind: 'INTRUSION',
  status: 'OPEN',
  nextDueAt: new Date(AT_MS + 24 * HOUR).toISOString(),
  awareAt: AT,
  affectedCount: 1200,
  sensitiveOrUnique: false,
  externalAccess: true,
  summary: '서비스 거부 공격',
  outageStartedAt: null,
  outageEndedAt: null,
  decidedAt: null,
  duties: [
    { duty: 'KISA_REPORT_24H', dueAt: new Date(AT_MS + 24 * HOUR).toISOString(), doneAt: null },
    { duty: 'USER_NOTICE', dueAt: new Date(AT_MS + 2 * HOUR).toISOString(), doneAt: null },
  ],
  filings: [],
  ...over,
});

test('F-03-7 T7 FR-033-1 기한은 2시간 전부터 danger, 6시간 전부터 warn이고 지나면 overdue다', async () => {
  const { deadlineView } = await load();
  const due = new Date(AT_MS + 5 * HOUR).toISOString();
  assert.equal(deadlineView(due, AT_MS).tone, 'warn', '5시간 남으면 warn');
  assert.equal(deadlineView(due, AT_MS + 3 * HOUR - 1).tone, 'warn', '2시간 1ms 전까지 warn');
  assert.equal(deadlineView(due, AT_MS + 3 * HOUR).tone, 'danger', '2시간 0ms부터 danger');
  const near = deadlineView(due, AT_MS + 3 * HOUR);
  assert.ok(near.text.includes('2시간'), near.text);
  assert.equal(deadlineView(due, AT_MS + 5 * HOUR + 1).tone, 'overdue');
  assert.match(deadlineView(due, AT_MS + 5 * HOUR + 1).text, /지남|지났/);
});

test('F-03-7 T7 FR-033-2 통보 등록은 기관·이름·접수 시각·기한·게시물 ID가 모두 있어야 하고, 기한은 H24·H10 둘뿐이다', async () => {
  const { validateNoticeDraft } = await load();
  const ok = { requester: 'POLICE', agencyName: '경찰청', receivedAt: AT, deadline: 'H24', reviewIds: ['9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'], summary: '' };
  assert.equal(validateNoticeDraft(ok), null);
  assert.match(validateNoticeDraft({ ...ok, agencyName: '  ' }), /기관/);
  assert.match(validateNoticeDraft({ ...ok, receivedAt: 'not-a-date' }), /접수/);
  assert.match(validateNoticeDraft({ ...ok, deadline: 'H48' }), /기한/);
  assert.match(validateNoticeDraft({ ...ok, reviewIds: [] }), /게시물/);
});

test('F-03-7 T7 FR-033-3 통보 등록·차단·철회 응답 문제는 우리 글(409·403·415)로 바뀌고 서버 제목은 싣지 않는다', async () => {
  const { complianceProblemMessage } = await load();
  const conflict = complianceProblemMessage({ status: 409, type: 'already-taken-down', detail: '서버 원문' });
  assert.match(conflict, /이미|철회/);
  assert.equal(conflict.includes('서버 원문'), false);
  assert.match(complianceProblemMessage({ status: 403, type: 'forbidden' }), /권한/);
  assert.match(complianceProblemMessage({ status: 415, type: 'unsupported-media-type' }), /PDF/);
  assert.match(complianceProblemMessage({ status: 413, type: 'payload-too-large' }), /20MB|20MB/);
});

test('F-03-7 T8 FR-034-1 점검표 넷이 참이고, 신고기관의 공연법 요청이 아니면 영장·법원 허가서가 참이어야 접수된다', async () => {
  const { validateDataRequestDraft } = await load();
  const ok = {
    requester: 'POLICE',
    agencyName: '경찰청',
    kind: 'CDR',
    receivedAt: AT,
    dueAt: new Date(AT_MS + 48 * HOUR).toISOString(),
    legalBasis: '형사소송법 제215조 제2항',
    purpose: '부정 예매 조사',
    subjects: [{ kind: 'ACCOUNT_ID', value: 'acc-1' }],
    dataItems: ['BOOKINGS'],
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: true },
  };
  assert.equal(validateDataRequestDraft(ok), null);
  assert.match(validateDataRequestDraft({ ...ok, checklist: { ...ok.checklist, scopeChecked: false } }), /범위/);
  assert.match(validateDataRequestDraft({ ...ok, checklist: { ...ok.checklist, courtWarrantAttached: false } }), /법원 허가서|영장/);
  const noWarrant = { ...ok.checklist, courtWarrantAttached: false };
  assert.equal(validateDataRequestDraft({ ...ok, requester: 'AGENCY', kind: 'REPORT', checklist: noWarrant }), null, '신고기관의 공연법 요청은 허가서가 없어도 된다');
  for (const v of [{ kind: 'SUBSCRIBER' }, { kind: 'REPORT' }, { kind: 'SUBSCRIBER', requester: 'AGENCY' }]) assert.match(validateDataRequestDraft({ ...ok, ...v, checklist: noWarrant }), /영장/, JSON.stringify(v));
  assert.match(validateDataRequestDraft({ ...ok, subjects: [] }), /대상자/);
  // 긴급 요청(ADR-0549): 통신사실확인자료이고 확인 둘을 마쳤을 때만 허가서 없이 보낸다
  const emergency = { basis: 'LIFE_THREAT', letterChecked: true, identityChecked: true };
  assert.equal(validateDataRequestDraft({ ...ok, checklist: noWarrant, emergency }), null);
  assert.match(validateDataRequestDraft({ ...ok, checklist: noWarrant, emergency: { ...emergency, identityChecked: false } }), /신분 증표/);
  assert.match(validateDataRequestDraft({ ...ok, requester: 'AGENCY', checklist: noWarrant, emergency }), /수사기관만/);
  assert.match(validateDataRequestDraft({ ...ok, checklist: noWarrant, emergency: { ...emergency, letterChecked: false } }), /표지 사본/);
  assert.match(validateDataRequestDraft({ ...ok, kind: 'SUBSCRIBER', checklist: noWarrant, emergency }), /통신사실확인자료에만/);
});

test('C-T74 ①② 등록 화면은 수사협조 공문만 적힌 근거와 형사소송법 제215조 제1항을 보내기 전에 막고 고칠 조항을 알린다', async () => {
  const { validateDataRequestDraft } = await load();
  const draft = (legalBasis) => ({
    requester: 'POLICE',
    agencyName: '경찰청',
    kind: 'REPORT',
    receivedAt: AT,
    dueAt: new Date(AT_MS + 48 * HOUR).toISOString(),
    legalBasis,
    purpose: '부정 예매 조사',
    subjects: [{ kind: 'ACCOUNT_ID', value: 'acc-1' }],
    dataItems: ['BOOKINGS'],
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: true },
  });
  assert.match(validateDataRequestDraft(draft('수사협조 공문')), /공문만으로는/);
  assert.match(validateDataRequestDraft(draft('사실조회 회신 요청')), /공문만으로는/);
  assert.match(validateDataRequestDraft(draft('형사소송법 제215조 제1항')), /제215조 제2항/);
  assert.equal(validateDataRequestDraft(draft('형사소송법 제215조 제2항')), null);
  assert.equal(validateDataRequestDraft(draft('공연법 제4조의3 제3항')), null);
});

test('F-03-7 T8 FR-034-2 추출 범위는 요청서 항목·기간 안이어야 하고, 사유가 필요하다', async () => {
  const { validateExtractionDraft } = await load();
  const req = dataRequest();
  assert.equal(validateExtractionDraft({ dataItems: ['BOOKINGS'], periodFrom: '2026-11-02T00:00:00.000Z', periodTo: '2026-11-09T00:00:00.000Z', reason: '결제 내역' }, req), null);
  assert.match(validateExtractionDraft({ dataItems: ['POSTS'], periodFrom: null, periodTo: null, reason: '사유' }, req), /요청서/);
  assert.match(validateExtractionDraft({ dataItems: ['BOOKINGS'], periodFrom: '2026-10-01T00:00:00.000Z', periodTo: null, reason: '사유' }, req), /기간/);
  assert.match(validateExtractionDraft({ dataItems: ['BOOKINGS'], periodFrom: null, periodTo: null, reason: '  ' }, req), /사유/);
});

test('F-03-7 T8 FR-034-3 제출 SHA-256은 64자 소문자 16진수이고, 승인 파일과 다르면 d5의 422 글이다', async () => {
  const { validateSubmissionDraft } = await load();
  const ok = { submittedAt: AT, recipient: '서울경찰청', channel: '전자 제출', fileSha256: SHA };
  assert.equal(validateSubmissionDraft(ok, SHA), null);
  assert.match(validateSubmissionDraft({ ...ok, fileSha256: 'xyz' }, SHA), /SHA-256|64/);
  assert.match(validateSubmissionDraft(ok, 'e'.repeat(64)), /해시가 다릅니다/);
});

test('F-03-7 T9 FR-063-1 판단은 commander만 한 번 적고, 판단 전에는 신고·통지 기록을 막는다', async () => {
  const { actionAvailability, validateDeterminationDraft } = await load();
  const undecided = incident();
  const op = actionAvailability({ role: 'operator', tab: 'incidents', layout: 'desktop', view: 'FULL', detail: undecided });
  assert.equal(op.determine.enabled, false);
  assert.match(op.determine.reason, /commander/);
  assert.equal(op.file.enabled, false);
  assert.match(op.file.reason, /판단/);
  const commander = actionAvailability({ role: 'commander', tab: 'incidents', layout: 'desktop', view: 'FULL', detail: undecided });
  assert.equal(commander.determine.enabled, true);
  const decided = actionAvailability({ role: 'commander', tab: 'incidents', layout: 'desktop', view: 'FULL', detail: incident({ decidedAt: AT }) });
  assert.equal(decided.determine.enabled, false);
  assert.match(decided.determine.reason, /한 번/);
  assert.equal(decided.file.enabled, true);
  assert.equal(validateDeterminationDraft({ outcome: 'APPLICABLE', reason: '침해사고에 해당합니다' }), null);
  assert.match(validateDeterminationDraft({ outcome: 'MAYBE', reason: '사유' }), /판단/);
  assert.match(validateDeterminationDraft({ outcome: 'APPLICABLE', reason: '' }), /사유/);
});

test('F-03-7 T9 FR-063-2 의무별 기한은 24시간·72시간·14일을 남은 시간으로 보이고, 종결은 남은 의무가 있으면 막힌다', async () => {
  const { incidentDutyView, actionAvailability } = await load();
  const duties = incidentDutyView(incident({ decidedAt: AT }), AT_MS);
  const map = Object.fromEntries(duties.map((d) => [d.duty, d]));
  assert.equal(map.KISA_REPORT_24H.remainingMs, 24 * HOUR);
  assert.equal(map.USER_NOTICE.remainingMs, 2 * HOUR);
  assert.equal(map.USER_NOTICE.tone, 'danger');
  assert.ok(map.KISA_REPORT_24H.label.includes('신고'));
  const blocked = actionAvailability({ role: 'commander', tab: 'incidents', layout: 'desktop', view: 'FULL', detail: incident({ decidedAt: AT }) });
  assert.equal(blocked.close.enabled, false);
  assert.match(blocked.close.reason, /남은/);
  const done = incident({ decidedAt: AT, duties: [{ duty: 'KISA_REPORT_24H', dueAt: AT, doneAt: AT }] });
  assert.equal(actionAvailability({ role: 'commander', tab: 'incidents', layout: 'desktop', view: 'FULL', detail: done }).close.enabled, true);
});

test('FR-063 종결을 막는 의무는 서버와 같다. 기한이 없는 의무는 막지 않고, 해당 없음으로 판단했으면 의무를 보지 않는다', async () => {
  const { actionAvailability } = await load();
  const at = (over) => actionAvailability({ role: 'operator', tab: 'incidents', layout: 'desktop', view: 'FULL', detail: incident({ decidedAt: AT, ...over }) });
  const conditional = [{ duty: 'KISA_REPORT_24H', dueAt: AT, doneAt: AT }, { duty: 'ADDITIONAL_24H', dueAt: null, doneAt: null }];
  assert.equal(at({ decision: 'APPLICABLE', duties: conditional }).close.enabled, true);
  // 신고를 기록해 피해구제 조치의 기한이 생기면 그것도 해야 닫는다
  assert.equal(at({ decision: 'APPLICABLE', duties: [...conditional, { duty: 'RELIEF_14D', dueAt: AT, doneAt: null }] }).close.enabled, false);
  assert.equal(at({ decision: 'NOT_APPLICABLE' }).close.enabled, true);
  assert.match(at({ decision: 'NOT_APPLICABLE' }).file.reason, /해당 없음/);
  assert.equal(at({ decision: 'APPLICABLE', status: 'CLOSED' }).file.enabled, false);
});

test('SCR-032 ⑤ 역할마다 볼 수 있는 탭만 있고, 주소에 탭이 없으면 그 첫 탭을 연다', async () => {
  const { openedTab, visibleTabs } = await load();
  const keys = (role) => visibleTabs(role).map((t) => t.key);
  assert.deepEqual(keys('viewer'), ['incidents']);
  assert.deepEqual(keys('cs_agent'), ['requests', 'incidents', 'holds']);
  assert.deepEqual(keys('operator'), ['requests', 'incidents', 'holds']);
  assert.deepEqual(keys('commander'), ['requests', 'incidents', 'access-reviews', 'holds']);
  assert.deepEqual([openedTab(null, 'viewer'), openedTab(null, 'operator'), openedTab('access-reviews', 'operator')], ['incidents', 'requests', 'access-reviews']);
});

test('SCR-032 ⑥ 통보와 자료 요청을 기한 순으로 섞고, 한쪽이 덜 왔으면 그쪽이 닿은 기한까지만 보인다', async () => {
  const { mergeLists } = await import('./compliance-list.ts');
  const at = (key, id, hours) => ({ [key]: id, dueAt: new Date(AT_MS + hours * HOUR).toISOString() });
  const notices = [at('noticeId', '1', 1), at('noticeId', '4', 9)];
  const requests = [at('requestId', '2', 2), at('requestId', '3', 5)];
  const ids = (lists, sort = 'DUE_ASC') => mergeLists(lists, sort).map((x) => x.noticeId ?? x.requestId);
  assert.deepEqual(ids([{ items: notices, hasMore: false }, { items: requests, hasMore: false }]), ['1', '2', '3', '4']);
  assert.deepEqual(ids([{ items: notices, hasMore: false }, { items: requests, hasMore: true }]), ['1', '2', '3'], '아직 오지 않은 자료 요청이 9시간짜리 통보보다 급할 수 있다');
  assert.deepEqual(ids([{ items: [...notices].reverse(), hasMore: false }, { items: [...requests].reverse(), hasMore: false }], 'LATEST'), ['4', '3', '2', '1']);
});

test('SCR-032 ⑦ 목록 줄은 한국어 종류와 KST 기한을 적고, 끝난 건은 급하다고 하지 않는다', async () => {
  const { rowOf } = await import('./compliance-list.ts');
  const later = AT_MS + 90 * HOUR;
  const open = rowOf('requests', notice(), later);
  assert.deepEqual([open.id, open.isUrgent], [`N:${notice().noticeId}`, true]);
  assert.match(open.detail, /게시물 통보 · 신고기관 · 11\/24\(화\) 01:00 KST까지 · 기한이 지났습니다/);
  assert.equal(rowOf('requests', notice({ status: 'TAKEN_DOWN' }), later).isUrgent, false);
  const row = rowOf('incidents', incident(), AT_MS);
  assert.match(row.title, /^침해사고/);
  assert.equal(row.status, '해당 판단 중');
  assert.match(row.detail, /침해사고 신고\(24시간\)/);
  // 요약만 받는 역할의 응답에는 판단·의무 칸이 없다
  const summary = rowOf('incidents', { view: 'SUMMARY', incidentId: 'i', kind: 'INTRUSION', status: 'OPEN', nextDueAt: AT }, later);
  assert.deepEqual([summary.status, summary.detail], ['진행 중', '바로 해야 할 신고·통지가 있습니다']);
});

test('SCR-032 ⑧ 등록 칸의 시각은 기기 시간대와 상관없이 KST로 읽고, 대상자 종류·기간·메모를 함께 보낸다', async () => {
  const { dataRequestDraftOf, noticeDraftOf } = await import('./register-draft.ts');
  const draft = dataRequestDraftOf(
    { receivedAt: '2026-12-20T10:00', periodFrom: '2026-12-01T00:00', note: ' 전화 확인 ', 'subjects:ACCOUNT_ID': 'acc-1\n\nacc-2', 'subjects:PHONE': '01000000000', 'subjects:EMAIL': '끄고 남은 글' },
    { 'subjects:PHONE': true },
  );
  assert.equal(draft.receivedAt, '2026-12-20T01:00:00.000Z');
  assert.equal(draft.periodFrom, '2026-11-30T15:00:00.000Z');
  assert.equal('periodTo' in draft, false);
  assert.equal(draft.note, '전화 확인');
  assert.deepEqual(draft.subjects, [{ kind: 'ACCOUNT_ID', value: 'acc-1' }, { kind: 'ACCOUNT_ID', value: 'acc-2' }, { kind: 'PHONE', value: '01000000000' }]);
  assert.deepEqual(noticeDraftOf({ reviewIds: 'r-1, r-1 r-2' }).reviewIds, ['r-1', 'r-2']);
});

test('SCR-032 ⑨ 내려받은 제출 파일은 서버가 적은 SHA-256과 같을 때만 저장하고, 브라우저가 뗀 BOM을 되돌린다', async () => {
  const { documentFileName, originalFileOf } = await import('./use-document-download.ts');
  const { createHash } = await import('node:crypto');
  const original = Buffer.from('\ufeff"예매번호"\r\n"M1"\r\n', 'utf8');
  const sha256 = createHash('sha256').update(original).digest('hex');
  const received = await new Response(original, { headers: { 'content-type': 'text/csv' } }).text();
  const file = await originalFileOf(received, { mediaType: 'text/csv', sha256 });
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), original);
  assert.equal(await originalFileOf('다른 내용', { mediaType: 'text/csv', sha256 }), null);
  const pdf = new Blob(['%PDF-1.7']);
  assert.equal(await originalFileOf(pdf, { mediaType: 'application/pdf', sha256: '' }), pdf);
  assert.equal(documentFileName({ label: '제출 파일', uploadedAt: AT, mediaType: 'text/csv' }), '제출 파일_20261123.csv');
});

test('F-03-7 T9 FR-063-3 통지 문안은 제목 말머리 [피켓]과 필수 칸이 있고, 신고 기록은 의무·기관·시각·요약이 필요하다', async () => {
  const { validateFilingDraft } = await load();
  const { blankCount, USER_NOTICE_LABELS, userNoticeBody, userNoticeKindOf, userNoticeRequired, userNoticeTitle } = await import('./user-notice-copy.ts');
  assert.deepEqual(Object.keys(USER_NOTICE_LABELS), ['A', 'A2', 'A3', 'B']);
  for (const kind of Object.keys(USER_NOTICE_LABELS)) {
    assert.ok(userNoticeTitle(kind).startsWith('[피켓]'), `${kind} 제목`);
    assert.ok(userNoticeRequired(kind).length > 0, `${kind} 필수 칸`);
    assert.ok(blankCount(userNoticeBody(kind, { awareAt: AT })) > 0, `${kind} 빈칸`);
  }
  assert.ok(userNoticeBody('A', { awareAt: AT }).includes('11/23(월) 20:00 KST에 확인했습니다'), '인지 시각은 사고 기록에서 채운다');
  assert.equal(blankCount('[담당 부서] · [번호]') - blankCount('운영팀 · [번호]'), 1);
  assert.deepEqual(['INTRUSION', 'PERSONAL_DATA', 'PERSONAL_DATA_POSSIBLE'].map(userNoticeKindOf), ['B', 'A', 'A2']);
  const ok = { duty: 'KISA_REPORT_24H', channel: '과학기술정보통신부', doneAt: AT, summary: '신고했습니다' };
  assert.equal(validateFilingDraft(ok), null);
  assert.match(validateFilingDraft({ ...ok, duty: 'OTHER' }), /의무/);
  assert.match(validateFilingDraft({ ...ok, channel: ' ' }), /기관|방법/);
});

test('F-03-7 T10 FR-064-1 접속기록 점검은 commander만 보고, 본인 기록은 운영에서 막고 데모에서만 자기 점검(시연)으로 연다', async () => {
  const { actionAvailability, validateFindingResolution } = await load();
  const finding = { findingId: 'f'.repeat(36), self: true, state: 'OPEN' };
  const op = actionAvailability({ role: 'operator', tab: 'access-reviews', layout: 'desktop', view: 'FULL', detail: finding, demo: false });
  assert.equal(op.resolveFinding.enabled, false);
  assert.equal(op.completeReview.enabled, false);
  const self = actionAvailability({ role: 'commander', tab: 'access-reviews', layout: 'desktop', view: 'FULL', detail: finding, demo: false });
  assert.equal(self.selfResolve.enabled, false);
  assert.match(self.selfResolve.reason, /다른 commander/);
  const demo = actionAvailability({ role: 'commander', tab: 'access-reviews', layout: 'desktop', view: 'FULL', detail: finding, demo: true });
  assert.equal(demo.selfResolve.enabled, true);
  assert.equal(validateFindingResolution({ reason: '본인 조회', action: 'NONE' }), null);
  assert.match(validateFindingResolution({ reason: '', action: 'NONE' }), /사유/);
  assert.match(validateFindingResolution({ reason: '사유', action: 'ETC' }), /사후조치/);
});

test('F-03-7 T11 ASVS-8.1.2-1 SUMMARY 응답이면 대상자·문서·파일 칸이 없고, viewer는 통보·자료 요청을 부르지 않는다', async () => {
  const { listViewOf, actionAvailability, visibleFields } = await load();
  assert.equal(listViewOf({ view: 'SUMMARY' }), 'SUMMARY');
  assert.equal(listViewOf({}), 'UNKNOWN');
  const summary = visibleFields(notice({ view: 'SUMMARY', receivedAt: undefined, reviewIds: undefined, documents: undefined }));
  assert.deepEqual(summary, ['noticeId', 'requester', 'agencyName', 'dueAt', 'status']);
  const reqSummary = visibleFields(dataRequest({ view: 'SUMMARY', subjects: undefined, extraction: undefined, documents: undefined, submission: undefined }));
  assert.deepEqual(reqSummary, ['requestId', 'requester', 'agencyName', 'kind', 'dueAt', 'status']);
  for (const role of ['viewer', 'cs_agent']) {
    const v = actionAvailability({ role, tab: 'requests', layout: 'desktop', view: 'SUMMARY', detail: notice({ view: 'SUMMARY' }) });
    assert.equal(v.register.enabled, false);
    assert.equal(v.takedown.enabled, false);
  }
  const cs = actionAvailability({ role: 'cs_agent', tab: 'requests', layout: 'desktop', view: 'SUMMARY', detail: dataRequest({ view: 'SUMMARY' }) });
  assert.equal(cs.approve.enabled, false);
  assert.equal(cs.extract.enabled, false);
});

test('F-03-7 T11 ASVS-8.1.2-2 요청자 본인은 승인할 수 없고, 승인 대기·제출 대기 상태가 아니면 막는다', async () => {
  const { actionAvailability } = await load();
  const self = actionAvailability({ role: 'commander', tab: 'requests', layout: 'desktop', view: 'FULL', detail: dataRequest({ extraction: { ...dataRequest().extraction, requestedBySelf: true } }) });
  assert.equal(self.approve.enabled, false);
  assert.match(self.approve.reason, /요청한 분|본인/);
  const commander = actionAvailability({ role: 'commander', tab: 'requests', layout: 'desktop', view: 'FULL', detail: dataRequest() });
  assert.equal(commander.approve.enabled, true);
  assert.equal(commander.reject.enabled, true);
  const approved = actionAvailability({ role: 'commander', tab: 'requests', layout: 'desktop', view: 'FULL', detail: dataRequest({ status: 'APPROVED', extraction: null }) });
  assert.equal(approved.approve.enabled, false);
  assert.equal(approved.submit.enabled, false);
});

test('F-03-7 T12 ASVS-3.3.4-1 추출 요청·승인만 act AUTHORITY_DATA를 쓰고, 다른 법정 조치 쓰기는 재인증을 요구하지 않는다', async () => {
  const { reauthActOf, COMPLIANCE_ACTIONS } = await load();
  assert.equal(reauthActOf('extract'), 'AUTHORITY_DATA');
  assert.equal(reauthActOf('approve'), 'AUTHORITY_DATA');
  for (const action of COMPLIANCE_ACTIONS.filter((a) => a !== 'extract' && a !== 'approve')) assert.equal(reauthActOf(action), null, action);
});

/** 운영 화면을 이루는 파일 전부(디자인 보드와 시험은 뺀다) */
const SCREEN_FILES = () =>
  ['../ui/', '../ui/connected/', '../model/'].flatMap((dir) =>
    readdirSync(new URL(dir, import.meta.url))
      .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('board-'))
      .map((f) => new URL(`${dir}${f}`, import.meta.url)),
  );

test('F-03-7 T13 ASVS-14.2.1-2 법정 조치 화면 주소에는 tab·state·경로 ID만 싣고 대상자·사유·해시를 싣지 않는다', () => {
  const page = SCREEN_FILES().map((f) => readFileSync(f, 'utf8')).join('\n');
  for (const bad of ["set('subject'", "set('reason'", "set('sha'", "set('q'", "set('token'", 'X-Reauth-Token=']) assert.equal(page.includes(bad), false, bad);
});

test('F-03-7 T14 ASVS-1.2.1-3 법정 조치 화면 파일에는 dangerouslySetInnerHTML이 없다', () => {
  const files = SCREEN_FILES();
  for (const name of ['ConnectedPage.tsx', 'NoticePanel.tsx', 'DataRequestPanel.tsx', 'IncidentPanel.tsx', 'AccessReviewPanel.tsx']) assert.ok(files.some((f) => f.pathname.endsWith(`/${name}`)), name);
  for (const f of files) {
    assert.equal(readFileSync(f, 'utf8').includes('dangerouslySetInnerHTML'), false, f.pathname);
  }
});

// LCH-160 잔여 2026-12-03(ADR-0400 결정 5~7): 조치 결과서(TAKEDOWN_REPORT) 다시 만들기의 막힘과 문서 종류 이름.
// 정본: openapi createOpsComplianceNoticeActionReport(operator·commander, OPEN 통보는 409), ComplianceDocument.kind 설명(공문 원본·법원 허가서·제출 파일·조치 결과서),
// d5 §7.5(휴대폰은 조회만). 막힘 이유 글은 계획 F-07-11 '잔여 — 콘솔 조치 결과서'의 [가정]이다.
test('C-T16 ⑩ 결과서 다시 만들기는 operator·commander의 FULL 보기에서 차단·철회한 통보만 켜고, OPEN·휴대폰·조회 역할은 이유와 함께 막는다', async () => {
  const { actionAvailability, COMPLIANCE_ACTIONS } = await load();
  assert.ok(COMPLIANCE_ACTIONS.includes('regenerateReport'));
  for (const role of ['operator', 'commander']) {
    for (const status of ['TAKEN_DOWN', 'WITHDRAWN']) {
      const a = actionAvailability({ role, tab: 'requests', layout: 'desktop', view: 'FULL', detail: notice({ status }) });
      assert.deepEqual(a.regenerateReport, { enabled: true }, `${role} ${status}`);
    }
  }
  const open = actionAvailability({ role: 'operator', tab: 'requests', layout: 'desktop', view: 'FULL', detail: notice({ status: 'OPEN' }) });
  assert.deepEqual(open.regenerateReport, { enabled: false, reason: '노출을 차단한 뒤에 결과서를 만들 수 있습니다' });
  const phone = actionAvailability({ role: 'commander', tab: 'requests', layout: 'phone', view: 'FULL', detail: notice({ status: 'TAKEN_DOWN' }) });
  assert.deepEqual(phone.regenerateReport, { enabled: false, reason: '등록과 집행은 태블릿이나 데스크톱에서 합니다' });
  const cs = actionAvailability({ role: 'cs_agent', tab: 'requests', layout: 'desktop', view: 'SUMMARY', detail: notice({ view: 'SUMMARY', status: 'TAKEN_DOWN' }) });
  assert.deepEqual(cs.regenerateReport, { enabled: false, reason: '조치 결과서는 operator 이상이 다시 만듭니다' });
});

test('C-T16 ⑩ 통보 문서 줄은 종류 이름(공문 원본·조치 결과서)·검사 결과·만든 때를 옮기고 ID 없는 줄은 버린다', async () => {
  const { documentRows } = await load();
  const rows = documentRows([
    { documentId: 'd-1', kind: 'OFFICIAL_LETTER', mediaType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64), scanStatus: 'CLEAN', uploadedAt: AT },
    { documentId: 'd-2', kind: 'TAKEDOWN_REPORT', mediaType: 'text/csv', sizeBytes: 20, sha256: 'b'.repeat(64), scanStatus: 'CLEAN', uploadedAt: '2026-11-23T12:00:00.000Z' },
    { kind: 'TAKEDOWN_REPORT', scanStatus: 'CLEAN' },
    { documentId: 'd-3', kind: 'SOMETHING_NEW', scanStatus: 'PENDING' },
  ]);
  assert.deepEqual(rows.map(({ mediaType, sizeBytes, sha256, ...row }) => row), [
    { documentId: 'd-1', kind: 'OFFICIAL_LETTER', label: '공문 원본', scan: '위협 없음', uploadedAt: AT, isClean: true },
    { documentId: 'd-2', kind: 'TAKEDOWN_REPORT', label: '조치 결과서', scan: '위협 없음', uploadedAt: '2026-11-23T12:00:00.000Z', isClean: true },
    { documentId: 'd-3', kind: 'SOMETHING_NEW', label: '문서', scan: '검사 중', uploadedAt: '', isClean: false },
  ]);
  assert.deepEqual(documentRows(undefined), []);
});

// F-06-5 OPS-275 잔여 2026-12-03(ADR-0405 결정 3): 이상 건 근거는 commander만 읽는다(openapi getOpsComplianceAccessFindingEvidence x-peaket-roles [commander]).
// 조회라 휴대폰도 막지 않는다(d5 §7.5 휴대폰은 조회만). 이유 글은 계획 F-06-5 '잔여 — 콘솔 이상 건 근거'의 [가정]이다.
test('OPS-275 ㉒ 이상 건 근거 보기는 commander만 켜고(휴대폰 포함) 그 밖 역할은 이유와 함께 막는다', async () => {
  const { actionAvailability, COMPLIANCE_ACTIONS } = await load();
  assert.ok(COMPLIANCE_ACTIONS.includes('viewEvidence'));
  for (const layout of ['desktop', 'tablet', 'phone']) {
    assert.deepEqual(actionAvailability({ role: 'commander', tab: 'access-reviews', layout, view: 'FULL', detail: {} }).viewEvidence, { enabled: true }, layout);
  }
  for (const role of ['operator', 'viewer', 'cs_agent', 'cs_lead']) {
    assert.deepEqual(actionAvailability({ role, tab: 'access-reviews', layout: 'desktop', view: 'FULL', detail: {} }).viewEvidence, { enabled: false, reason: '이상 건 근거는 commander만 봅니다' }, role);
  }
});

test('FR-033 FR-034 통보·자료 요청 상태 거르기는 고른 상태를 가진 목록만 부르고, 보내는 값은 계약의 상태뿐이다', async () => {
  const { requestListPlan, REQUEST_FILTER_GROUPS, TODO_FILTER } = await load();
  assert.deepEqual(requestListPlan(''), { notices: [], dataRequests: [] }, '전체는 두 목록을 거르지 않고 부른다');
  assert.deepEqual(requestListPlan(TODO_FILTER), { notices: ['OPEN'], dataRequests: ['RECEIVED', 'PENDING_APPROVAL', 'APPROVED', 'EXTRACTED'] });
  assert.deepEqual(requestListPlan('N:OPEN'), { notices: ['OPEN'], dataRequests: null });
  assert.deepEqual(requestListPlan('D:PENDING_APPROVAL'), { notices: null, dataRequests: ['PENDING_APPROVAL'] });
  assert.deepEqual(requestListPlan('D:OPEN'), { notices: [], dataRequests: [] }, '없는 짝은 서버에 보내지 않는다');
  const openapi = readFileSync(new URL('../../../../../../docs/api/openapi.yaml', import.meta.url), 'utf8');
  const enumOf = (op) => {
    const at = openapi.indexOf(`operationId: ${op},`);
    return /name: status[\s\S]*?enum: \[([^\]]+)\]/.exec(openapi.slice(at))[1].split(',').map((v) => v.trim()).sort();
  };
  for (const [op, sent] of [['listOpsComplianceNotices', requestListPlan(TODO_FILTER).notices], ['listOpsComplianceDataRequests', requestListPlan(TODO_FILTER).dataRequests]]) assert.ok(sent.every((v) => enumOf(op).includes(v)), op);
  for (const [i, op, prefix] of [[0, 'listOpsComplianceNotices', 'N:'], [1, 'listOpsComplianceDataRequests', 'D:']]) {
    assert.deepEqual(REQUEST_FILTER_GROUPS[i].options.map((o) => o.value.slice(prefix.length)).sort(), enumOf(op), op);
  }
});

test('FR-033 건 상태는 한국어 이름으로 보이고 같은 OPEN도 통보와 보안 사고에서 다르게 읽는다', async () => {
  const { complianceStatusLabel } = await load();
  assert.equal(complianceStatusLabel('notice', 'OPEN'), '처리 중');
  assert.equal(complianceStatusLabel('incident', 'OPEN'), '진행 중');
  assert.equal(complianceStatusLabel('data', 'REFUSED'), '제공하지 않음');
  assert.equal(complianceStatusLabel('data', ''), '—');
});
