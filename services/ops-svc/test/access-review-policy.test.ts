// 접속기록 점검의 근무 일정·허용 IP 설정과 탐지기 둘(OPS-275 ⑪~⑬, ADR-0405 결정 1·2·3, internal-management-plan §4.2).
// 설정 글을 실제로 풀고, 실제 접속기록 행 모양으로 규칙을 돌린다(가짜는 쓰지 않는다).
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  detectInvestigationFindings,
  detectPolicyFindings,
  isWithinSchedule,
  maskedNetwork,
  parseAllowedNetworks,
  parseWorkSchedule,
  scheduleFor,
} from '../src/modules/access-review/index.js';
import type { AdminDataAccessRow } from '../src/modules/audit/index.js';

const HOUR = 60 * 60 * 1000;
const kst = (s: string) => Date.parse(`${s}+09:00`);
const OPERATOR = '11111111-1111-4111-8111-111111111111';
const ONCALL = '22222222-2222-4222-8222-222222222222';
const PARTNER = '33333333-3333-4333-8333-333333333333';
const PROMOTER = '44444444-4444-4444-8444-444444444444';

function row(over: Partial<AdminDataAccessRow> = {}): AdminDataAccessRow {
  const occurredAtMs = over.occurredAtMs ?? kst('2026-12-02T10:00:00');
  return {
    id: randomUUID(),
    adminAccountId: OPERATOR,
    actorRole: 'operator',
    promoterId: null,
    action: 'VIEW_UNMASKED',
    targetKind: 'FAN_PROFILE',
    eventId: null,
    filter: {},
    occurredAtMs,
    reason: '분쟁 확인',
    targetCount: 1,
    format: null,
    sourceIp: '203.0.113.10',
    sourceService: 'ops-svc',
    recordedAtMs: occurredAtMs,
    retainUntilMs: occurredAtMs + 730 * 24 * HOUR,
    ...over,
  };
}

const SCHEDULE = JSON.stringify({
  roles: { operator: ['MON-FRI 09:00-18:00'], cs_agent: ['MON-SUN 22:00-06:00'] },
  promoters: { [PROMOTER]: ['MON-FRI 10:00-19:00'] },
  accounts: { [ONCALL]: ['SAT,SUN 00:00-24:00', '2026-12-24T18:00/2026-12-25T09:00'] },
});

describe('근무 일정 설정', () => {
  test('OPS-275 ⑪ 계정 > 파트너 > 역할 가운데 가장 구체적인 일정 하나만 쓴다', () => {
    const s = parseWorkSchedule(SCHEDULE)!;
    expect(scheduleFor(s, { adminAccountId: ONCALL, promoterId: null, actorRole: 'operator' })).toHaveLength(2);
    expect(scheduleFor(s, { adminAccountId: PARTNER, promoterId: PROMOTER, actorRole: 'partner_member' })).toHaveLength(1);
    expect(scheduleFor(s, { adminAccountId: OPERATOR, promoterId: null, actorRole: 'operator' })).toHaveLength(1);
    expect(scheduleFor(s, { adminAccountId: OPERATOR, promoterId: null, actorRole: 'commander' })).toBeUndefined();
    // 계정 근무표가 있는 사람은 역할 기본값(평일 9~18시)을 보지 않는다: 수요일 10시도 일정 밖
    const oncall = scheduleFor(s, { adminAccountId: ONCALL, promoterId: null, actorRole: 'operator' })!;
    expect(isWithinSchedule(oncall, kst('2026-12-02T10:00:00'))).toBe(false);
    expect(isWithinSchedule(oncall, kst('2026-12-05T03:00:00'))).toBe(true); // 토요일
  });

  test('OPS-275 ⑪ 요일 범위·끝 시각 제외·자정 넘김·절대 구간을 KST로 판정한다', () => {
    const s = parseWorkSchedule(SCHEDULE)!;
    const operator = scheduleFor(s, { adminAccountId: OPERATOR, promoterId: null, actorRole: 'operator' })!;
    expect(isWithinSchedule(operator, kst('2026-12-04T09:00:00'))).toBe(true); // 금 09:00(시작 포함)
    expect(isWithinSchedule(operator, kst('2026-12-04T17:59:59'))).toBe(true);
    expect(isWithinSchedule(operator, kst('2026-12-04T18:00:00'))).toBe(false); // 끝은 제외
    expect(isWithinSchedule(operator, kst('2026-12-05T10:00:00'))).toBe(false); // 토
    // UTC로는 월요일 00:30이지만 KST로는 월요일 09:30이다
    expect(isWithinSchedule(operator, Date.parse('2026-12-07T00:30:00Z'))).toBe(true);

    const night = scheduleFor(s, { adminAccountId: randomUUID(), promoterId: null, actorRole: 'cs_agent' })!;
    expect(isWithinSchedule(night, kst('2026-12-06T23:00:00'))).toBe(true); // 일 23시
    expect(isWithinSchedule(night, kst('2026-12-07T05:59:00'))).toBe(true); // 일요일 밤에서 넘어온 월 05:59
    expect(isWithinSchedule(night, kst('2026-12-07T06:00:00'))).toBe(false);
    expect(isWithinSchedule(night, kst('2026-12-07T12:00:00'))).toBe(false);

    const oncall = scheduleFor(s, { adminAccountId: ONCALL, promoterId: null, actorRole: 'operator' })!;
    expect(isWithinSchedule(oncall, kst('2026-12-24T23:00:00'))).toBe(true); // 목요일이지만 절대 구간 안
    expect(isWithinSchedule(oncall, kst('2026-12-25T09:00:00'))).toBe(false); // 절대 구간 끝 제외
  });

  test('OPS-275 ⑪ 빈 값은 설정 없음(null)이고, 틀린 설정은 RangeError로 거절한다', () => {
    expect(parseWorkSchedule(undefined)).toBeNull();
    expect(parseWorkSchedule('  ')).toBeNull();
    for (const bad of [
      'not-json',
      '[]',
      JSON.stringify({ roles: { operator: 'MON-FRI 09:00-18:00' } }),
      JSON.stringify({ roles: { operator: ['MON-FRI 9:00-18:00'] } }),
      JSON.stringify({ roles: { operator: ['MON-FRY 09:00-18:00'] } }),
      JSON.stringify({ roles: { operator: ['MON-FRI 09:00-09:00'] } }),
      JSON.stringify({ roles: { operator: ['MON-FRI 09:00-24:30'] } }),
      JSON.stringify({ accounts: { [ONCALL]: ['2026-12-25T09:00/2026-12-24T18:00'] } }),
      JSON.stringify({ accounts: { 'not-a-uuid': ['MON 09:00-10:00'] } }),
      JSON.stringify({ teams: {} }),
    ]) {
      expect(() => parseWorkSchedule(bad), bad).toThrow(RangeError);
    }
  });
});

describe('허용 IP 설정', () => {
  test('OPS-275 ⑬ CIDR 목록을 읽고 IPv4 매핑 IPv6도 IPv4로 견준다. 빈 값은 null, 틀린 CIDR은 RangeError', () => {
    const n = parseAllowedNetworks('127.0.0.0/8, 203.0.113.0/24,2001:db8::/32, 198.51.100.7')!;
    expect(n.allows('203.0.113.200')).toBe(true);
    expect(n.allows('::ffff:203.0.113.5')).toBe(true);
    expect(n.allows('198.51.100.7')).toBe(true);
    expect(n.allows('198.51.100.8')).toBe(false);
    expect(n.allows('2001:db8:1::1')).toBe(true);
    expect(n.allows('2001:db9::1')).toBe(false);
    expect(parseAllowedNetworks(undefined)).toBeNull();
    expect(parseAllowedNetworks(' , ')).toBeNull();
    for (const bad of ['10.0.0.0/33', 'example.com', '10.0.0.0/8,300.1.1.1']) expect(() => parseAllowedNetworks(bad), bad).toThrow(RangeError);
  });

  test('OPS-275 ⑬ 근거에 넣는 대역은 IPv4 /24, IPv6 /48로 가린다', () => {
    expect(maskedNetwork('198.51.100.77')).toBe('198.51.100.0/24');
    expect(maskedNetwork('::ffff:198.51.100.77')).toBe('198.51.100.0/24');
    expect(maskedNetwork('2001:db8:abcd:12::5')).toBe('2001:db8:abcd::/48');
  });
});

describe('조사 화면 규칙(internal-management-plan §4.2)', () => {
  const at = kst('2026-12-02T10:00:00');
  const inv = (o: Partial<ReturnType<typeof row>> & { work: string; caseId?: string; denied?: string; replayed?: boolean }) => {
    const { work, caseId, denied, replayed, ...rest } = o;
    return row({ targetKind: 'FRAUD_CASE', action: 'VIEW_UNMASKED', targetCount: 1, occurredAtMs: at, filter: { work, ...(caseId ? { caseId } : {}), ...(denied ? { denied } : {}), ...(replayed ? { replayed } : {}) }, ...rest });
  };
  const rules = (rows: readonly ReturnType<typeof row>[]) => detectInvestigationFindings(rows, { windowFromMs: kst('2026-12-01T00:00:00') }).map((f) => f.rule);

  test('FX-T16 C-T63 하루에 사건 30건까지는 정상이고 31건째부터 INV_CASE_VOLUME이다. 같은 사건을 여러 번 열어도 하나이고 날이 바뀌면 다시 센다', () => {
    const cases = Array.from({ length: 31 }, () => randomUUID());
    const open = (ids: readonly string[], o: { occurredAtMs?: number } = {}) => ids.flatMap((caseId) => [inv({ work: 'FRAUD_CASE_GET', caseId, ...o }), inv({ work: 'FRAUD_CASE_GRAPH', caseId, ...o })]);
    expect(rules(open(cases.slice(0, 30)))).toEqual([]);
    expect(rules(open(cases))).toEqual(['INV_CASE_VOLUME']);
    // KST 자정을 넘긴 몫은 다음 날이다
    expect(rules([...open(cases.slice(0, 16), { occurredAtMs: kst('2026-12-02T23:59:59') }), ...open(cases.slice(16), { occurredAtMs: kst('2026-12-03T00:00:00') })])).toEqual([]);
  });

  test('FX-T16 하루에 받은 계정 수 합이 2,000을 넘으면 INV_CASE_VOLUME이고, 목록·내보내기의 줄 수는 세지 않는다', () => {
    const caseId = randomUUID();
    expect(rules([inv({ work: 'FRAUD_CASE_GET', caseId, targetCount: 2_000 }), inv({ work: 'FRAUD_CASE_LIST', targetCount: 9_999 }), inv({ work: 'EVIDENCE_EXPORT', caseId, targetCount: 9_999 })])).toEqual([]);
    expect(rules([inv({ work: 'FRAUD_CASE_GET', caseId, targetCount: 2_000 }), inv({ work: 'FRAUD_CASE_GRAPH', caseId, targetCount: 1 })])).toEqual(['INV_CASE_VOLUME']);
    for (const work of ['FRAUD_CASE_STEP_TIMES', 'FRAUD_MEMBER_JOURNEYS', 'FRAUD_RULE_TRIAL_CLUSTERS']) expect(rules([inv({ work, targetCount: 2_001 })]), work).toEqual(['INV_CASE_VOLUME']);
    // 걸린 목록에는 사건 번호가 없어 연 사건 수에는 들지 않는다
    expect(rules([...Array.from({ length: 30 }, () => inv({ work: 'FRAUD_CASE_GET', caseId: randomUUID(), targetCount: 1 })), inv({ work: 'FRAUD_RULE_TRIAL_CLUSTERS', targetCount: 5 })])).toEqual([]);
  });

  test('FX-T20 ⑨ 증거 묶음 내보내기는 하루 5건까지 정상이고 6건째부터 INV_EXPORT_VOLUME이다. 다시 받은 같은 내보내기는 세지 않는다', () => {
    const exports = (n: number) => Array.from({ length: n }, () => inv({ work: 'EVIDENCE_EXPORT', action: 'DATA_EXPORT', caseId: randomUUID() }));
    expect(rules([...exports(5), inv({ work: 'EVIDENCE_EXPORT', action: 'DATA_EXPORT', replayed: true })])).toEqual([]);
    expect(rules(exports(6))).toEqual(['INV_EXPORT_VOLUME']);
  });

  test('C-T63 ① 권한이 없어 막힌 시도만 OUT_OF_SCOPE다. 한도로 막힌 것과 점검 구간 앞의 시도는 아니다', () => {
    expect(rules([inv({ work: 'GRAPH_IP_REVEAL', denied: 'RATE_LIMITED' }), inv({ work: 'FRAUD_CASE_GET', denied: 'FORBIDDEN', occurredAtMs: kst('2026-11-30T10:00:00') })])).toEqual([]);
    expect(rules([inv({ work: 'FRAUD_CASE_GET', denied: 'FORBIDDEN' })])).toEqual(['OUT_OF_SCOPE']);
  });
});

describe('OFF_HOURS·OUTSIDE_IP 탐지', () => {
  const schedule = parseWorkSchedule(SCHEDULE);
  const networks = parseAllowedNetworks('203.0.113.0/24');

  test('OPS-275 ⑫ 근무 일정 밖 행만 OFF_HOURS이고, 일정이 없는 계정·구간 앞 행은 보지 않는다', () => {
    const windowFromMs = kst('2026-12-01T00:00:00');
    const rows = [
      row({ occurredAtMs: kst('2026-12-02T10:00:00') }), // 안
      row({ occurredAtMs: kst('2026-12-02T22:15:00'), targetCount: 3 }), // 밖
      row({ occurredAtMs: kst('2026-12-05T07:05:00'), action: 'DOWNLOAD', targetCount: 40, format: 'CSV', targetKind: 'ATTENDEE_LIST' }), // 밖(토)
      row({ occurredAtMs: kst('2026-11-30T23:00:00') }), // 구간 앞
      row({ adminAccountId: randomUUID(), actorRole: 'commander', occurredAtMs: kst('2026-12-02T03:00:00') }), // 일정 없음
    ];
    const out = detectPolicyFindings(rows, { windowFromMs, schedule, networks: null });
    expect(out.map((f) => [f.rule, f.subjectAccountId])).toEqual([['OFF_HOURS', OPERATOR]]);
    expect(out[0]!.evidence).toEqual({
      accessCount: 2,
      targetCountTotal: 43,
      firstOccurredAtMs: kst('2026-12-02T22:15:00'),
      lastOccurredAtMs: kst('2026-12-05T07:05:00'),
      accessIds: [rows[1]!.id, rows[2]!.id],
      kstHours: [7, 22],
      sourceNetworks: [],
    });
  });

  test('OPS-275 ⑬ 관제 계정의 허용 대역 밖 접속지만 OUTSIDE_IP이고 근거에는 가린 대역만 남는다', () => {
    const windowFromMs = kst('2026-12-01T00:00:00');
    const rows = [
      row({ sourceIp: '203.0.113.9' }),
      row({ sourceIp: '198.51.100.77', occurredAtMs: kst('2026-12-02T11:00:00') }),
      row({ sourceIp: '198.51.100.78', occurredAtMs: kst('2026-12-02T12:00:00') }),
      row({ sourceIp: '2001:db8:abcd:12::5', occurredAtMs: kst('2026-12-02T13:00:00') }),
      // 파트너 계정은 허용 IP 목록이 없어 보지 않는다
      row({ adminAccountId: PARTNER, actorRole: 'partner_member', promoterId: PROMOTER, sourceIp: '192.0.2.1', occurredAtMs: kst('2026-12-02T11:00:00') }),
    ];
    const out = detectPolicyFindings(rows, { windowFromMs, schedule: null, networks });
    expect(out.map((f) => [f.rule, f.subjectAccountId])).toEqual([['OUTSIDE_IP', OPERATOR]]);
    expect(out[0]!.evidence.sourceNetworks).toEqual(['198.51.100.0/24', '2001:db8:abcd::/48']);
    expect(out[0]!.evidence.kstHours).toEqual([]);
    expect(JSON.stringify(out)).not.toContain('198.51.100.77');
  });

  test('OPS-275 ⑭ 근거의 접속기록 ID는 접근 시각 순 100개까지, 건수는 모두 센다', () => {
    const windowFromMs = kst('2026-12-01T00:00:00');
    const rows = Array.from({ length: 130 }, (_, i) => row({ sourceIp: '198.51.100.1', occurredAtMs: kst('2026-12-02T10:00:00') + i * 1000 }));
    const [f] = detectPolicyFindings(rows, { windowFromMs, schedule: null, networks });
    expect(f!.evidence.accessCount).toBe(130);
    expect(f!.evidence.accessIds).toHaveLength(100);
    expect(f!.evidence.accessIds[0]).toBe(rows[0]!.id);
  });
});
