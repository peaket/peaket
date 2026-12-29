// ticket DB: 표·입장 키·양도, 스캐너 기기·배치·준비 보고, 검표 기록과 이상 표시.
// 배경 작업:
// - 끝난 회차는 입장 마감(entry_close)을 core까지 알린 것으로 둬 마감 작업이 건을 다시 열지 않는다.
// - 이상 표시·미보고 스캐너는 CS 건을 연 것으로 둔다. 건은 ops.mjs가 같은 열쇠로 만든다.
// - 알림(transfer_notice·device_key_notice)과 outbox에는 쓰지 않는다. 수락 대기 양도의 기한은 멀리 둔다.
import { DAY, HOUR, MIN, between, bytes, iso, json, rand, sha256Hex, table, uid } from './lib.mjs';
import { cancellationsOf } from './purchase.mjs';

export const SCANNERS = Object.freeze(
  [
    ['별무리 검표기 1', 'byeolmuri', 'ACTIVE'], ['별무리 검표기 2', 'byeolmuri', 'ACTIVE'], ['별무리 검표기 3', 'byeolmuri', 'ACTIVE'], ['별무리 검표기 4', 'byeolmuri', 'ACTIVE'], ['별무리 검표기 5(재입장)', 'byeolmuri', 'ACTIVE'], ['별무리 예비기', 'byeolmuri', 'ACTIVE'],
    ['한빛 태블릿 A', 'hanbit', 'ACTIVE'], ['한빛 태블릿 B', 'hanbit', 'RETIRED'], ['소리마루 현장폰 1', 'sorimaru', 'ACTIVE'], ['소리마루 현장폰 2', 'sorimaru', 'REVOKED'], ['도담 검표기', 'dodam', 'ACTIVE'], ['달빛 검표기(분실)', 'dalbit', 'REVOKED'],
  ].map(([name, promoter, status], i) => ({ n: i + 1, id: uid('scanner', `scanner-${i + 1}`), name, promoter, status })),
);
const GATES = ['동문', '서문', '동문', '서문', '동문'];
export const flagId = (key) => uid('gate-flag', key);
/** 양도. status는 요청의 상태, 표는 주문 열쇠와 줄로 가리킨다 */
export const TRANSFERS = Object.freeze([
  { key: 't1', order: 'byeolmuri-fest-2', line: 1, to: 5, status: 'ACCEPTED', days: 6 },
  { key: 't2', order: 'byeolmuri-fest-10', line: 1, to: 8, status: 'OFFERED', days: 1 },
  { key: 't3', order: 'byeolmuri-fest-13', line: 1, to: 12, status: 'REJECTED', days: 4 },
  { key: 't4', order: 'byeolmuri-fest-14', line: 1, to: 15, status: 'EXPIRED', days: 9 },
  { key: 't5', order: 'byeolmuri-fest-15', line: 1, to: 9, status: 'WITHDRAWN', days: 3 },
  { key: 't6', order: 'byeolmuri-fest-18', line: 1, to: 20, status: 'ACCEPTED', days: 5 },
  { key: 't7', order: 'dodam-kids-2', line: 1, to: 11, status: 'ACCEPTED', days: 7 },
  { key: 't8', order: 'dalbit-folk-3', line: 1, to: 24, status: 'OFFERED', days: 2 },
  { key: 't9', order: 'dalmuri-13', line: 1, to: 2, status: 'ACCEPTED', days: 14 },
  { key: 't10', order: 'dalmuri-16', line: 1, to: 6, status: 'RECLAIMED', days: 13 },
]);
export const transferItem = (w, t) => {
  const order = w.orders.find((o) => o.key === t.order);
  return { order, item: order.items[t.line - 1], recipient: w.fans[t.to - 1] };
};

export function ticketTables(w) {
  const transferOf = new Map(TRANSFERS.map((t) => [transferItem(w, t).item.ticketId, t]));
  const cancelled = new Map(cancellationsOf(w).map((c) => [c.item.ticketId, c]));
  const sold = w.orders.filter((o) => o.sold);
  const rows = sold.flatMap((o) => o.items.map((x) => ({ o, x, transfer: transferOf.get(x.ticketId), cancel: cancelled.get(x.ticketId) })));
  const holderOf = (r) => (r.transfer?.status === 'ACCEPTED' ? transferItem(w, r.transfer).recipient : r.o.fan);
  const statusOf = (r) => {
    if (r.cancel) return r.cancel.status === 'REFUNDED' ? 'REFUNDED' : 'CANCEL_REQUESTED';
    return r.transfer?.status === 'OFFERED' ? 'TRANSFER_PENDING' : 'ACTIVE';
  };
  const tickets = rows.map((r) => ({
    id: r.x.ticketId, account_id: holderOf(r).id, payer_account_id: r.o.fan.id, order_id: r.o.id, event_id: r.o.event.id, seat_id: r.x.seatId, gate_zone: r.x.gate, status: statusOf(r), issue_generation: 1,
    qr_payload: `PEAKET1:${r.x.ticketId}`, key_hash: sha256Hex(`ticket-key:${r.x.ticketId}`), transfer_pending: r.transfer?.status === 'OFFERED', version: r.transfer || r.cancel ? 1 : 0, event_starts_at: iso(r.o.event.startsAt), created_at: iso(r.o.createdAt + 50_000), seat_label: r.x.label,
  }));
  const keyId = (id, n = 1) => sha256Hex(`key-id:${id}:${n}`).slice(0, 16);
  const keys = rows.flatMap((r) => {
    const at = r.o.createdAt + 2 * HOUR;
    const key = (n, account, reason, from, to) => ({ id: uid('device-key', `${r.x.ticketId}-${n}`), ticket_id: r.x.ticketId, key_id: bytes(keyId(r.x.ticketId, n)), public_key: bytes(`02${sha256Hex(`public:${r.x.ticketId}:${n}`)}`), reason, registered_at: iso(from), revoked_at: to === null ? null : iso(to), account_id: account.id });
    if (r.transfer?.status !== 'ACCEPTED') return [key(1, r.o.fan, 'ISSUE', at, r.cancel ? r.cancel.at : null)];
    const moved = Math.max(at + HOUR, w.now - r.transfer.days * DAY + HOUR);
    return [key(1, r.o.fan, 'ISSUE', at, moved), key(2, holderOf(r), 'TRANSFER', moved, null)];
  });
  const issues = sold.map((o) => ({ order_id: o.id, issue_generation: 1, event_id: o.event.id, payer_account_id: o.fan.id, fingerprint: sha256Hex(`issue:${o.key}`), created_at: iso(o.createdAt + 50_000) }));
  const cancellations = [...cancelled.values()].filter((c) => c.status === 'REFUNDED').map((c) => ({ cancellation_id: uid('ticket-cancellation', c.item.ticketId), ticket_id: c.item.ticketId, order_id: c.order.id, result: 'CANCELED', cancelled_at: iso(c.at), reason: c.byEvent ? 'EVENT_CANCELLED' : 'USER' }));
  const offers = TRANSFERS.map((t) => {
    const { order, item, recipient } = transferItem(w, t);
    const at = w.now - t.days * DAY;
    return {
      id: uid('transfer', t.key), ticket_id: item.ticketId, from_account_id: order.fan.id, to_account_id: recipient.id, status: t.status, withdraw_reason: t.status === 'WITHDRAWN' ? 'SENDER' : null, created_at: iso(at),
      expires_at: iso(t.status === 'OFFERED' ? order.event.startsAt - 2 * DAY : at + 3 * DAY), decided_at: t.status === 'OFFERED' ? null : iso(at + (t.status === 'EXPIRED' ? 3 * DAY : HOUR)),
    };
  });

  const past = w.eventOf.get('dalmuri');
  const future = w.eventOf.get('byeolmuri-fest');
  const devices = SCANNERS.map((s) => ({
    id: s.id, promoter_id: w.promoterOf.get(s.promoter).id, name: s.name, status: s.status, credential_type: 'DEVICE_KEY', credential_thumbprint: s.status === 'ACTIVE' ? bytes(sha256Hex(`thumb:${s.id}`)) : null, enrolled_by: w.staff.minho, enrolled_at: iso(w.now - (40 - s.n) * DAY),
    last_seen_at: s.promoter === 'byeolmuri' ? iso(past.endsAt + s.n * MIN) : s.n === 7 ? iso(w.now - 21 * DAY) : null, last_changes_at: null, revoked_at: s.status === 'REVOKED' ? iso(w.now - s.n * DAY) : null, revoke_reason: s.status === 'REVOKED' ? (s.n === 12 ? '분실 신고로 사용을 막았습니다' : '기기 교체') : null,
  }));
  const placed = (event, count) => SCANNERS.slice(0, count).map((s, i) => ({ event, s, gate: GATES[i], mode: i === 4 ? 'OUT' : 'IN' }));
  const placements = [...placed(past, 5), ...placed(future, 4)];
  const placementRows = placements.map((p) => ({ event_id: p.event.id, scanner_device_id: p.s.id, gate_zone: p.gate, mode: p.mode, set_by: p.event.promoter.adminId, set_at: iso(p.event === past ? past.startsAt - DAY : w.now - 2 * DAY), version: 1 }));
  const changes = placements.map((p, i) => ({ event_id: p.event.id, seq: (p.event === past ? i : i - 5) + 1, kind: 'PLACEMENT', payload: json({ v: 1, deviceId: p.s.id, gateZone: p.gate, mode: p.mode, version: 1 }), created_at: iso(p.event === past ? past.startsAt - DAY : w.now - 2 * DAY) }));
  const readiness = placements.map((p, i) => ({ event_id: p.event.id, scanner_device_id: p.s.id, package_seq: 5, clock_offset_ms: [12, -48, 310, 5, 2400, 20, -15, 90, 7][i], pending_uploads: i === 2 ? 3 : 0, reported_by: uid('staff', `staff-${(i % 5) + 1}`), reported_at: iso(p.event === past ? past.startsAt - 2 * HOUR : w.now - (i + 1) * HOUR) }));
  const reports = placed(past, 5).filter((_, i) => i !== 3).map((p, i) => ({ event_id: past.id, scanner_device_id: p.s.id, pending_uploads: 0, reported_at: iso(past.endsAt + (i + 5) * MIN) }));

  const scans = [];
  const scanLinks = [];
  const flags = [];
  const seqOf = new Map();
  const scan = (key, r, device, at, extra = {}) => {
    const n = (seqOf.get(device) ?? 0) + 1;
    seqOf.set(device, n);
    const s = SCANNERS[device];
    const row = {
      id: uid('scan', key), event_id: past.id, ticket_id: r.x.ticketId, scanner_device_id: s.id, scanner_session_id: uid('scanner-session', `${past.key}-${s.n}`), staff_account_id: uid('staff', `staff-${s.n}`), direction: 'IN', method: 'QR', result: 'PASS',
      gate_zone: GATES[device], key_id: bytes(keyId(r.x.ticketId)), qr_ts: iso(at - 4_000), scanned_at_device: iso(at), clock_offset_ms: 12, known_seq: 5, device_seq: n, received_at: iso(at + 2_000), ...extra,
    };
    scans.push(row);
    return row;
  };
  const entered = rows.filter((r) => r.o.event === past && !r.cancel);
  entered.forEach((r, i) => {
    if (i % 9 === 8) return; // 오지 않은 관객
    scan(`in-${r.x.ticketId}`, r, r.x.gate === '동문' ? (i % 4 < 2 ? 0 : 2) : i % 4 < 2 ? 1 : 3, past.entryOpensAt + between(`scan-${i}`, 2, 85) * MIN + Math.floor(rand(`scan-s-${i}`) * 59) * 1000);
  });
  const flag = (key, r, kind, status, extra = {}) => {
    const at = past.startsAt - 20 * MIN;
    const id = flagId(key);
    flags.push({ id, event_id: past.id, ticket_id: r.x.ticketId, kind, awareness: extra.known ? 'KNOWN' : 'CONCURRENT', status, note: extra.note ?? null, created_at: iso(at), resolved_by: status === 'OPEN' ? null : uid('staff', 'staff-1'), resolved_at: status === 'OPEN' ? null : iso(at + 12 * MIN), case_opened_at: extra.caseOpened ? iso(past.endsAt + 2 * HOUR) : null });
    for (const s of extra.scans ?? []) scanLinks.push({ flag_id: id, scan_event_id: s.id });
  };
  const t = past.startsAt;
  const [a, b, c, d, e, f] = entered;
  flag('dup-1', a, 'DUPLICATE', 'SUSPECT', { caseOpened: true, note: '같은 표로 두 사람이 다른 문에 섰습니다. 뒤에 온 사람은 화면을 보여 주지 않고 돌아갔습니다.', scans: [scan('dup-1', a, 1, t - 21 * MIN, { result: 'REJECT', reason: 'ALREADY_IN', flag: 'DUPLICATE' })] });
  flag('dup-2', b, 'DUPLICATE', 'OK', { note: '화장실에 다녀온 관객입니다. 손목 띠로 확인했습니다.', scans: [scan('dup-2', b, 0, t - 15 * MIN, { result: 'REJECT', reason: 'ALREADY_IN', flag: 'DUPLICATE' })] });
  flag('time-1', c, 'TIME_UNCERTAIN', 'UNDETERMINED', { caseOpened: true, note: '기기 시계가 5분 넘게 달라 어느 쪽이 먼저인지 알 수 없습니다.', scans: [scan('time-1', c, 3, t - 12 * MIN, { result: 'CHECK', reason: 'TIME_UNCERTAIN', flag: 'TIME_UNCERTAIN', clock_offset_ms: 312_000 })] });
  flag('override-1', d, 'OVERRIDE_REVIEW', 'OPEN', { caseOpened: true, scans: [scan('override-1', d, 0, t - 9 * MIN, { method: 'OVERRIDE', reason: 'DEVICE_BROKEN', flag: 'OVERRIDE_REVIEW', override_note: '휴대폰 화면이 깨져 신분증과 예매 번호로 확인함', key_id: null, qr_ts: null })] });
  flag('noexit-1', e, 'NO_EXIT', 'OPEN', { scans: [scan('noexit-1', e, 2, t + 30 * MIN, { result: 'CHECK', reason: 'NO_EXIT', flag: 'NO_EXIT' })] });
  const gone = rows.find((r) => r.o.event === past && r.cancel?.status === 'REFUNDED');
  flag('cancel-1', gone, 'AFTER_CANCEL', 'OPEN', { known: true, scans: [scan('cancel-1', gone, 1, t - 5 * MIN, { result: 'REJECT', reason: 'TICKET_CANCELLED', flag: 'AFTER_CANCEL' })] });
  scan('out-1', f, 4, t + 50 * MIN, { direction: 'OUT' });

  const closes = w.events.filter((x) => x.endsAt < w.now).map((x) => ({ event_id: x.id, closed_at: iso(x.endsAt + 3 * HOUR), reason: x === past ? 'TIMEOUT' : 'ALL_REPORTED', role_ends_at: iso(x.endsAt + 4 * HOUR), core_synced_at: iso(x.endsAt + 3 * HOUR + MIN) }));
  const entryTimes = w.events.filter((x) => x.orders > 0).map((x) => ({ event_id: x.id, starts_at: iso(x.startsAt), entry_opens_at: iso(x.entryOpensAt), checked_at: iso(w.now) }));
  const reclaimed = transferItem(w, TRANSFERS.find((x) => x.status === 'RECLAIMED'));
  return [
    table('entry_close', closes, 'event_id'),
    table('event_entry_time', entryTimes, 'event_id'),
    table('ticket', tickets),
    table('ticket_issue', issues, ['order_id', 'issue_generation']),
    table('ticket_issue_guard', sold.map((o) => ({ order_id: o.id })), 'order_id'),
    table('device_key', keys),
    table('ticket_cancellation', cancellations, ['cancellation_id', 'ticket_id']),
    table('transfer_offer', offers),
    table('transfer_reclaim', [{ approval_id: uid('approval', 'reclaim-done'), ticket_id: reclaimed.item.ticketId, expected_payer_account_id: reclaimed.order.fan.id, expected_holder_account_id: reclaimed.recipient.id, previous_holder_account_id: reclaimed.recipient.id, result: 'RECLAIMED', created_at: iso(w.now - 11 * DAY) }], ['approval_id', 'ticket_id']),
    table('scanner_device', devices),
    table('scanner_event_policy', [past, future].map((x) => ({ event_id: x.id, reentry_allowed: false, policy_seq: 0, observed_at: iso(x === past ? past.startsAt - DAY : w.now - 2 * DAY) })), 'event_id'),
    table('scanner_seq', [{ event_id: past.id, last_seq: 5 }, { event_id: future.id, last_seq: 4 }], 'event_id'),
    table('scanner_change', changes, ['event_id', 'seq']),
    table('scanner_placement', placementRows, ['event_id', 'scanner_device_id']),
    table('scanner_readiness', readiness, ['event_id', 'scanner_device_id']),
    table('scanner_queue_report', reports, ['event_id', 'scanner_device_id']),
    table('scanner_unreported_case', [{ event_id: past.id, scanner_device_id: SCANNERS[3].id, event_key: uid('unreported', past.key), created_at: iso(past.endsAt + 3 * HOUR), opened_at: iso(past.endsAt + 3 * HOUR + MIN) }], ['event_id', 'scanner_device_id']),
    table('scan_event', scans, ['event_id', 'id']),
    table('gate_flag', flags),
    table('gate_flag_scan', scanLinks, ['flag_id', 'scan_event_id']),
  ];
}

/** 표를 넣을 때 트리거가 만든 회차 시작 행 */
export const ticketCleanSql = (w) => `delete from ticket_event_start where event_id in (${w.events.map((e) => `'${e.id}'`).join(', ')});`;
