// ops DB: 공지 템플릿·파트너 공지·홈 구성·알림 템플릿, 경보 기록, 결정 기록, 시작 판정.
// 배경 작업:
// - 파트너 공지는 전달을 마친 것(DELIVERED)으로만 넣어 5초 작업이 메일을 보내지 않는다.
// - 알림 템플릿에 ACTIVE·SUBMITTED를 두지 않는다. 15분 정합 작업이 두 상태만 발송사에 물어보는데 로컬에는 발송사가 없어 경고가 되풀이된다.
// - 경보 기록은 두 건(SEV3)만 걸려 있고 나머지는 풀렸다. 로컬에는 Alertmanager가 없어 이 표를 고치는 작업이 없다.
import { DAY, HOUR, MIN, iso, json, sha256Hex, table, uid } from './lib.mjs';

/** docs/design/d5-screen-blueprint.md §7.16 '초기 대기실 공지 템플릿'의 초안 다섯과, 검토 중으로 둘 둘(이 둘은 이 파일이 지은 글이다) */
const NOTICES = [
  ['entry-delay', '입장 지연 안내', 'APPROVED', { ko: '접속이 많아 입장이 평소보다 늦어질 수 있습니다. 대기 순서는 그대로이며, 새로고침하지 않아도 자동으로 이어집니다.', en: 'Entry may be slower than usual due to high traffic. Your place in line is kept, and this page updates automatically.', ja: 'アクセスが集中しているため、入場が通常より遅れる場合があります。順番はそのままで、再読み込みしなくても自動で進みます。', zh: '由于访问人数较多，入场可能比平时慢。您的排队顺序不变，无需刷新页面，系统会自动继续。' }],
  ['pg-maintenance', '결제 지연 안내(결제 대행사 점검)', 'APPROVED', { ko: '결제 대행사 점검으로 결제가 잠시 늦어질 수 있습니다. 대기 순서는 그대로입니다.', en: 'Payments may be briefly delayed due to maintenance by our payment provider. Your place in line is kept.', ja: '決済代行会社のメンテナンスにより、決済が一時的に遅れる場合があります。順番はそのままです。', zh: '由于支付服务商进行系统维护，付款可能会暂时延迟。您的排队顺序不变。' }],
  ['payment-confirm-delay', '결제 확인 지연 안내', 'APPROVED', { ko: '결제 확인이 평소보다 늦어지고 있습니다. 결과는 확인되는 대로 보여 드리며, 중복 청구는 발생하지 않습니다.', en: "Payment confirmation is slower than usual. Your result will appear once confirmed, and you won't be charged twice.", ja: '決済の確認に通常より時間がかかっています。結果は確認でき次第表示し、二重に請求されることはありません。', zh: '付款确认比平时慢。确认后将立即显示结果，不会重复扣款。' }],
  ['admission-paused', '입장 일시정지 안내', 'APPROVED', { ko: '시스템을 확인하느라 입장을 잠시 멈췄습니다. 대기 순서는 그대로이며, 다시 시작되면 자동으로 이어집니다.', en: 'Entry is briefly paused while we check our systems. Your place in line is kept, and entry will resume automatically.', ja: 'システム確認のため、入場を一時停止しています。順番はそのままで、再開すると自動で進みます。', zh: '我们正在检查系统，入场暂时停止。您的排队顺序不变，恢复后将自动继续。' }],
  ['sale-paused', '판매 일시정지 안내', 'APPROVED', { ko: '확인할 일이 있어 판매를 잠시 멈췄습니다. 대기 순서는 그대로이고, 이미 접수된 결제는 그대로 처리됩니다.', en: 'Sales are briefly paused for a check. Your place in line is kept, and payments already received will go through.', ja: '確認のため、販売を一時停止しています。順番はそのままで、受付済みの決済はそのまま処理されます。', zh: '因需确认情况，销售暂时停止。您的排队顺序不变，已受理的付款将照常处理。' }],
  ['seat-map-slow', '좌석 배치도 지연 안내', 'IN_REVIEW', { ko: '좌석 배치도가 늦게 보일 수 있습니다. 잠시 기다리면 자동으로 나타나며, 고른 좌석은 그대로입니다.', en: 'The seat map may take longer to appear. Please wait a moment. Your selected seats are kept.', ja: '座席図の表示に時間がかかる場合があります。しばらくすると自動で表示され、選んだ座席はそのままです。', zh: '座位图可能显示较慢。请稍候，系统会自动显示，您选择的座位不变。' }],
  ['identity-delay', '본인확인 지연 안내', 'IN_REVIEW', { ko: '본인확인 문자가 평소보다 늦게 올 수 있습니다. 대기 순서는 그대로이니 문자를 기다려 주세요.', en: 'Verification messages may arrive later than usual. Your place in line is kept while you wait.', ja: '本人確認のメッセージが通常より遅れる場合があります。順番はそのままですので、しばらくお待ちください。' }],
];

function noticeTables(w) {
  const { minho, sujin } = w.staff;
  const used = { 'payment-confirm-delay': w.anchor - 5.6 * HOUR, 'sale-paused': w.anchor - 6 * DAY };
  const templates = NOTICES.map(([key, title, status, texts], i) => {
    const at = w.now - (30 - i * 2) * DAY;
    const approved = status === 'APPROVED';
    return { id: uid('notice-template', key), template_id: key, title, texts: json(texts), status, approved_by: approved ? sujin : null, approved_role: approved ? 'commander' : null, approved_at: approved ? iso(at + 2 * DAY) : null, last_used_at: used[key] ? iso(used[key]) : null, version: approved ? 2 : 1, created_by: minho, created_by_role: 'operator', idempotency_key: uid('notice-template-key', key), request_hash: sha256Hex(`notice:${key}`), created_at: iso(at), updated_at: iso(approved ? at + 2 * DAY : at) };
  });
  const approvals = NOTICES.filter((n) => n[2] === 'APPROVED').map(([key], i) => ({ id: uid('notice-approval', key), template_id: uid('notice-template', key), reviewed_version: 1, approved_version: 2, approved_by: sujin, approved_role: 'commander', approved_at: iso(w.now - (28 - i * 2) * DAY) }));
  const notice = (key, hoursAgo, event, phase, title, body, recipients, channels = ['CONSOLE_POPUP', 'EMAIL']) => ({ id: uid('partner-notice', key), target_kind: event ? 'EVENT' : 'ALL', event_id: event ? w.eventOf.get(event).id : null, phase, title, body, channels: json(channels), sent_by: minho, sent_by_role: 'operator', sent_at: iso(w.anchor - hoursAgo * HOUR), recipient_count: recipients, idempotency_key: uid('partner-notice-key', key), request_hash: sha256Hex(`partner-notice:${key}`), created_at: iso(w.anchor - hoursAgo * HOUR), delivery_status: 'DELIVERED' });
  const notices = [
    notice('n1', 5.7, null, 'OCCURRED', '결제 확인이 늦어지고 있습니다', '19시 10분부터 카드 결제 확인이 평소보다 늦습니다. 결제사와 함께 원인을 찾고 있으며, 접수된 결제는 사라지지 않습니다.', 8),
    notice('n2', 5.3, null, 'ONGOING', '결제 확인 지연: 입장 인원을 줄였습니다', '결제가 밀리지 않도록 새로 들어오는 인원을 잠시 줄였습니다. 대기 순서는 그대로입니다.', 8),
    notice('n3', 4.6, null, 'RESOLVED', '결제 확인이 정상으로 돌아왔습니다', '19시 58분부터 결제 확인 시간이 평소와 같습니다. 늦게 확인된 결제는 모두 예매로 이어졌습니다.', 8),
    notice('n4', 5 * 24, 'sorimaru-newyear', 'OCCURRED', '회차 취소에 따른 환불을 시작했습니다', '소리마루 신년 음악회의 환불을 시작했습니다. 관객 안내 문구는 바꾸지 말아 주세요.', 1, ['EMAIL']),
    notice('n5', 6 * 24, 'dalbit-folk', 'RESOLVED', '좌석 배치도가 다시 보입니다', '좌석 저장소를 다시 맞춘 뒤 판매를 열었습니다. 중복으로 팔린 좌석은 없습니다.', 1),
    notice('n6', 12 * 24, null, 'RESOLVED', '정기 점검을 마쳤습니다', '새벽 두 시부터 세 시까지 예정된 점검을 마쳤습니다. 정산 화면이 조금 빨라졌습니다.', 8, ['CONSOLE_POPUP']),
  ];
  return [table('notice_template', templates), table('notice_template_approval', approvals), table('partner_notice', notices)];
}

/** core의 홈 배너·테마와 똑같은 내용의 첫 판. 관제에서 한 번도 저장하지 않아 비어 있던 화면을 지금 홈과 맞춘다 */
function homeTable(w, refs) {
  const banners = refs.home.banners.map((b) => ({ bannerId: b.id, productionId: b.productionId, imageId: b.imageId, alt: b.alt, ...(b.title ? { title: b.title } : {}), ...(b.subtitle ? { subtitle: b.subtitle } : {}), displayFrom: b.from, displayUntil: b.until }));
  const themes = refs.home.themes.map((t) => ({ themeId: t.id, name: t.name, productionIds: t.productionIds, displayFrom: t.from, displayUntil: t.until }));
  return table('home_layout', [{ id: '00000000-0000-7000-8000-000000000001', version: 1, banners: json(banners), themes: json(themes), updated_by: w.staff.minho, updated_at: iso(w.now) }]);
}

/** 코드 카탈로그에 있는 알림톡 판마다 한 줄. 본문·해시는 카탈로그가 준다(손으로 적지 않는다) */
const TEMPLATE_STATES = {
  'BOOKING_CONFIRMED|ko|1': ['RETIRED', 60], 'BOOKING_CONFIRMED|ko|2': ['APPROVED', 9], 'BOOKING_CONFIRMED|en|1': ['READY', 7], 'BOOKING_CONFIRMED|ja|1': ['REJECTED', 12], 'BOOKING_CONFIRMED|zh|1': ['IN_REVIEW', 4],
  'EVENT_CANCELLATION_CONFIRMED|ko|1': ['DRAFT', 2], 'EVENT_CANCELLATION_CONFIRMED|en|1': ['DRAFT', 1], 'EVENT_CANCELLATION_CONFIRMED|ja|1': ['SUSPENDED', 30], 'EVENT_CANCELLATION_CONFIRMED|zh|1': ['IN_REVIEW', 3],
  'TICKET_EXCHANGED_TO_PAPER|ko|1': ['DRAFT', 1],
};
const TRAIL = {
  DRAFT: ['REGISTERED'], IN_REVIEW: ['REGISTERED', 'REVIEW_REQUESTED'], READY: ['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED'], APPROVED: ['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'SUBMITTED', 'PROVIDER_APPROVED'],
  REJECTED: ['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'SUBMITTED', 'PROVIDER_REJECTED'], RETIRED: ['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'SUBMITTED', 'PROVIDER_APPROVED', 'ACTIVATED', 'RETIRED'], SUSPENDED: ['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'SUBMITTED', 'PROVIDER_APPROVED', 'ACTIVATED', 'SUSPENDED'],
};
function templateTables(w, refs) {
  const { minho, sujin, jun } = w.staff;
  const actorOf = { REGISTERED: minho, REVIEW_REQUESTED: minho, REVIEW_APPROVED: jun, SUBMITTED: minho, ACTIVATED: sujin, RETIRED: sujin };
  const rows = [];
  const events = [];
  // 소유자가 화면에서 먼저 등록한 판은 건드리지 않는다
  for (const { def, code, hash } of refs.templates.filter((t) => !refs.existingTemplateCodes.has(t.code))) {
    const key = `${def.kind}|${def.locale}|${def.version}`;
    const state = TEMPLATE_STATES[key];
    if (!state) continue;
    const [status, daysAgo] = state;
    const trail = TRAIL[status];
    const at = (i) => w.now - daysAgo * DAY + i * 7 * HOUR;
    const when = (event) => (trail.includes(event) ? iso(at(trail.indexOf(event))) : null);
    const id = uid('notification-template', key);
    const sent = trail.includes('SUBMITTED');
    rows.push({
      id, kind: def.kind, locale: def.locale, version: def.version, status, template_code: code, channel_id: def.channelId, category_code: def.categoryCode, message_type: def.messageType, emphasize_type: def.emphasizeType, buttons: json(def.buttons), content_sha256: hash, git_sha: def.gitSha, body_snapshot: def.body, fallback_body_snapshot: def.fallbackBody,
      provider: sent ? 'solapi' : null, provider_template_id: sent ? `console-dummy-${def.kind}-${def.locale}-${def.version}` : null, provider_status: sent ? { REJECTED: 'REJECTED', SUSPENDED: 'SUSPENDED' }[status] ?? 'APPROVED' : null, reject_reason_code: status === 'REJECTED' ? 'VARIABLE_INVALID' : null, review_checklist_version: trail.includes('REVIEW_APPROVED') ? 'v1' : null,
      reviewed_by: trail.includes('REVIEW_APPROVED') ? jun : null, submitted_by: sent ? minho : null, activated_by: trail.includes('ACTIVATED') ? sujin : null, created_at: iso(at(0)), reviewed_at: when('REVIEW_APPROVED'), submitted_at: when('SUBMITTED'), provider_decided_at: when('PROVIDER_APPROVED') ?? when('PROVIDER_REJECTED'), activated_at: when('ACTIVATED'), retired_at: when('RETIRED'),
    });
    trail.forEach((event, i) => events.push({ id: uid('notification-template-event', `${key}-${event}`), template_id: id, event, actor_id: actorOf[event] ?? null, reason_code: event === 'PROVIDER_REJECTED' ? 'VARIABLE_INVALID' : null, note: event === 'PROVIDER_REJECTED' ? '변수 앞뒤의 글이 부족하다고 돌려보냈습니다' : event === 'SUSPENDED' ? '발송사가 오래 쓰지 않은 템플릿을 멈췄습니다' : event === 'RETIRED' ? '새 판으로 바꿨습니다' : null, content_sha256: hash, created_at: iso(at(i)) }));
  }
  return [table('notification_template', rows), table('notification_template_event', events)];
}

/**
 * 장애 이야기 셋. 명령(ops-chain.mjs)과 시각이 맞는다: 경보 → 명령 → 풀림.
 * payment: 약 여섯 시간 전 결제 확인 지연, bots: 이틀 전 자동 프로그램 급증, seats: 엿새 전 좌석 저장소 장애
 */
export const STORIES = Object.freeze({ payment: { event: 'byeolmuri-fest', hoursAgo: 6 }, bots: { event: 'byeolmuri-fest', hoursAgo: 50 }, seats: { event: 'dalbit-folk', hoursAgo: 146 } });
function alertTable(w) {
  const rows = [];
  const alert = (key, severity, kind, title, startMs, minutes, extra = {}) => {
    const alertId = sha256Hex(`alert:${key}`).slice(0, 16);
    rows.push({ id: uid('alert', key), alert_id: alertId, status: minutes === null ? 'FIRING' : 'RESOLVED', severity, kind, title, event_id: extra.event ? w.eventOf.get(extra.event).id : null, journey: extra.journey ?? null, dependency: extra.dependency ?? null, folded_under: extra.under ? sha256Hex(`alert:${extra.under}`).slice(0, 16) : null, starts_at: iso(startMs), ends_at: minutes === null ? null : iso(startMs + minutes * MIN), received_at: iso(startMs + 20_000) });
  };
  const at = (story, minute) => w.anchor - STORIES[story].hoursAgo * HOUR + minute * MIN;
  const p = STORIES.payment.event;
  alert('pay-latency', 'SEV2', 'cause', '결제사 승인 응답이 3초를 넘습니다', at('payment', 0), 52, { event: p, journey: 'payment_confirm', dependency: 'pg-portone' });
  alert('pay-slo', 'SEV1', 'slo', '결제 확인 성공률이 목표 아래로 떨어지고 있습니다', at('payment', 4), 44, { event: p, journey: 'payment_confirm' });
  alert('pay-unknown', 'SEV2', 'cause', '결과를 모르는 결제가 40건을 넘었습니다', at('payment', 6), 39, { event: p, journey: 'payment_confirm', under: 'pay-slo' });
  alert('pay-accept', 'SEV3', 'flow', '결제 접수 대기가 길어지고 있습니다', at('payment', 7), 30, { event: p, journey: 'payment_accept', under: 'pay-slo' });
  alert('pay-queue', 'SEV3', 'control', '입장 인원을 자동으로 줄였습니다', at('payment', 9), 40, { event: p, journey: 'queue_entry' });
  const b = STORIES.bots.event;
  alert('bot-surge', 'SEV2', 'security', '사람이 아닌 것으로 보이는 진입이 1분에 1,200건입니다', at('bots', 0), 64, { event: b, journey: 'queue_entry' });
  alert('bot-asn', 'SEV2', 'security', '한 통신망에서 진입의 38%가 들어옵니다', at('bots', 3), 41, { event: b, journey: 'queue_entry', under: 'bot-surge' });
  alert('bot-challenge', 'SEV3', 'security', '사람 확인 실패율이 평소의 다섯 배입니다', at('bots', 5), 55, { event: b, under: 'bot-surge' });
  alert('bot-hold', 'SEV3', 'flow', '좌석을 잡고 놓기를 되풀이하는 계정이 늘었습니다', at('bots', 12), 28, { event: b, journey: 'hold' });
  const s = STORIES.seats.event;
  alert('seat-store', 'SEV1', 'invariant', '좌석 저장소와 판매 기록이 어긋났습니다(3석)', at('seats', 0), 71, { event: s, journey: 'hold', dependency: 'redis-seat' });
  alert('seat-status', 'SEV2', 'cause', '좌석 상태 갱신이 30초 넘게 늦습니다', at('seats', 1), 62, { event: s, journey: 'seat_status', under: 'seat-store' });
  alert('seat-hold', 'SEV2', 'slo', '좌석 잡기 실패율이 8%입니다', at('seats', 2), 58, { event: s, journey: 'hold', under: 'seat-store' });
  alert('seat-rebuild', 'SEV3', 'change', '좌석 저장소를 다시 만들었습니다', at('seats', 34), 20, { event: s, dependency: 'redis-seat' });
  // 지난 2주의 작은 경보들
  const minor = [
    ['SEV3', 'hygiene', '지표 수집이 5분 동안 비었습니다', 20, 12], ['SEV2', 'cause', '알림 발송 대기열이 5분 넘게 밀렸습니다', 27, 33, { dependency: 'ses' }], ['SEV3', 'field', '스캐너 두 대가 변경분을 받지 못했습니다', 9 * 24 - 5, 18, { event: 'dalmuri' }], ['SEV2', 'field', '동문 검표 거절이 평소의 세 배입니다', 9 * 24 - 6, 25, { event: 'dalmuri' }],
    ['SEV3', 'control', '자동 조치를 12시간 넘게 멈춰 두었습니다', 80, 240], ['SEV3', 'legal', '기관 통보의 조치 기한이 두 시간 남았습니다', 5, 70], ['SEV2', 'slo', '공연 상세 응답 시간이 목표를 넘었습니다', 98, 14, { journey: 'detail' }], ['SEV3', 'change', '배포 뒤 오류 비율이 잠깐 올랐습니다', 122, 6],
    ['SEV3', 'hygiene', '인증서 만료가 21일 남았습니다', 200, 600], ['SEV2', 'cause', '데이터베이스 연결이 90%까지 찼습니다', 175, 9, { dependency: 'postgres-purchase' }], ['SEV3', 'flow', '대기 순번 갱신이 잠깐 느렸습니다', 230, 11, { journey: 'queue_state' }], ['SEV2', 'security', '관리자 로그인 실패가 몰렸습니다', 14, 47],
    ['SEV3', 'cause', '이미지 처리 대기가 길어졌습니다', 260, 35], ['SEV3', 'hygiene', '백업 확인이 하루 늦었습니다', 290, 400], ['SEV2', 'cause', '본인확인 회사 응답이 느립니다', 310, 22, { dependency: 'identity-provider' }],
  ];
  minor.forEach(([severity, kind, title, hoursAgo, minutes, extra], i) => alert(`minor-${i}`, severity, kind, title, w.now - hoursAgo * HOUR, minutes, extra));
  alert('open-disk', 'SEV3', 'hygiene', '분석 저장소 디스크를 72% 쓰고 있습니다', w.now - 31 * HOUR, null, { dependency: 'clickhouse' });
  alert('open-replica', 'SEV3', 'cause', '읽기 사본이 원본보다 6초 늦습니다', w.now - 95 * MIN, null, { dependency: 'postgres-core' });
  return table('ops_alert_record', rows);
}

function decisionTables(w) {
  // 규칙과 지표는 콘솔이 이름을 아는 지표 사전(data/models/metrics/metrics.yml)의 코드로 적는다
  const row = (key, event, rule, stage, kind, summary, decision, strength, metric, target, status, extra = {}) => ({ id: uid('decision', key), event_id: w.eventOf.get(event).id, trigger_rule: rule, trigger_stage: stage, kind, summary, decision, evidence_strength: strength, expected_effect: json({ metric, target, checkAfterEvents: extra.after ?? 2 }), revert_condition: extra.revert ?? null, ref: extra.ref ?? null, partner_response: extra.partner ?? null, status, check_result: extra.result ?? null, decided_by: extra.by ?? w.staff.minho, decided_at: iso(w.now - (extra.daysAgo ?? 3) * DAY), version: status === 'AWAITING_CHECK' ? 1 : 2 });
  const decisions = [
    row('d1', 'dalmuri', 'cs_count', 'R2', 'PARTNER_RECOMMENDATION', '서문보다 동문에 두 배가 몰려 입장 줄이 25분까지 길어졌고, 현장 문의가 31건 들어왔습니다.', '다음 공연부터 동문 검표기를 한 대 더 두고, 표에 서문 안내를 크게 적기를 권했습니다.', 'STRONG', 'cs_count', '<=10', 'AWAITING_CHECK', { partner: 'ACCEPTED', daysAgo: 7 }),
    row('d2', 'dalmuri', 'onsite_entry_rate', 'R2', 'SALES_POLICY', '산 표의 11%가 들어오지 않았습니다.', '공연 이틀 전에 양도 안내를 한 번 보내기로 했습니다.', 'MEDIUM', 'onsite_entry_rate', '>=0.93', 'AWAITING_CHECK', { daysAgo: 6 }),
    row('d3', 'dawn-three', 'stage_conversion', 'R1', 'PRODUCT', '결제 화면에서 떠난 비율이 같은 규모 공연의 1.6배였습니다.', '결제 수단을 고르는 칸을 화면 위로 올렸습니다.', 'MEDIUM', 'stage_conversion', '>=0.82', 'CHECKED', { result: 'MET', daysAgo: 18 }),
    row('d4', 'dawn-three', 'hold_expiry_rate', 'R1', 'OPERATING_DEFAULT', '잡은 좌석의 34%가 결제로 이어지지 않고 풀렸습니다.', '좌석을 잡아 두는 시간을 8분에서 7분으로 줄였습니다.', 'WEAK', 'hold_expiry_rate', '<=0.25', 'CHECKED', { result: 'NOT_MET', daysAgo: 17, revert: '결제를 마치지 못했다는 문의가 하루 다섯 건을 넘으면 되돌립니다' }),
    row('d5', 'hanbit-jazz', 'appeal_upheld_rate', 'R3', 'BOT_POLICY', '막힌 사람 가운데 9%가 실제 관객이었습니다.', '화면 낭독기를 쓰는 접속은 추가 확인 없이 지나가게 했습니다.', 'STRONG', 'appeal_upheld_rate', '<=0.03', 'CHECKED', { result: 'INCONCLUSIVE', daysAgo: 28, by: w.staff.sujin }),
    row('d6', 'byeolmuri-fest', 'demand_forecast_error', 'R0', 'TARGET', '오픈 첫 1분에 예측보다 2.1배가 들어왔습니다.', '다음 오픈부터 예측의 위쪽 값에 1.5배를 곱해 준비합니다.', 'MEDIUM', 'demand_forecast_error', '<=1.3', 'AWAITING_CHECK', { daysAgo: 11 }),
    row('d7', 'byeolmuri-fest', 'pg_latency_p99_ms', 'R1', 'OPERATING_DEFAULT', '결제사 응답이 3초를 넘으면 5분 안에 결과를 모르는 결제가 쌓였습니다.', '응답이 2초를 넘으면 입장 인원을 먼저 줄이기로 했습니다.', 'STRONG', 'pg_latency_p99_ms', '<=2000', 'AWAITING_CHECK', { daysAgo: 0.1, by: w.staff.sujin }),
    row('d8', 'hanbit-jazz', 'cs_count', 'R3', 'SALES_POLICY', '좌석 시야를 이유로 한 환불 요청이 여섯 건이었습니다.', '시야 제한석 표시를 의무로 하자는 제안을 거둬들였습니다. 공연장마다 기준이 달라 먼저 조사합니다.', 'WEAK', 'cs_count', '<=2', 'WITHDRAWN', { partner: 'DECLINED', daysAgo: 25 }),
  ];
  const judged = w.eventOf.get('byeolmuri-fest');
  const item = (key, group, status, extra = {}) => ({ key, group, status, ...extra });
  const items = (paymentOk) => [
    item('prewarm', 'required', 'not-in-env'), item('datastores', 'required', 'pass', { value: 1 }), item('payment-provider', 'required', paymentOk ? 'pass' : 'fail', { value: paymentOk ? 0.4 : 4.2, unit: 's' }), item('identity-providers', 'required', 'pass', { value: 1 }), item('cdn-limits', 'required', 'not-in-env'), item('synthetic', 'required', 'pass', { value: 1 }), item('oncall-test', 'required', 'pass', { value: 1 }),
    item('clock-offset', 'required', 'pass', { value: 12, unit: 'ms' }), item('credentials', 'required', 'pass', { value: 1 }), item('cross-region-backup', 'required', 'not-in-env'), item('deployments', 'required', 'pass', { value: 0 }), item('freeze-window', 'required', 'pass', { value: 1 }), item('managed-maintenance', 'required', 'not-in-env'), item('cdn-hit-ratio', 'recommended', 'not-in-env'), item('demand-forecast', 'recommended', 'fail'), item('pg-assignment', 'display', 'display-only'),
  ];
  const judgement = (n, ok, minutesBefore) => ({ id: uid('go-no-go', String(n)), event_id: judged.id, sequence: n, verdict: ok ? 'go' : 'no-go', failed_required: json(ok ? [] : ['payment-provider']), failed_recommended: json(['demand-forecast']), recommended_reasons: json({ 'demand-forecast': '같은 규모의 지난 공연이 적어 예측을 참고만 합니다' }), items: json(items(ok)), judged_by_ref: uid('judge', 'sujin'), judged_at: iso(judged.openAt - minutesBefore * MIN) });
  return [table('decision_record', decisions), table('ops_go_no_go_judgement', [judgement(1, false, 32), judgement(2, true, 14)])];
}

/** 관제의 기준 시각을 되찾는 데 쓰는 명령(결제 이야기의 대기실 안내)과, 이야기 시작에서 그 명령까지의 분 */
export const ANCHOR = Object.freeze({ command: 'pay-banner', minute: 14 });

export const opsNoticeTables = (w, refs) => [...noticeTables(w), homeTable(w, refs), ...templateTables(w, refs), alertTable(w), ...decisionTables(w)];
