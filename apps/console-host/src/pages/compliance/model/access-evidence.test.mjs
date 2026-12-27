// SCR-032 접속기록 점검 탭의 이상 건 근거 화면 모델 시험(F-06-5 잔여 2026-12-03, OPS-275 ㉑, C-T24, ADR-0405 결정 3).
// 정본: openapi AccessFindingEvidence(칸 열 개, accessIds 100개·sourceNetworks 20개 상한, kstHours는 OFF_HOURS만·sourceNetworks는 OUTSIDE_IP만),
// docs/data.md access_finding_evidence(접속지 원문·사유·대상 팬 계정은 넣지 않는다), getOpsComplianceAccessFindingEvidence 403·404.
// 응답 모양은 ops-svc 실제 경로 시험(services/ops-svc/test/access-finding-evidence-http.test.ts OPS-275 ⑯)이 받은 값에서 가져왔다.
// 칸 이름·오류 글은 계획 F-06-5 '잔여 — 콘솔 이상 건 근거'의 [가정]이다. 구현 전 트리에는 model/access-evidence.ts가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const load = () => import('./access-evidence.ts');
const FINDING = '0194f275-0000-7000-8000-00000000f001';
const ACCESS_1 = '0194f275-0000-7000-8000-00000000a001';
const ACCESS_2 = '0194f275-0000-7000-8000-00000000a002';
const SERVER = {
  findingId: FINDING,
  rule: 'OUTSIDE_IP',
  accessCount: 2,
  targetCountTotal: 2,
  firstOccurredAt: '2026-12-02T17:00:00.000Z',
  lastOccurredAt: '2026-12-02T18:00:00.000Z',
  accessIds: [ACCESS_1, ACCESS_2],
  kstHours: [],
  sourceNetworks: ['198.51.100.0/24'],
  updatedAt: '2026-12-03T03:00:00.000Z',
};

test('OPS-275 ㉑-1 findingEvidenceOf는 계약 칸 열 개만 옮기고, 섞여 온 접속지 원문·사유·대상 계정 칸은 버린다', async () => {
  const { findingEvidenceOf } = await load();
  const v = findingEvidenceOf({ ...SERVER, sourceIp: '198.51.100.23', ip: '198.51.100.23', reason: '야간 조회', targetAccountId: 'fan-1', subjectAccountId: 'adm-1' });
  assert.deepEqual(v, SERVER);
  for (const k of ['sourceIp', 'ip', 'reason', 'targetAccountId', 'subjectAccountId']) assert.equal(Object.hasOwn(v, k), false, k);
});

test('OPS-275 ㉑-2 가린 대역(IPv4 /24·IPv6 /48·unknown)만 남기고 원문 IP나 다른 길이의 대역은 버린다', async () => {
  const { findingEvidenceOf } = await load();
  const v = findingEvidenceOf({
    ...SERVER,
    sourceNetworks: ['198.51.100.0/24', '198.51.100.23', '198.51.100.23/32', '10.0.0.0/8', '2001:db8:1::/48', '2001:db8:1::5', '2001:db8::/32', 'unknown', 7, '999.1.1.0/24'],
  });
  assert.deepEqual(v.sourceNetworks, ['198.51.100.0/24', '2001:db8:1::/48', 'unknown']);
});

test('OPS-275 ㉑-3 시간대는 0~23 정수만 겹침 없이 오름차순, 접속기록 ID는 글자만 100개까지다', async () => {
  const { findingEvidenceOf } = await load();
  const ids = Array.from({ length: 105 }, (_, i) => `0194f275-0000-7000-8000-${String(i).padStart(12, '0')}`);
  const v = findingEvidenceOf({ ...SERVER, rule: 'OFF_HOURS', kstHours: [23, 1, 1, 24, -1, 2.5, '3', 0], accessIds: [...ids, 9] });
  assert.deepEqual(v.kstHours, [0, 1, 23]);
  assert.equal(v.accessIds.length, 100);
  assert.deepEqual(v.accessIds.slice(0, 2), ids.slice(0, 2));
});

test('OPS-275 ㉑-4 모양이 틀린 응답(객체 아님·ID 없음·건수 0·시각 틀림)은 null이다', async () => {
  const { findingEvidenceOf } = await load();
  for (const bad of [null, 'x', [], { ...SERVER, findingId: 1 }, { ...SERVER, accessCount: 0 }, { ...SERVER, accessCount: 1.5 }, { ...SERVER, targetCountTotal: -1 }, { ...SERVER, firstOccurredAt: 'yesterday' }, { ...SERVER, updatedAt: undefined }]) {
    assert.equal(findingEvidenceOf(bad), null, JSON.stringify(bad));
  }
});

test('OPS-275 ㉑-5 evidenceFieldsOf는 규칙·건수·KST 시각·대역을 글로 옮기고, 해당 없는 칸(시간대·대역)은 빼며 원문 IP가 없다', async () => {
  const { findingEvidenceOf, evidenceFieldsOf } = await load();
  const outside = evidenceFieldsOf(findingEvidenceOf(SERVER));
  assert.deepEqual(outside, [
    { label: '규칙', value: '허용 IP 밖' },
    { label: '걸린 접속기록', value: '2건' },
    { label: '대상 건수 합', value: '2건' },
    { label: '처음 접근', value: '2026-12-03 02:00 KST' },
    { label: '마지막 접근', value: '2026-12-03 03:00 KST' },
    { label: '허용 IP 밖 접속 대역', value: '198.51.100.0/24' },
    { label: '접속기록 ID', value: '2개' },
    { label: '근거 갱신', value: '2026-12-03 12:00 KST' },
  ]);
  const offHours = evidenceFieldsOf(findingEvidenceOf({ ...SERVER, rule: 'OFF_HOURS', accessCount: 3, targetCountTotal: 41, kstHours: [23, 1], sourceNetworks: [], accessIds: [ACCESS_1] }));
  assert.deepEqual(
    offHours.map((f) => f.label),
    ['규칙', '걸린 접속기록', '대상 건수 합', '처음 접근', '마지막 접근', '근무 시간 밖 시각(KST)', '접속기록 ID', '근거 갱신'],
  );
  assert.equal(offHours.find((f) => f.label === '근무 시간 밖 시각(KST)').value, '01시 · 23시');
  assert.equal(offHours.find((f) => f.label === '대상 건수 합').value, '41건');
  const unknown = evidenceFieldsOf(findingEvidenceOf({ ...SERVER, sourceNetworks: ['unknown'] }));
  assert.equal(unknown.find((f) => f.label === '허용 IP 밖 접속 대역').value, '알 수 없음');
});

test('OPS-275 ㉑-6 근거 읽기 오류 글: 403은 commander 안내, 404는 자동 탐지 근거 없음, 그 밖은 공용 글이다', async () => {
  const { evidenceProblemMessage } = await load();
  assert.equal(evidenceProblemMessage({ status: 403, type: 'access-review-forbidden' }), '이상 건 근거는 commander만 봅니다');
  assert.equal(evidenceProblemMessage({ status: 404, type: 'access-finding-evidence-not-recorded' }), '이 이상 건에는 자동 탐지 근거가 없습니다(수동 검토 건 등)');
  assert.equal(evidenceProblemMessage({ status: 404, type: 'not-found' }), '이상 건을 찾을 수 없습니다. 목록을 새로 고쳐 주세요');
  assert.equal(evidenceProblemMessage({ status: 503, type: 'unavailable' }), '지금은 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
  assert.equal(evidenceProblemMessage({}), '요청을 마치지 못했습니다. 잠시 뒤 다시 시도해 주세요');
});
