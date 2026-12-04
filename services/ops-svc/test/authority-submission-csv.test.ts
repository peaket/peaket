// 수사기관 제출 파일 CSV 단위 시험(C-T74 ⑤, docs/features/control-tower.md §9 '자료 추출·제출 승인' ④·§14 C-T74,
// ADR-0430 결정 6, ADR-0162 결정 7(수식 정화), ADR-0173 결정 6(영장 없이 내지 않는 것), 계획 docs/review/plans/F-03-8-ops.md §3.6·§5.1, 감독 결정 O-5·O-6).
// 순수 함수 buildAuthoritySubmissionCsv만 부른다(가짜 없음). 기대 값은 계획 §3.6 표의 글자를 그대로 적는다(구현 상수를 기대 값으로 옮기지 않는다).
// 시각은 KST ISO 8601 [가정](O-5) — 기대 글은 손으로 계산한 고정 글이다.
import { describe, expect, test } from 'vitest';
import {
  AUTHORITY_SUBMISSION_SECTIONS,
  AUTHORITY_USE_LIMIT_NOTICE,
  buildAuthoritySubmissionCsv,
  type AuthorityRow,
  type DataItemKind,
  type DataRequestRecord,
} from '../src/modules/compliance/index.js';
import { columnOf, PLAN_SECTIONS, readSubmission, sectionOf, SECTIONS_OF_ITEM } from './authority-submission-parse.js';

const REQUEST_ID = '0194c3a0-0000-7000-8000-00000000d001';
const T1 = '0194c3a0-0000-7000-8000-0000000000a1';
const T2 = '0194c3a0-0000-7000-8000-0000000000a2';
const FROM = Date.parse('2026-11-09T15:00:00.000Z');
const TO = Date.parse('2026-11-19T15:00:00.000Z');
const GENERATED = Date.parse('2026-12-04T22:00:00.000Z');

/** 금지 칸 낱말(C-T74 ⑤, ADR-0173 결정 6, 계획 §3.6 마지막 줄) */
const FORBIDDEN_WORDS = ['위험', '점수', '봇', 'TLS', 'JA4', '그래프', '행동', '의견', '카드', '가상계좌', '결제 키', '경로'];

function requestOf(o: Partial<DataRequestRecord> = {}): DataRequestRecord {
  return {
    requestId: REQUEST_ID,
    requestedBy: '0194c3a0-0000-7000-8000-0000000000f1',
    idempotencyKey: 'ct74-key',
    requestHash: 'a'.repeat(64),
    requester: 'POLICE',
    agencyName: '서울경찰청',
    kind: 'SUBSCRIBER',
    receivedAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
    dueAtMs: Date.parse('2026-12-10T00:00:00.000Z'),
    legalBasis: '전기통신사업법 제83조 제3항',
    purpose: '수사',
    subjects: [{ kind: 'ACCOUNT_ID', value: T1 }],
    dataItems: ['SUBSCRIBER_INFO', 'BOOKINGS', 'BUYER_INFO', 'POSTS', 'ACCESS_LOGS'],
    periodFromMs: FROM,
    periodToMs: TO,
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
    note: '',
    status: 'APPROVED',
    version: 3,
    createdAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
    updatedAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
    ...o,
  };
}

/** 모든 구역에 한 줄 이상 가는 행 묶음 */
const ROWS: readonly AuthorityRow[] = [
  { kind: 'SUBSCRIBER_INFO', accountId: T1, phone: '01011112222', email: 't1@example.com', joinedAtMs: Date.parse('2026-01-02T03:04:05.006Z'), savedBookerName: '홍길동' },
  { kind: 'SUBSCRIBER_INFO', accountId: T2, phone: '01033334444', email: 't2@example.com', joinedAtMs: Date.parse('2026-02-02T00:00:00.000Z'), savedBookerName: '' },
  { kind: 'BOOKINGS', accountId: T1, orderId: 'ord-1', bookingNo: 'B-0001', eventId: 'evt-1', status: 'PAID', amountKrw: 55000, orderedAtMs: Date.parse('2026-11-12T01:00:00.000Z') },
  { kind: 'BUYER', accountId: T1, orderId: 'ord-1', bookingNo: 'B-0001', buyerName: '김예매', buyerPhone: '01055556666' },
  { kind: 'PAYMENT_META', orderId: 'ord-1', method: 'CARD', amountKrw: 55000, status: 'DONE', approvedAtMs: Date.parse('2026-11-12T01:05:00.000Z') },
  { kind: 'PAYMENT_META', orderId: 'ord-0', method: 'VIRTUAL_ACCOUNT', amountKrw: 33000, status: 'WAITING', approvedAtMs: null },
  { kind: 'POSTS', accountId: T1, reviewId: 'rev-1', eventId: 'evt-1', body: '보통 후기', status: 'VISIBLE', createdAtMs: Date.parse('2026-11-13T00:00:00.000Z') },
  { kind: 'ACCESS_LOGS', accountId: T1, atMs: Date.parse('2026-11-14T00:30:00.000Z'), clientIp: '203.0.113.7', userAgent: 'Mozilla/5.0' },
];

const build = (o: { items: readonly DataItemKind[]; rows?: readonly AuthorityRow[]; periodFromMs?: number; periodToMs?: number; unresolved?: number }) =>
  buildAuthoritySubmissionCsv({
    request: requestOf(),
    items: o.items,
    ...(o.periodFromMs !== undefined ? { periodFromMs: o.periodFromMs } : {}),
    ...(o.periodToMs !== undefined ? { periodToMs: o.periodToMs } : {}),
    generatedAtMs: GENERATED,
    unresolvedSubjects: o.unresolved ?? 0,
    rows: o.rows ?? ROWS,
  });

describe('C-T74 ⑤ 수사기관 제출 파일 CSV', () => {
  test('C-T74 ⑤ ⓐ 첫 세 바이트가 BOM이고 머리 여덟 줄이 계획 §3.6 표대로이며 8줄 둘째 칸이 이용 제한·안전조치 요청 문구다', () => {
    const items: DataItemKind[] = ['POSTS', 'SUBSCRIBER_INFO', 'BUYER_INFO', 'BOOKINGS', 'ACCESS_LOGS'];
    const bytes = build({ items, periodFromMs: FROM, periodToMs: TO, unresolved: 2 });
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const s = readSubmission(bytes);
    expect(s.bom).toBe(true);
    expect(s.header).toEqual([
      ['PEAKET 수사기관·신고기관 제출 자료', ''],
      ['요청 ID', REQUEST_ID],
      ['요청 종류', 'SUBSCRIBER'],
      ['항목', 'POSTS · SUBSCRIBER_INFO · BUYER_INFO · BOOKINGS · ACCESS_LOGS'],
      ['기간', '2026-11-10T00:00:00.000+09:00 ~ 2026-11-20T00:00:00.000+09:00'],
      ['만든 시각', '2026-12-05T07:00:00.000+09:00'],
      ['찾지 못한 대상자 수', '2'],
      ['이용 제한·안전조치 요청', AUTHORITY_USE_LIMIT_NOTICE],
    ]);
    // 문구의 뜻(정본 §9 ④: 개인정보 보호법 제18조 제5항, 목적 밖 이용 제한·안전조치 요청). 글 자체는 [가정]이라 법률 검토가 바꿀 수 있다
    expect(AUTHORITY_USE_LIMIT_NOTICE).toContain('제18조 제5항');
    expect(AUTHORITY_USE_LIMIT_NOTICE).toContain('목적');
    expect(AUTHORITY_USE_LIMIT_NOTICE).toContain('안전');

    // 한쪽 기간만 있으면 그쪽은 '지정 없음', 둘 다 없으면 둘 다 '지정 없음'
    expect(readSubmission(build({ items: ['BOOKINGS'], periodFromMs: FROM })).header[4]).toEqual(['기간', '2026-11-10T00:00:00.000+09:00 ~ 지정 없음']);
    expect(readSubmission(build({ items: ['BOOKINGS'], periodToMs: TO })).header[4]).toEqual(['기간', '지정 없음 ~ 2026-11-20T00:00:00.000+09:00']);
    expect(readSubmission(build({ items: ['BOOKINGS'] })).header[4]).toEqual(['기간', '지정 없음 ~ 지정 없음']);
  });

  test('C-T74 ⑤ ⓑ 구역마다 칸 이름 줄이 계획 §3.6 목록과 글자까지 같고, 칸 이름은 그 목록뿐이며 금지 낱말 칸이 없다', () => {
    // 공개 상수도 계획 표와 같아야 한다(상수와 파일이 함께 칸을 더하는 결함을 계획 표가 잡는다)
    expect(AUTHORITY_SUBMISSION_SECTIONS).toEqual(PLAN_SECTIONS);

    const items: DataItemKind[] = ['POSTS', 'SUBSCRIBER_INFO', 'BUYER_INFO', 'BOOKINGS', 'ACCESS_LOGS'];
    const s = readSubmission(build({ items, periodFromMs: FROM, periodToMs: TO }));
    // 요청 차례, BUYER_INFO는 두 구역
    expect(s.sections.map((x) => x.name)).toEqual(['관련 게시물', '통신이용자정보', '구매자 정보 — 예매자', '구매자 정보 — 결제', '예매 내역', '접속기록']);
    for (const section of s.sections) {
      expect({ name: section.name, columns: section.columns }).toEqual({ name: section.name, columns: PLAN_SECTIONS[section.name] });
      // 모든 행의 칸 수가 칸 이름 수와 같다(칸 이름 없이 값만 더한 칸이 없다)
      for (const row of section.rows) expect({ name: section.name, cells: row.length }).toEqual({ name: section.name, cells: section.columns.length });
    }
    const allColumns = new Set(s.sections.flatMap((x) => x.columns));
    expect([...allColumns].sort()).toEqual([...new Set(Object.values(PLAN_SECTIONS).flat())].sort());
    const labels = [...allColumns, ...s.header.map((r) => r[0]!)];
    for (const word of FORBIDDEN_WORDS) expect({ word, hits: labels.filter((l) => l.includes(word)) }).toEqual({ word, hits: [] });

    // 양성 짝: 고른 항목의 구역만 있고 고르지 않은 항목의 구역은 없다
    const two = readSubmission(build({ items: ['ACCESS_LOGS', 'BOOKINGS'], periodFromMs: FROM, periodToMs: TO }));
    expect(two.sections.map((x) => x.name)).toEqual([...SECTIONS_OF_ITEM.ACCESS_LOGS!, ...SECTIONS_OF_ITEM.BOOKINGS!]);
    expect(two.text).not.toContain('통신이용자정보');
    expect(two.text).not.toContain('관련 게시물');
    expect(two.text).not.toContain('구매자 정보');
    // 고르지 않은 항목의 행 값도 싣지 않는다(입력에 행이 있어도)
    expect(two.text).not.toContain('김예매');
    expect(two.text).not.toContain('보통 후기');
    expect(two.text).not.toContain('t1@example.com');

    // 행 값과 시각 꼴(KST, 없으면 빈 칸), 금액은 정수 글자
    const all = s;
    expect(sectionOf(all, '예매 내역').rows).toEqual([[T1, 'ord-1', 'B-0001', 'evt-1', 'PAID', '55000', '2026-11-12T10:00:00.000+09:00']]);
    expect(sectionOf(all, '구매자 정보 — 예매자').rows).toEqual([[T1, 'ord-1', 'B-0001', '김예매', '01055556666']]);
    expect([...sectionOf(all, '구매자 정보 — 결제').rows].sort()).toEqual(
      [
        ['ord-0', 'VIRTUAL_ACCOUNT', '33000', 'WAITING', ''],
        ['ord-1', 'CARD', '55000', 'DONE', '2026-11-12T10:05:00.000+09:00'],
      ].sort(),
    );
    expect(sectionOf(all, '관련 게시물').rows).toEqual([[T1, 'rev-1', 'evt-1', '보통 후기', 'VISIBLE', '2026-11-13T09:00:00.000+09:00']]);
    expect(sectionOf(all, '접속기록').rows).toEqual([[T1, '2026-11-14T09:30:00.000+09:00', '203.0.113.7', 'Mozilla/5.0']]);
    for (const section of all.sections) expect({ name: section.name, declared: section.declaredRows }).toEqual({ name: section.name, declared: section.rows.length });
  });

  test('C-T74 ⑤ ⓒ =·+·-·@·탭으로 시작하는 본문·기기 정보는 작은따옴표로 시작하는 칸이 되고 "가 든 값은 ""로 싸이며, 보통 글은 그대로다', () => {
    const bodies = ['=1+1', '+821012345678', '-1', '@x', '\tTAB', 'say "hi"', '보통 글'];
    const rows: AuthorityRow[] = bodies.map((body, i) => ({
      kind: 'POSTS',
      accountId: T1,
      reviewId: `rev-${i}`,
      eventId: 'evt-1',
      body,
      status: 'VISIBLE',
      createdAtMs: Date.parse('2026-11-13T00:00:00.000Z') + i * 1000,
    }));
    rows.push({ kind: 'ACCESS_LOGS', accountId: T1, atMs: Date.parse('2026-11-14T00:30:00.000Z'), clientIp: '203.0.113.7', userAgent: '=cmd|calc' });
    rows.push({ kind: 'ACCESS_LOGS', accountId: T1, atMs: Date.parse('2026-11-14T00:31:00.000Z'), clientIp: '203.0.113.8', userAgent: 'Mozilla/5.0 (X11)' });
    const s = readSubmission(build({ items: ['POSTS', 'ACCESS_LOGS'], rows }));
    const got = new Map(sectionOf(s, '관련 게시물').rows.map((r) => [r[1], r[3]]));
    expect(Object.fromEntries(got)).toEqual({
      'rev-0': "'=1+1",
      'rev-1': "'+821012345678",
      'rev-2': "'-1",
      'rev-3': "'@x",
      'rev-4': "'\tTAB",
      'rev-5': 'say "hi"',
      'rev-6': '보통 글',
    });
    expect(s.text).toContain('"say ""hi"""');
    expect(columnOf(sectionOf(s, '접속기록'), '기기 정보').sort()).toEqual(["'=cmd|calc", 'Mozilla/5.0 (X11)']);
    // 모든 칸이 큰따옴표로 싸였다(정화가 따옴표 밖으로 새지 않는다)
    for (const line of s.text.split('\r\n').filter((l) => l !== '')) expect(line.startsWith('"')).toBe(true);
  });

  test('C-T74 ⑤ ⓓ 저장된 예매자 성명이 빈 계정은 성명 빈 칸·비고 저장하지 않음, 있는 계정은 성명 그 값·비고 빈 칸이다', () => {
    const s = readSubmission(build({ items: ['SUBSCRIBER_INFO'] }));
    const rows = [...sectionOf(s, '통신이용자정보').rows].sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
    expect(rows).toEqual([
      [T1, '홍길동', '01011112222', 't1@example.com', '2026-01-02T12:04:05.006+09:00', ''],
      [T2, '', '01033334444', 't2@example.com', '2026-02-02T09:00:00.000+09:00', '저장하지 않음'],
    ]);
  });

  test('C-T74 ⑤ ⓔ 같은 입력이면 같은 바이트이고 줄 끝은 모두 CRLF이며, 행 0인 구역도 구역 이름 줄(행 수 0)과 칸 이름 줄이 있다', () => {
    const items: DataItemKind[] = ['SUBSCRIBER_INFO', 'BOOKINGS', 'BUYER_INFO', 'POSTS', 'ACCESS_LOGS'];
    const a = build({ items, periodFromMs: FROM, periodToMs: TO, unresolved: 1 });
    const b = build({ items, periodFromMs: FROM, periodToMs: TO, unresolved: 1 });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const text = readSubmission(a).text;
    expect(text.endsWith('\r\n')).toBe(true);
    expect(/(?<!\r)\n/.test(text)).toBe(false);
    expect(/\r(?!\n)/.test(text)).toBe(false);

    const empty = readSubmission(build({ items: ['BOOKINGS', 'BUYER_INFO'], rows: [] }));
    expect(empty.sections.map((x) => ({ name: x.name, declared: x.declaredRows, columns: x.columns, rows: x.rows.length }))).toEqual([
      { name: '예매 내역', declared: 0, columns: PLAN_SECTIONS['예매 내역'], rows: 0 },
      { name: '구매자 정보 — 예매자', declared: 0, columns: PLAN_SECTIONS['구매자 정보 — 예매자'], rows: 0 },
      { name: '구매자 정보 — 결제', declared: 0, columns: PLAN_SECTIONS['구매자 정보 — 결제'], rows: 0 },
    ]);
    expect(empty.lines.filter((l) => l[0] === '구역').map((l) => l.join('|'))).toEqual(['구역|예매 내역|행 수|0', '구역|구매자 정보 — 예매자|행 수|0', '구역|구매자 정보 — 결제|행 수|0']);
  });
});
