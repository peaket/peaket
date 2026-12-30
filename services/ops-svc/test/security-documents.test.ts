// 문서로 남기라는 보안 요구(ASVS의 '…을 문서화한다')를 정본 문서에서 확인하는 시험(CLEANUP-ops, 2026-12-24).
// 정본: docs/security/asvs/{control-tower,forensic-replay,analytics,bot-defense,support}.md의 '구현 위치' 칸이 가리키는 문서.
// 표의 행이 사라지거나 비면 실패한다. 숫자 한도는 문서의 값과 코드의 상수를 함께 본다: 한쪽만 바뀌면 실패한다. 문서의 내용이 법에 맞는지는 이 시험이 보지 않는다(법률 검토 몫).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { ACCESS_FINDING_RULES, DATA_REQUEST_APPROVAL_WINDOW_MS, DAY_MS, HOUR_MS, dutiesOf } from '../src/modules/compliance/index.js';
import { SAFETY_LIMITS } from '../src/modules/commands/domain/command.js';
import { ACTION_APPROVAL_BUSINESS_DAYS, CANCEL_NOTICE_LEADS_MS, FRAUD_SUMMARY_MIN_CELL } from '../src/modules/investigations/index.js';
import { PARTNER_REPORT_MIN_CELL } from '../src/modules/partner-reports/index.js';
import { RESEARCH_DAILY_LIMIT, RESEARCH_MAX_EVENTS, RESEARCH_MAX_FILE_BYTES } from '../src/modules/research-exports/domain/research-export.js';

const doc = (path: string) => readFileSync(fileURLToPath(new URL(`../../../docs/${path}`, import.meta.url)), 'utf8');
/** 첫 칸에 그 이름이 든 표 행의 칸들. 없으면 실패한다 */
function row(text: string, name: string): string[] {
  const line = text.split('\n').find((l) => l.startsWith('| ') && l.slice(2).split(' | ')[0]!.includes(name));
  expect(line, `'${name}' 행이 없다`).toBeDefined();
  return line!.replace(/^\| /, '').replace(/ \|\s*$/, '').split(' | ');
}
const filled = (cells: readonly string[], name: string) => {
  for (const [i, c] of cells.entries()) expect(c.trim(), `'${name}' 행의 ${i + 1}번째 칸이 비었다`).not.toBe('');
};

/** 제목 줄부터 같은 깊이거나 얕은 다음 제목 앞까지. 없거나 비면 실패한다 */
function section(text: string, heading: string): string {
  const at = text.split('\n').findIndex((l) => new RegExp(`^#{2,5} ${heading.replaceAll('.', '\\.')}[ .]`).test(l));
  expect(at, `'${heading}' 절이 없다`).toBeGreaterThanOrEqual(0);
  const lines = text.split('\n').slice(at);
  const depth = /^#+/.exec(lines[0]!)![0].length;
  const end = lines.findIndex((l, i) => i > 0 && /^#+ /.test(l) && /^#+/.exec(l)![0].length <= depth);
  const body = lines.slice(1, end < 0 ? undefined : end).join('\n');
  expect(body.trim().length, `'${heading}' 절이 비었다`).toBeGreaterThan(100);
  return body;
}

const classification = doc('security/data-classification.md');
const keys = doc('security/secrets-and-keys.md');

/** 기능마다 다루는 민감 데이터의 분류표 행과 등급 */
const DATA: readonly (readonly [name: string, grade: string])[] = [
  // 관제
  ['운영 명령 감사 기록', 'P2'],
  ['감사 체크포인트(공개)와 잎 솔트', 'P3'],
  ['접속기록 점검 기록', 'P2'],
  ['수사기관 제공 대장 및 공문 요청서', 'P2'],
  ['수사기관·신고기관 제출 파일', 'P2'],
  ['관리자 시스템 접속기록', 'P2'],
  // 분석
  ['분석 저장소 가명 사건', 'P2'],
  ['가명정보 처리 기록', 'P2'],
  // 포렌식
  ['조사용 요청 기록', 'P2'],
  ['여정 단계 기록', 'P2'],
  ['조사 연결 기록', 'P2'],
  ['부정 예매 후보 묶음과 사건 기록', 'P2'],
  ['외부 되팔이 게시물 수집본', 'P2'],
  ['증거 묶음', 'P2'],
  // 봇 방어·고객 지원
  ['원시 행동 텔레메트리', 'P2'],
  ['고객 문의', 'P2'],
];

describe('보안 문서', () => {
  test('DOC ① [ASVS v5.0.0-14.1.1] 다섯 기능의 민감 데이터가 분류표에 보호 등급과 함께 있다', () => {
    for (const [name, grade] of DATA) expect(row(classification, name)[3], name).toContain(grade);
  });

  test('DOC ② [ASVS v5.0.0-14.1.2] 그 행마다 저장·보호 방식, 보존 기간, 근거가 적혀 있고, 로그 속 민감 데이터의 규칙이 관측 문서에 있다', () => {
    for (const [name] of DATA) {
      const cells = row(classification, name);
      expect(cells.length, name).toBe(7);
      filled(cells.slice(4), name);
    }
    const observability = doc('observability.md');
    expect(observability).toMatch(/^## 7\./m);
    expect(observability).toMatch(/^## 9\./m);
    expect(observability).toContain('accountRef');
    expect(observability).toContain('Grafana 권한');
  });

  test('DOC ③ [ASVS v5.0.0-11.1.1] [ASVS v5.0.0-11.1.2] 기능이 쓰는 키마다 용도·알고리즘·보관·수명 주기와 쓸 수 있는 곳·없는 곳이 문서에 있다', () => {
    const names = ['감사 체인 키', '비상 런북 운영자 서명 키', '감사 체크포인트 서명 키', '분석 가명 키', '조사용 가명 키 셋', '증거 저장소 KMS 키'];
    const scope = keys.slice(keys.indexOf('| 키 묶음 | 쓸 수 있는 곳'));
    for (const name of names) {
      const cells = row(keys, name);
      expect(cells.length, name).toBeGreaterThanOrEqual(5);
      filled(cells, name);
      const use = row(scope, name);
      expect(use.length, name).toBe(3);
      filled(use, name);
    }
    // 조사용 가명 키는 라벨마다 받는 서비스를 묶어 두 주체를 넘지 않는다
    expect(row(keys, '조사용 가명 키 셋').join(' ')).toMatch(/device[\s\S]*contact[\s\S]*pay/);
  });

  test('DOC ④ [ASVS v5.0.0-13.1.1] 기능마다 밖과 통신하는 곳의 목록이 설계 문서에 있고, 사용자가 주소를 줄 수 있는 곳을 서버가 부르지 않는다고 적혀 있다', () => {
    const control = doc('features/control-tower.md');
    for (const peer of ['ClickHouse', 'Alertmanager', 'control.settings', 'AWS WAF', 'CloudFront', 'AuthorityDataService', 'OpenTimestamps']) expect(control, peer).toContain(peer);
    const forensic = doc('features/forensic-replay.md');
    for (const peer of ['investigation.requests', 'inv_reader', 'an_forensic_reader', 'ticket-svc']) expect(forensic, peer).toContain(peer);
    expect(forensic).toMatch(/주소를 (서버가 )?부르지 않는다|그 주소를 부르지 않/);
    const analytics = doc('features/analytics.md');
    for (const peer of ['Kafka', 'ClickHouse', 'KMS', 'S3']) expect(analytics, peer).toContain(peer);
  });

  test('DOC ⑤ [ASVS v5.0.0-8.1.1] [ASVS v5.0.0-8.1.2] 기능 수준과 칸 수준의 접근 규칙이 권한 표에 있다', () => {
    const roles = doc('planning/03-policies-glossary.md');
    for (const name of ['신고기관·수사기관 요청 처리', 'CS 처리함', '공연 리포트', '결정 기록']) expect(roles.split('\n').some((l) => l.startsWith('| ') && l.slice(2).split(' | ')[0]!.includes(name)), name).toBe(true);
    const matrix = doc('security/authz-matrix.md');
    expect(matrix).toMatch(/건 요약/);
    expect(matrix).toContain('FRAUD_INVESTIGATOR');
    expect(matrix).toContain('PSEUDONYM_HANDLER');
    // 조사 갈래: 권한 표와 IP를 가리는 규칙
    const investigators = section(doc('features/forensic-replay.md'), '6.2');
    expect(investigators).toContain('FRAUD_INVESTIGATOR');
    expect(doc('features/forensic-replay.md')).toMatch(/IPv4 \/24/);
    // 파트너 축약본에서 빼는 칸과 실버의 가명 열
    const analytics = doc('features/analytics.md');
    expect(analytics).toContain('partner_sales_gold');
    expect(analytics).toMatch(/5건 미만/);
    // 팬 응답의 담당자 표시
    expect(doc('design/d5-screen-blueprint.md')).toContain('피켓 고객센터');
  });

  test('DOC ⑥ [ASVS v5.0.0-2.1.3] 업무 한도가 문서에 있고 코드의 상수와 같다', () => {
    const policies = doc('planning/03-policies-glossary.md');
    const control = doc('features/control-tower.md');
    const forensic = doc('features/forensic-replay.md');
    // 명령 승인 대기 10분, 입장 일시정지 10분
    expect(SAFETY_LIMITS.approvalTtlMs).toBe(10 * 60_000);
    expect(control).toMatch(/10분 (대기 시간|안에|이 지나|만료)|대기 시간 10분|2인 명령의 10분/);
    expect(SAFETY_LIMITS.admissionPauseMs).toBe(10 * 60_000);
    // 자료 요청 승인 대기 24시간
    expect(DATA_REQUEST_APPROVAL_WINDOW_MS).toBe(DAY_MS);
    expect(control).toContain('승인 대기는 24시간 [가정]');
    // 보안 사고: 24시간·72시간·1천 명
    const aware = Date.parse('2026-12-24T00:00:00.000Z');
    const due = (kind: 'INTRUSION' | 'PERSONAL_DATA', affectedCount: number) => Object.fromEntries(dutiesOf(kind, aware, { affectedCount, sensitiveOrUnique: false, externalAccess: false }).map((d) => [d.duty, d.dueAtMs === null ? null : (d.dueAtMs - aware) / HOUR_MS]));
    expect(due('INTRUSION', 0).KISA_REPORT_24H).toBe(24);
    expect(due('PERSONAL_DATA', 999)).toEqual({ SUBJECT_NOTICE_72H: 72 });
    expect(due('PERSONAL_DATA', 1000)).toEqual({ SUBJECT_NOTICE_72H: 72, PIPC_REPORT_72H: 72 });
    expect(control).toMatch(/72시간 안에 알리고, 1천 명 이상/);
    // 부정 예매: 취소 마감 알림 12시간·2시간, 승인 5영업일
    expect(CANCEL_NOTICE_LEADS_MS).toEqual([12 * HOUR_MS, 2 * HOUR_MS]);
    expect(control).toContain('취소 마감 12시간 [가정] 전');
    expect(ACTION_APPROVAL_BUSINESS_DAYS).toBe(5);
    expect(`${control}${forensic}`).toMatch(/5영업일 \[가정\]/);
    // 작은 칸 합치기: 판매 5건, 사건 집계 계정 5개
    expect([PARTNER_REPORT_MIN_CELL, FRAUD_SUMMARY_MIN_CELL]).toEqual([5, 5]);
    expect(policies).toMatch(/5건/);
    // 고객 문의: 하루 10건, 제목 5~50자, 내용 10~2,000자, 14일 뒤 닫힘
    const support = `${policies}${doc('planning/02-requirements.md')}${doc('data.md')}${doc('api/openapi.yaml')}`;
    expect(support).toMatch(/하루 10건/);
    expect(support).toMatch(/14일/);
    expect(support).toContain('grapheme 5~50자');
    expect(support).toContain('grapheme 10~2,000자');
    // 연구 내보내기와 리플레이 파일: ADR-0666으로 없애기로 했고 코드는 F-04-24가 지운다. 그 전까지의 한도는 forensic-replay §6.3에 있다
    expect([RESEARCH_DAILY_LIMIT, RESEARCH_MAX_EVENTS, RESEARCH_MAX_FILE_BYTES / 1024 / 1024]).toEqual([5, 3_000_000, 200]);
    expect(section(forensic, '6.3')).toMatch(/300만[\s\S]*200MB/);
    expect(section(forensic, '6.3')).toContain('계정당 하루 5회');
    // 분석 마감: 단계 일정과 한 회차의 실행 시간 상한(analytics §4.1·§4.2)
    const analytics = doc('features/analytics.md');
    for (const stage of ['R0', 'R1', 'R2', 'R3']) expect(section(analytics, '4.2'), stage).toContain(stage);
    expect(section(analytics, '4.1')).toContain('회차당 실행 시간 상한은 20분');
    // 봇 방어가 기대는 업무 한도(POL-002·010·011·030)
    for (const id of ['POL-002', 'POL-010', 'POL-011', 'POL-030']) filled(row(policies, id), id);
  });

  test('DOC ⑦ [ASVS v5.0.0-16.1.1] 남기는 기록의 목록이 문서에 있고, 접속기록 점검 규칙은 계획 문서의 이름과 코드가 같다', () => {
    const data = doc('data.md');
    for (const table of ['command_event', 'audit_chain', 'provision_ledger', 'incident_filing', 'admin_data_access', 'fraud_case_event', 'evidence_custody_log', 'pseudonymization_log']) expect(data, table).toContain(table);
    const plan = doc('security/internal-management-plan.md');
    for (const rule of ACCESS_FINDING_RULES.filter((r) => r !== 'MANUAL_REVIEW')) expect(plan, rule).toContain(`\`${rule}\``);
    expect(doc('observability.md')).toContain('invAccess');
    expect(doc('features/analytics.md')).toMatch(/silver_read/);
  });

  test('DOC ⑧ [ASVS v5.0.0-2.1.1] [ASVS v5.0.0-2.1.2] 입력 규칙과 여러 칸을 함께 보는 규칙이 문서에 있다: 문의 계약, 조사 파일 형식과 API 표, 사건 전이 표, 분석 품질 검사', () => {
    const schemas = (parse(doc('api/openapi.yaml')) as { components: { schemas: Record<string, { additionalProperties?: boolean; required?: string[]; enum?: string[]; properties?: Record<string, { enum?: string[]; maxLength?: number }> }> } }).components.schemas;
    expect(schemas.InquiryCreate).toMatchObject({ additionalProperties: false, required: ['category', 'title', 'body'] });
    expect(schemas.InquiryCreate!.properties!.title!.maxLength).toBe(200);
    expect(schemas.InquiryCategory!.enum).toHaveLength(12);
    expect(schemas.CaseReply).toMatchObject({ additionalProperties: false, required: ['kind', 'body'] });
    expect(schemas.CaseReply!.properties!.kind!.enum).toEqual(['ANSWER', 'PROGRESS']);
    // 문의 유형이 정하는 CS 건 종류와 닫힌 문의의 규칙(docs/data.md §2)
    const data = doc('data.md');
    for (const kind of ['DISPUTE', 'MINOR_CONTRACT_CANCEL', 'INQUIRY']) expect(data, kind).toContain(kind);
    const forensic = doc('features/forensic-replay.md');
    expect(section(forensic, '6.3')).toContain('| 거절 |');
    expect(section(forensic, '6.7.8')).toContain('/v1/ops/fraud-cases/{caseId}');
    for (const state of ['APPEAL_PENDING', 'DECISION_PENDING', 'ACTIONED', 'CLEARED']) expect(section(forensic, '6.7.4'), state).toContain(state);
    const quality = section(doc('features/analytics.md'), '7');
    for (const word of ['판매 좌석', '커버리지']) expect(quality, word).toContain(word);
  });

  test('DOC ⑨ [ASVS v5.0.0-15.1.3] [ASVS v5.0.0-13.1.3] 오래 걸리는 일과 그 상한, 외부 저장소를 부를 때의 시간 초과와 재시도 규칙이 문서에 있다', () => {
    const load = section(doc('features/forensic-replay.md'), '7.2');
    for (const word of ['60초', '4GB']) expect(load, word).toContain(word);
    const close = section(doc('features/analytics.md'), '4.1');
    expect(close).toContain('한 번에 회차 하나만');
    const architecture = doc('architecture.md');
    const at = architecture.indexOf('시간 초과 기본값');
    expect(at).toBeGreaterThan(0);
    const table = architecture.slice(at, at + 9_000);
    for (const peer of ['PostgreSQL', 'Redis', 'ClickHouse', 'S3']) expect(table, peer).toContain(peer);
  });

  test('DOC ⑩ [ASVS v5.0.0-6.1.1] 관리 계정의 무차별 대입 방어(시도 제한·사람 확인·잠금)가 문서에 있다', () => {
    const admin = section(doc('features/identity.md'), '6');
    expect(admin).toMatch(/사람 확인/);
    expect(admin).toMatch(/잠(금|근|그)/);
    expect(admin).toMatch(/5회|10회|실패/);
  });
});
