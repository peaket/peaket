// ops DB: 법정 조치·보안 사고·접속기록 점검, 부정 거래 조사, 봇 표본 검토.
// 배경 작업:
// - 자료 요청의 APPROVED는 '증거 묶음을 기다림'(fileSource EVIDENCE_BUNDLE)으로 둔다. 다시 뽑기 작업(5분)이 집지 않는다.
// - 열린 부정 거래 사건의 계정은 소명을 요청하기 전(NOT_REQUESTED)으로 둔다. 소명을 요청한 사건은 1분 작업이 core로 사본을 보내 팬 알림을 만든다.
//   그래서 '소명 대기'와 '이의 접수' 단계의 사건은 넣지 않았다. 닫힌 사건은 닫은 지 하루가 넘게 둔다.
// - 보전 표시(retention_hold)는 넣지 않는다. 주문·표 쪽에 짝이 있어야 하고, 짝이 없으면 1분 작업이 세 서비스에 다시 보낸다.
import { DAY, HOUR, MIN, array, bytes, iso, json, pick, sha256Hex, table, uid } from './lib.mjs';
import { REVIEWS, reviewIdOf } from './core.mjs';
import { approvalId } from './ops-cases.mjs';

const YEARS = 365 * DAY;

function complianceTables(w) {
  const { minho, sujin, second } = w.staff;
  const notice = (key, agency, requester, deadline, hoursAgo, reviews, summary, status = 'OPEN', after = 6) => {
    const at = w.now - hoursAgo * HOUR;
    return {
      row: { id: uid('takedown', key), requested_by: minho, idempotency_key: uid('takedown-key', key), request_hash: sha256Hex(`takedown:${key}`), requester, agency_name: agency, received_at: iso(at), deadline, due_at: iso(at + (deadline === 'H10' ? 10 : 24) * HOUR), review_ids: json(reviews.map(reviewIdOf)), summary, status, taken_down_at: status === 'TAKEN_DOWN' ? iso(at + after * HOUR) : null, withdrawn_at: status === 'WITHDRAWN' ? iso(at + after * HOUR) : null, created_at: iso(at + 5 * MIN), updated_at: iso(status === 'OPEN' ? at + 5 * MIN : at + after * HOUR) },
      action: status === 'OPEN' ? null : { id: uid('takedown-action', key), notice_id: uid('takedown', key), action: status === 'TAKEN_DOWN' ? 'TAKEDOWN' : 'WITHDRAWAL', idempotency_key: uid('takedown-action-key', key), request_hash: bytes(sha256Hex(`takedown-action:${key}`)), reason: status === 'TAKEN_DOWN' ? '통보에 적힌 글을 모두 확인하고 가렸습니다' : '기관이 통보를 거둬들였다고 공문으로 알려 왔습니다', actor_ref: minho, created_at: iso(at + after * HOUR) },
    };
  };
  const notices = [
    notice('n1', '방송통신심의위원회(예시)', 'AGENCY', 'H24', 3, ['r4'], '허락 없이 찍은 관객 사진이 있는 후기를 가려 달라는 통보입니다.'),
    notice('n2', '예시경찰서 사이버수사팀', 'POLICE', 'H10', 8.5, ['r3'], '웃돈 거래를 권하는 글입니다. 열 시간 안에 가려야 합니다.'),
    notice('n3', '예시시청 문화과', 'AGENCY', 'H24', 27, ['r7'], '출연자를 비하하는 글을 가려 달라는 통보입니다.'),
    notice('n4', '저작권보호원(예시)', 'AGENCY', 'H24', 70, ['r5'], '가사 전문을 옮겨 적은 글입니다.', 'TAKEN_DOWN', 5),
    notice('n5', '예시경찰서 사이버수사팀', 'POLICE', 'H10', 200, ['r3', 'r7'], '같은 사람이 여러 공연에 올린 글입니다.', 'TAKEN_DOWN', 9),
    notice('n6', '방송통신심의위원회(예시)', 'AGENCY', 'H24', 330, ['r2'], '착오로 보낸 통보입니다.', 'WITHDRAWN', 12),
  ];

  const checklist = (warrant) => json({ legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: warrant });
  const data = (key, o) => {
    const at = w.now - o.hoursAgo * HOUR;
    const scoped = o.extraction !== undefined;
    return {
      id: uid('data-request', key), requested_by: minho, idempotency_key: uid('data-request-key', key), request_hash: sha256Hex(`data-request:${key}`), requester: o.requester, agency_name: o.agency, kind: o.kind, received_at: iso(at), due_at: iso(w.now + o.dueHours * HOUR), legal_basis: o.basis, purpose: o.purpose,
      subjects: json(o.subjects), data_items: json(o.items), period_from: iso(w.now - 60 * DAY), period_to: iso(at), checklist: checklist(o.warrant ?? false), legal_basis_checked: true, note: o.note ?? '', status: o.status, refusal_reason: o.refusal ?? null,
      extraction_scope: scoped ? json({ dataItems: o.items, periodFromMs: w.now - 60 * DAY, periodToMs: at, reason: '요청서에 적힌 범위만 뽑습니다', requestedAtMs: at + 3 * HOUR, requesterRole: 'operator', ...o.extraction }) : null, extraction_requested_by: scoped ? minho : null,
      // 원래 승인 창은 하루다. 화면에서 승인 대기를 계속 볼 수 있게 더미만 길게 둔다
      approval_expires_at: scoped ? iso(w.now + 20 * DAY) : null, submission_sha256: o.submitted ? bytes(sha256Hex(`submission:${key}`)) : null, submitted_at: o.submitted ? iso(at + o.submitted * HOUR) : null, retain_until: o.submitted && o.kind !== 'REPORT' ? iso(at + (o.kind === 'CDR' ? 7 : 1) * YEARS) : null,
      version: { RECEIVED: 1, REFUSED: 2, PENDING_APPROVAL: 2, APPROVED: 3, EXTRACTED: 4, SUBMITTED: 5 }[o.status], created_at: iso(at), updated_at: iso(at + HOUR),
    };
  };
  const fan = (n) => ({ kind: 'ACCOUNT_ID', value: w.fans[n].id });
  const booking = (key) => ({ kind: 'ORDER_NUMBER', value: w.orders.find((o) => o.key === key).bookingNo });
  const WARRANT = '형사소송법 제215조 제2항 압수·수색·검증영장';
  const requests = [
    data('d1', { hoursAgo: 6, dueHours: 90, requester: 'AGENCY', agency: '예시세무서', kind: 'REPORT', basis: '국세기본법 제81조의18', purpose: '판매자의 매출 신고 내용을 확인하려는 요청입니다.', subjects: [booking('byeolmuri-fest-1')], items: ['BOOKINGS'], status: 'RECEIVED' }),
    data('d2', { hoursAgo: 40, dueHours: 5, requester: 'POLICE', agency: '예시경찰서 경제팀', kind: 'SUBSCRIBER', basis: WARRANT, purpose: '표 판매 사기 사건의 피의자를 확인하려는 요청입니다.', subjects: [fan(6), { kind: 'PHONE', value: '01000002099' }], items: ['SUBSCRIBER_INFO', 'BUYER_INFO'], status: 'PENDING_APPROVAL', warrant: true, extraction: {} }),
    data('d3', { hoursAgo: 60, dueHours: 40, requester: 'POLICE', agency: '예시지방검찰청', kind: 'CDR', basis: '통신비밀보호법 제13조', purpose: '자동 프로그램으로 표를 모은 사건의 접속 기록을 확인하려는 요청입니다.', subjects: [fan(6), fan(9)], items: ['ACCESS_LOGS'], status: 'APPROVED', warrant: true, extraction: { fileSource: 'EVIDENCE_BUNDLE' } }),
    data('d4', { hoursAgo: 90, dueHours: 20, requester: 'POLICE', agency: '예시경찰서 사이버수사팀', kind: 'SUBSCRIBER', basis: WARRANT, purpose: '중고 거래 사기 글을 쓴 사람을 확인하려는 요청입니다.', subjects: [{ kind: 'EMAIL', value: 'fan12@example.test' }], items: ['SUBSCRIBER_INFO'], status: 'EXTRACTED', warrant: true, extraction: { rowCounts: { SUBSCRIBER_INFO: 1 } } }),
    data('d5', { hoursAgo: 14 * 24, dueHours: -200, requester: 'AGENCY', agency: '한국소비자원(예시)', kind: 'REPORT', basis: '소비자기본법 제55조', purpose: '연기된 공연의 환불 분쟁을 조정하려는 요청입니다.', subjects: [booking('saebyeok-postpone-2')], items: ['BOOKINGS', 'POSTS'], status: 'SUBMITTED', extraction: { rowCounts: { BOOKINGS: 1, POSTS: 0 } }, submitted: 70 }),
    data('d6', { hoursAgo: 25 * 24, dueHours: -450, requester: 'POLICE', agency: '예시경찰서 사이버수사팀', kind: 'CDR', basis: '통신비밀보호법 제13조', purpose: '명의를 도용한 예매의 접속지를 확인하려는 요청입니다.', subjects: [fan(3)], items: ['ACCESS_LOGS'], status: 'SUBMITTED', warrant: true, extraction: { rowCounts: { ACCESS_LOGS: 214 } }, submitted: 90 }),
    data('d7', { hoursAgo: 9 * 24, dueHours: -60, requester: 'POLICE', agency: '예시경찰서 형사팀', kind: 'SUBSCRIBER', basis: '수사협조 공문', purpose: '목격자를 찾으려는 요청입니다.', subjects: [{ kind: 'PHONE', value: '01000002098' }], items: ['SUBSCRIBER_INFO'], status: 'REFUSED', refusal: '영장 없이 협조 공문만으로는 가입자 정보를 드릴 수 없습니다. 영장을 갖춰 다시 요청해 주세요.' }),
  ];
  const decision = (key, kind, decider, hoursAgo, reason) => ({ id: uid('data-decision', `${key}-${kind}`), request_id: uid('data-request', key), requester_id: minho, decider_id: decider, decision: kind, reason, decided_at: iso(w.now - hoursAgo * HOUR) });
  const decisions = [
    decision('d2', 'REJECTED_REVISE', sujin, 30, '대상 전화번호의 자릿수가 맞지 않습니다. 고쳐서 다시 올려 주세요.'), decision('d3', 'APPROVED', sujin, 50, '영장과 범위를 확인했습니다'), decision('d4', 'APPROVED', second, 80, '영장과 범위를 확인했습니다'),
    decision('d5', 'APPROVED', sujin, 13 * 24, '근거 법령을 확인했습니다'), decision('d6', 'APPROVED', sujin, 24 * 24, '허가서를 확인했습니다'),
  ];
  const ledger = ['d5', 'd6'].map((key) => {
    const r = requests.find((x) => x.id === uid('data-request', key));
    return { id: uid('ledger', key), request_id: r.id, submitted_at: r.submitted_at, recipient: r.agency_name, channel: key === 'd5' ? '기관 전자문서 시스템' : '방문 전달(봉인 매체)', file_sha256: r.submission_sha256, retain_until: r.retain_until, created_at: r.submitted_at };
  });

  const due = (at, hours) => (hours === null ? null : at + hours * HOUR);
  const DUTIES = { INTRUSION: [['KISA_REPORT_24H', 24], ['ADDITIONAL_24H', null], ['USER_NOTICE', 0], ['RELIEF_14D', null]], PERSONAL_DATA: [['SUBJECT_NOTICE_72H', 72], ['PIPC_REPORT_72H', 72]], PERSONAL_DATA_POSSIBLE: [['POSSIBILITY_NOTICE_72H', 72], ['NOT_LEAKED_NOTICE', null]] };
  const incidents = [];
  const filings = [];
  const incident = (key, kind, hoursAgo, o) => {
    const at = w.now - hoursAgo * HOUR;
    const duties = DUTIES[kind].map(([duty, hours]) => ({ duty, dueAtMs: due(at, hours) }));
    incidents.push({
      id: uid('incident', key), created_by: minho, idempotency_key: uid('incident-key', key), request_hash: sha256Hex(`incident:${key}`), kind, aware_at: iso(at), affected_count: o.affected ?? null, sensitive_or_unique: false, external_access: o.external ?? false, summary: o.summary, outage_started_at: o.outage ? iso(at - 30 * MIN) : null, outage_ended_at: o.outage ? iso(at + o.outage * MIN) : null,
      decision: o.decision ?? null, decision_reason: o.decision ? o.decisionReason : null, decided_by: o.decision ? sujin : null, decided_at: o.decision ? iso(at + 2 * HOUR) : null, decision_idempotency_key: o.decision ? uid('incident-decision', key) : null, decision_request_hash: o.decision ? sha256Hex(`incident-decision:${key}`) : null,
      status: o.closed ? 'CLOSED' : 'OPEN', closed_at: o.closed ? iso(at + o.closed * HOUR) : null, closure_idempotency_key: o.closed ? uid('incident-closure', key) : null, closure_request_hash: o.closed ? sha256Hex(`incident-closure:${key}`) : null, duties: json(duties), version: 1 + (o.decision ? 1 : 0) + (o.closed ? 1 : 0), created_at: iso(at + 10 * MIN), updated_at: iso(at + (o.closed ?? 2) * HOUR),
    });
    for (const [duty, hours, channel, summary] of o.filed ?? []) filings.push({ id: uid('filing', `${key}-${duty}`), incident_id: uid('incident', key), duty, due_at: duties.find((d) => d.duty === duty).dueAtMs === null ? null : iso(duties.find((d) => d.duty === duty).dueAtMs), channel, done_at: iso(at + hours * HOUR), summary, created_at: iso(at + hours * HOUR + MIN) });
  };
  incident('i1', 'INTRUSION', 14, { summary: '관리자 로그인 화면에 같은 비밀번호를 여러 계정에 넣어 보는 시도가 두 시간 동안 이어졌습니다. 성공한 로그인은 없습니다.', external: true, filed: [['USER_NOTICE', 3, '서비스 공지', '로그인 시도가 있었고 들어온 흔적은 없다고 알렸습니다']] });
  incident('i2', 'PERSONAL_DATA_POSSIBLE', 50, { summary: '파트너 직원의 노트북이 없어졌습니다. 명단 파일이 들어 있었을 수 있습니다.', affected: 24, decision: 'UNDECIDED', decisionReason: '노트북이 암호로 잠겨 있었는지 확인하고 있습니다' });
  incident('i3', 'PERSONAL_DATA', 9 * 24, { summary: '취소 안내 메일 한 통이 받는 사람 주소가 보이는 상태로 나갔습니다.', affected: 38, decision: 'APPLICABLE', decisionReason: '받는 사람 서른여덟 명의 메일 주소가 서로에게 보였습니다', filed: [['SUBJECT_NOTICE_72H', 20, '개별 메일', '무엇이 보였고 무엇을 했는지 한 사람씩 알렸습니다'], ['PIPC_REPORT_72H', 40, '개인정보 포털', '1천 명이 안 되지만 자진해서 신고했습니다']], closed: 72 });
  incident('i4', 'INTRUSION', 20 * 24, { summary: '결제 화면 주소로 요청이 몰려 7분 동안 느려졌습니다.', external: true, outage: 7, decision: 'NOT_APPLICABLE', decisionReason: '공연 예매가 몰린 정상 접속으로 확인했습니다', filed: [['USER_NOTICE', 1, '서비스 공지', '예매가 늦어진 까닭을 알렸습니다'], ['KISA_REPORT_24H', 10, '침해사고 신고 창구', '신고한 뒤 정상 접속이었다고 정정했습니다']], closed: 40 });

  return [
    table('takedown_notice', notices.map((n) => n.row)), table('takedown_notice_action', notices.flatMap((n) => (n.action ? [n.action] : []))), table('data_request', requests), table('data_request_approval', decisions), table('provision_ledger', ledger), table('security_incident', incidents), table('incident_filing', filings),
  ];
}

function accessReviewTables(w) {
  const month = (back) => {
    const [y, m] = w.today.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 - back, 1));
    return { period: d.toISOString().slice(0, 7), from: d.getTime() - 9 * HOUR, to: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 9 * HOUR };
  };
  const reviews = [2, 1, 0].map((back) => {
    const m = month(back);
    return { id: uid('access-review', `month-${back}`), period: m.period, window_from: iso(m.from), window_to: iso(m.to), reviewer: w.staff.sujin, due_at: iso(m.to + 10 * DAY), completed_at: back === 2 ? iso(Math.min(w.now - 5 * DAY, m.to + 6 * DAY)) : null, version: back === 2 ? 2 : 1, created_at: iso(m.from + DAY), updated_at: iso(back === 2 ? m.to + 6 * DAY : m.from + DAY) };
  });
  const partner = (key) => w.promoterOf.get(key).adminId;
  const specs = [
    ['f1', 0, 'BULK_DOWNLOAD', partner('byeolmuri'), 3, { count: 3, targets: 4_120, hours: [22, 23], nets: ['203.0.113.0/24'] }],
    ['f2', 0, 'OFF_HOURS', partner('hanbit'), 2, { count: 5, targets: 96, hours: [2, 3], nets: ['198.51.100.0/24'] }],
    ['f3', 0, 'REPEAT_DOWNLOAD', partner('dodam'), 1, { count: 6, targets: 60, hours: [14, 15, 16], nets: ['203.0.113.0/24'] }],
    ['f4', 1, 'OUTSIDE_IP', partner('sorimaru'), 34, { count: 2, targets: 12, hours: [11], nets: ['192.0.2.0/24'] }, 'REPORTED', '출장지 호텔에서 접속한 것으로 확인했습니다'],
    ['f5', 1, 'OUT_OF_SCOPE', w.staff.daeun, 36, { count: 4, targets: 4, hours: [10, 17], nets: ['203.0.113.0/24'] }],
    ['f6', 2, 'BULK_DOWNLOAD', partner('byeolmuri'), 66, { count: 1, targets: 2_400, hours: [15], nets: ['203.0.113.0/24'] }, 'NONE', '공연 당일 명단 준비로 확인했습니다'],
    ['f7', 2, 'INV_CASE_VOLUME', w.staff.jun, 63, { count: 31, targets: 31, hours: [9, 10, 11], nets: ['203.0.113.0/24'] }, 'NONE', '조사 사건이 몰린 주였습니다'],
  ];
  const findings = specs.map(([key, back, rule, subject, daysAgo, , action, reason]) => ({ id: uid('access-finding', key), review_id: uid('access-review', `month-${back}`), rule, subject_account_id: subject, detected_at: iso(w.now - daysAgo * DAY), reason: reason ?? null, action: action ?? null, closed_by: action ? w.staff.sujin : null, closed_at: action ? iso(w.now - (daysAgo - 1) * DAY) : null, version: action ? 2 : 1, created_at: iso(w.now - daysAgo * DAY), updated_at: iso(w.now - (action ? daysAgo - 1 : daysAgo) * DAY) }));
  const evidence = specs.map(([key, , rule, , daysAgo, e]) => ({ finding_id: uid('access-finding', key), rule, access_count: e.count, target_count_total: e.targets, first_occurred_at: iso(w.now - daysAgo * DAY - 3 * HOUR), last_occurred_at: iso(w.now - daysAgo * DAY), access_ids: array(Array.from({ length: Math.min(e.count, 5) }, (_, i) => uid('access', `finding-${key}-${i}`))), kst_hours: array(e.hours), source_networks: array(e.nets), updated_at: iso(w.now - daysAgo * DAY) }));
  return [table('access_review', reviews), table('access_finding', findings), table('access_finding_evidence', evidence, 'finding_id')];
}

function fraudTables(w) {
  const { jun, sujin } = w.staff;
  const past = w.eventOf.get('dalmuri');
  const future = w.eventOf.get('byeolmuri-fest');
  const clusters = [];
  const members = [];
  const cases = [];
  const history = [];
  const cluster = (key, event, band, accounts, signals, shared, hoursAgo, appeal = 'NOT_REQUESTED', extra = {}) => {
    const at = w.now - hoursAgo * HOUR;
    const id = uid('fraud-cluster', key);
    clusters.push({ id, event_id: event.id, generation: 3, rule_version: 'rules-2026-12', score_band: band, account_count: accounts.length, purchase_count: accounts.length * 2 + 3, limit_per_person: 4, shared_attributes: json(shared), signals: json(signals), snapshot_version: 1, created_at: iso(at) });
    accounts.forEach((n, i) => members.push({ cluster_id: id, account_id: w.fans[n].id, signals: json(signals.slice(0, 1 + (i % signals.length))), ticket_count: 1 + (i % 4), added_by: i === accounts.length - 1 && accounts.length > 3 ? 'INVESTIGATOR' : 'SYSTEM', appeal_result: appeal, appeal_due_at: appeal === 'NOT_REQUESTED' ? null : iso(at + 3 * DAY), ...(appeal === 'NOT_REQUESTED' ? {} : { appeal_requested_at: iso(at + 6 * HOUR), appeal_decided_at: iso(at + 4 * DAY), appeal_decided_by: jun, appeal_decision_reason: appeal === 'ACCEPTED' ? '함께 간 일행으로 확인했습니다' : '설명과 기록이 맞지 않습니다' }), ...extra }));
    return { id, at };
  };
  const fraudCase = (key, c, event, status, category, opinion, steps, extra = {}) => {
    const id = uid('fraud-case', key);
    const closed = extra.closedHours !== undefined ? w.now - extra.closedHours * HOUR : null;
    cases.push({ id, event_id: event.id, cluster_id: c.id, status, reason_category: category, assignee_id: jun, cancel_deadline_at: iso(event.startsAt - 26 * HOUR), appeal_due_at: extra.appealDue ? iso(c.at + 3 * DAY) : null, approval_id: extra.approval ?? null, investigator_opinion: opinion, outcome_label: extra.label ?? null, version: steps.length + 1, created_at: iso(c.at + HOUR), closed_at: closed === null ? null : iso(closed) });
    steps.forEach(([kind, hours, actor, note, detail], i) => history.push({ case_id: id, seq: i + 1, kind, actor_id: actor, note, detail: detail ? json(detail) : null, occurred_at: iso(c.at + hours * HOUR) }));
    return id;
  };

  const c1 = cluster('open-macro', future, 'HIGH', [20, 22, 23, 26, 27], ['SYNC_STEPS', 'TIMING_BASELINE', 'VELOCITY'], ['DEVICE', 'IP'], 30);
  fraudCase('open-macro', c1, future, 'INVESTIGATING', 'MACRO_BOT', '다섯 계정이 0.2초 간격으로 같은 순서의 화면을 지났습니다. 사람이 누른 것으로 보기 어렵습니다.', [['CASE_OPENED', 1, jun, '후보 묶음에서 사건을 열었습니다', { source: 'CLUSTER' }], ['MEMBER_ADDED', 5, jun, null, { accountId: w.fans[27].id, reason: '같은 기기에서 결제했습니다' }], ['NOTE_ADDED', 9, jun, '좌석을 고른 시각을 초 단위로 견줬습니다', null]]);
  const c2 = cluster('open-lending', future, 'MEDIUM', [29, 30, 31], ['LINK_GRAPH'], ['PAYMENT_METHOD'], 52);
  fraudCase('open-lending', c2, future, 'INVESTIGATING', 'ACCOUNT_LENDING', '카드 한 장으로 세 계정이 결제했습니다. 가족인지 확인이 필요합니다.', [['CASE_OPENED', 1, jun, '후보 묶음에서 사건을 열었습니다', { source: 'CLUSTER' }]]);
  const c3 = cluster('open-limit', future, 'HIGH', [9, 10, 14, 15], ['LINK_GRAPH', 'VELOCITY'], ['DEVICE', 'PAYMENT_METHOD'], 80);
  const accounts = [9, 10, 14].map((n) => w.fans[n].id);
  fraudCase('open-limit', c3, future, 'DECISION_PENDING', 'LIMIT_EVASION', '같은 기기와 결제 수단으로 1인 한도 네 장을 넘겨 열한 장을 샀습니다.', [['CASE_OPENED', 1, jun, '후보 묶음에서 사건을 열었습니다', { source: 'CLUSTER' }], ['ACTION_REQUESTED', 71, jun, '이용 제한 승인을 요청했습니다', { approvalId: approvalId('fraud-wait'), eventId: future.id, action: 'RESTRICT', accountIds: accounts, targets: [], restrictionEndsAt: iso(w.now + 30 * DAY), dueAt: iso(w.now + 12 * DAY) }]], { approval: approvalId('fraud-wait') });
  const c4 = cluster('actioned', past, 'HIGH', [6, 12, 17], ['BYPASS_TRACE', 'SYNC_STEPS'], ['DEVICE', 'ASN'], 21 * 24, 'REJECTED', { action_notified_at: iso(w.now - 18 * DAY) });
  fraudCase('actioned', c4, past, 'ACTIONED', 'QUEUE_BYPASS', '대기 순서를 건너뛴 요청 기록이 세 계정에서 똑같이 나왔습니다.', [['CASE_OPENED', 1, jun, '후보 묶음에서 사건을 열었습니다', { source: 'CLUSTER' }], ['APPEAL_REQUESTED', 6, jun, '세 계정에 소명을 요청했습니다', null], ['APPEAL_DECIDED', 40, jun, null, { accountId: w.fans[6].id, decision: 'REJECTED', reason: '설명과 기록이 맞지 않습니다' }], ['ACTION_REQUESTED', 48, jun, '이용 제한 승인을 요청했습니다', { approvalId: approvalId('fraud-done'), eventId: past.id, action: 'RESTRICT', accountIds: [6, 12, 17].map((n) => w.fans[n].id), targets: [], restrictionEndsAt: iso(w.now - 2 * DAY), dueAt: iso(w.now - 15 * DAY) }], ['ACTION_EXECUTED', 72, sujin, null, { approvalId: approvalId('fraud-done'), action: 'RESTRICT', results: [] }], ['CLOSED', 260, null, null, { reason: 'OBJECTION_WINDOW_PASSED' }]], { approval: approvalId('fraud-done'), appealDue: true, closedHours: 10 * 24, label: 'BOT' });
  const c5 = cluster('cleared', past, 'MEDIUM', [18, 19, 24], ['LINK_GRAPH'], ['IP'], 18 * 24, 'ACCEPTED');
  fraudCase('cleared', c5, past, 'CLEARED', 'LIMIT_EVASION', '같은 회사 직원들이 회사 네트워크에서 함께 예매했습니다.', [['CASE_OPENED', 1, jun, '후보 묶음에서 사건을 열었습니다', { source: 'CLUSTER' }], ['APPEAL_REQUESTED', 6, jun, '세 계정에 소명을 요청했습니다', null], ['CLEARED', 60, jun, null, { reason: 'ALL_APPEALS_ACCEPTED' }]], { appealDue: true, closedHours: 15 * 24, label: 'HUMAN' });
  const c6 = cluster('reversed', past, 'LOW', [28, 32], ['TIMING_BASELINE'], ['DEVICE'], 23 * 24, 'REJECTED', { objection_result: 'ACCEPTED', objection_received_at: iso(w.now - 17 * DAY), objection_decided_at: iso(w.now - 14 * DAY), objection_decided_by: sujin, objection_decision_reason: '화면 낭독기를 쓰는 관객이었습니다', action_notified_at: iso(w.now - 19 * DAY) });
  fraudCase('reversed', c6, past, 'REVERSED', 'CAPTCHA_BYPASS', '사람 확인 단계를 지나는 시간이 너무 고릅니다.', [['CASE_OPENED', 1, jun, '후보 묶음에서 사건을 열었습니다', { source: 'CLUSTER' }], ['APPEAL_REQUESTED', 6, jun, null, null], ['ACTION_EXECUTED', 90, sujin, null, { action: 'RESTRICT', results: [] }], ['OBJECTION_DECIDED', 216, sujin, null, { accountId: w.fans[28].id, decision: 'ACCEPTED', reason: '화면 낭독기를 쓰는 관객이었습니다' }]], { appealDue: true, closedHours: 14 * 24, label: 'HUMAN' });
  // 아직 사건이 아닌 후보 묶음
  cluster('candidate-1', future, 'HIGH', [21, 25], ['VELOCITY', 'POST_MATCH'], ['CONTACT'], 14);
  cluster('candidate-2', future, 'MEDIUM', [13, 16, 11], ['LINK_GRAPH', 'VELOCITY'], ['IP', 'DEVICE'], 14);
  cluster('candidate-3', future, 'LOW', [2, 3], ['TIMING_BASELINE'], ['ASN'], 14);
  cluster('candidate-4', past, 'LOW', [4, 5], ['LINK_GRAPH'], ['PAYMENT_METHOD'], 8 * 24);

  const snapshot = (event, version, hoursAgo, rows, prev) => ({ event_id: event.id, version, frozen_at: iso(w.now - hoursAgo * HOUR), inv_hash: bytes(sha256Hex(`snapshot:${event.key}:${version}`)), table_hashes: json(Object.fromEntries(['inv_request', 'inv_step', 'inv_behavior', 'inv_link'].map((t) => [t, sha256Hex(`snapshot:${event.key}:${version}:${t}`)]))), prev_hash: prev ? bytes(sha256Hex(`snapshot:${event.key}:${prev}`)) : null, row_counts: json({ inv_request: rows, inv_step: rows * 3, inv_behavior: rows, inv_link: Math.round(rows / 4) }), range_from: iso(event.openAt - HOUR), late: false, verify_status: 'OK', verified_at: iso(w.now - hoursAgo * HOUR + HOUR) });
  const run = (event, generation, attempt, trigger, status, hoursAgo, extra = {}) => ({ event_id: event.id, generation, attempt, trigger, snapshot_version: 1, rule_version: 'rules-2026-12', status, failure_reason: extra.failure ?? null, result_fingerprint: status === 'DONE' ? bytes(sha256Hex(`run:${event.key}:${generation}`)) : null, cluster_count: extra.count ?? null, started_at: iso(w.now - hoursAgo * HOUR), finished_at: iso(w.now - hoursAgo * HOUR + 4 * MIN) });
  const post = (key, event, source, site, hoursAgo, seats, matched) => ({ id: uid('external-post', key), event_id: event.id, url: `https://${site}.example.test/post/${1180 + Number(key.slice(1))}`, site, captured_at: iso(w.now - hoursAgo * HOUR), source, report_case_id: source === 'REPORT' ? uid('case', 'inquiry-q8') : null, claimed_seats: seats, posted_at: iso(w.now - (hoursAgo + 5) * HOUR), capture_key: `console-dummy/${key}.png`, capture_sha256: bytes(sha256Hex(`capture:${key}`)), scan_status: 'CLEAN', matched_ticket_ids: json(matched), registered_by: jun, created_at: iso(w.now - hoursAgo * HOUR) });
  const ticket = (key) => w.orders.find((o) => o.key === key).items[0].ticketId;
  return [
    table('fraud_snapshot', [snapshot(future, 1, 70, 3_120), snapshot(future, 2, 14, 4_480, 1), snapshot(past, 1, 24 * 24, 2_210)], ['event_id', 'version']),
    table('fraud_cluster_run', [run(future, 1, 1, 'SNAPSHOT', 'FAILED', 71, { failure: 'TIMEOUT' }), run(future, 1, 2, 'AUTO_RETRY', 'DONE', 70, { count: 4 }), run(future, 2, 1, 'SCHEDULED', 'DONE', 38, { count: 5 }), run(future, 3, 1, 'SCHEDULED', 'DONE', 14, { count: 6 }), run(past, 3, 1, 'SNAPSHOT', 'DONE', 24 * 24, { count: 4 })], ['event_id', 'generation', 'attempt']),
    table('fraud_cluster', clusters), table('fraud_cluster_member', members, ['cluster_id', 'account_id']), table('fraud_case', cases), table('fraud_case_event', history, ['case_id', 'seq']),
    table('external_post', [post('p1', future, 'REPORT', 'market', 26, 'A구역 1열 3번', [ticket('byeolmuri-fest-2')]), post('p2', future, 'MANUAL', 'cafe', 20, '스탠딩 앞쪽 두 장', []), post('p3', past, 'MANUAL', 'market', 11 * 24, 'B구역 2열', [ticket('dalmuri-9')])]),
  ];
}

function botReviewTables(w) {
  const event = w.eventOf.get('dalmuri');
  const batches = [];
  const samples = [];
  const judgements = [];
  const batch = (kind, target, population, count, judged) => {
    const id = uid('bot-batch', kind);
    const at = event.endsAt + 3 * HOUR;
    batches.push({ id, event_id: event.id, review_kind: kind, seed: sha256Hex(`bot-seed:${kind}`).slice(0, 32), target_count: target, population_count: population, retention_until: iso(at + 30 * DAY), r2_due_at: iso(w.now + 3 * DAY), created_at: iso(at) });
    for (let i = 0; i < count; i += 1) {
      const key = `${kind}-${i}`;
      const recorded = i < judged;
      const entry = event.openAt + (i * 37 + 5) * 1000;
      const evidence = [['CONFIRMED_SIGNAL', 'SHARED_DEVICE_OR_PAYMENT'], ['SHARED_DEVICE_OR_PAYMENT'], ['VERIFICATION_FAILED'], [], ['POST_LABEL', 'SHARED_DEVICE_OR_PAYMENT']][i % 5];
      const verdict = i % 6 === 0 ? 'BOT' : i % 11 === 5 ? 'UNDECIDED' : 'HUMAN';
      samples.push({ id: uid('bot-sample', key), batch_id: id, sample_ref: `세션 ${sha256Hex(`session:${key}`).slice(0, 8)}`, verdict_event_key: uid('bot-verdict', key), status: recorded ? 'RECORDED' : 'PENDING', risk_band: ['LOW', 'LOW', 'MEDIUM', 'HIGH'][i % 4], behavior_summary_band: ['NORMAL', 'FAST', 'NORMAL', 'REPEATED'][i % 4], timeline: json([{ step: 'ENTRY', atMs: entry }, { step: 'HOLD', atMs: entry + (20 + i * 3) * 1000 }, ...(i % 3 ? [{ step: 'PAYMENT', atMs: entry + (80 + i * 5) * 1000 }] : [])]), evidence_available: array(evidence), ordinal: i, review_batch: i % 4 === 3 ? 'SHADOW_CHALLENGED' : 'PASSED', applied_verdict: i % 4 === 3 ? 'CHALLENGE' : 'ALLOW', created_at: iso(at) });
      if (recorded) judgements.push({ sample_id: uid('bot-sample', key), verdict, evidence_kinds: array(evidence.length ? evidence : ['OTHER']), label_result: verdict === 'UNDECIDED' ? 'SKIPPED' : pick(['APPLIED', 'UNCHANGED'], key), recorded_at: iso(at + (i + 1) * HOUR) });
    }
  };
  batch('PASSED_SAMPLE', 200, 1_830, 60, 28);
  batch('HUMAN_BASELINE', 400, 1_830, 30, 12);
  return [table('bot_review_batch', batches), table('bot_review_sample', samples), table('bot_review_judgement', judgements, 'sample_id')];
}

export const opsSafetyTables = (w) => [...complianceTables(w), ...accessReviewTables(w), ...fraudTables(w), ...botReviewTables(w)];
