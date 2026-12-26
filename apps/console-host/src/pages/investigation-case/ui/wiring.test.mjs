// F-04-15 SCR-071 사건 작업대 운영 경로 배선 시험(동결 로컬, LCH-310).
// 실제 사건·그래프·소명·조치·증거 API만 부르고, IP 원문은 화면 상태에만 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('UI-01 SCR-071 운영 경로는 실제 사건·그래프·소명·조치·증거 API를 부르고 목업을 가져오지 않는다', () => {
  const page = pageSource(new URL('../', import.meta.url));
  const queries = read('../model/case-queries.ts');
  for (const name of ['getOpsFraudCase', 'getOpsFraudCaseGraph', 'createOpsFraudCaseIpReveal', 'createOpsFraudCaseAppealRequest', 'createOpsFraudCaseActionRequest', 'createOpsFraudCaseClearance', 'createOpsFraudCaseEvidenceBundle', 'listOpsEvidenceBundles', 'getOpsEvidenceBundle', 'createOpsEvidenceBundleExport', 'createOpsEvidenceBundleHoldChange', 'createOpsEvidenceBundleHoldEndRequest']) {
    assert.match(page + queries, new RegExp(`\\b${name}\\s*\\(`), `${name} 호출식이 없다`);
  }
  for (const query of ['fraudCaseQuery(caseId)', 'fraudCaseGraphQuery(caseId)', 'evidenceBundlesQuery(']) assert.ok(page.includes(`useQuery({ ...${query}`), `${query} 배선이 없다`);
  assert.match(page, /import\('@peaket\/api-client\/endpoints\/investigations'\)/);
  assert.match(read('../../../shared/api/ops-read.ts'), /ensureConsoleApi\(\)/);
  assert.match(page, /await load\(/);
  assert.match(queries, /mapCaseDetail\(/);
  assert.match(queries, /mapGraph\(/);
  // LinkGraph는 미리보기 보드만 그리는 그림이라 시안 자료의 타입을 읽는다. 운영 화면은 그것도 가져오지 않는다
  assert.doesNotMatch(page, /from ['"]\.\/LinkGraph['"]/);
  assert.doesNotMatch(page.replace(read('./LinkGraph.tsx').replaceAll('\r\n', '\n'), ''), /from ['"][^'"]*entities\/fraud-case/);
  // IR-01: 그래프·IP 원문은 실제 경로로 받고, 연 원문은 고른 점 모두를 화면 상태에 둔다.
  assert.match(queries, /getOpsFraudCaseGraph\(/);
  assert.match(page, /createOpsFraudCaseIpReveal\(/);
  assert.match(page, /items\.map\(/);
  assert.doesNotMatch(page, /items\?\.find\(\(x\) => x\.ip\)/);
  // IR-02: 사건 고치기(PATCH)와 계정·사건 기록 표시
  assert.match(page, /updateOpsFraudCase\(/);
  assert.match(page, /members\.map\(/);
  assert.match(page, /events\.map\(/);
  // IR-13: 묶음 상세와 내보내기 응답을 화면에 쓴다.
  assert.match(page, /setBundleDetail\(/);
  assert.match(page, /content-disposition/i);
  assert.match(page, /createObjectURL\(/);
});

test('SCR-071 소명 요청은 확인 대화상자를 거치고, 보존 근거·자료 요청 번호를 적을 칸이 있다', () => {
  const page = pageSource(new URL('../', import.meta.url));
  // 단추는 대화상자만 열고, 보내기는 대화상자의 단추만 한다
  assert.match(page, /onClick=\{onAskAppeal\}>소명 요청</);
  assert.match(page, /onAskAppeal=\{appeal\.open\}/);
  assert.equal((page.match(/appeal\.send\(\)/g) ?? []).length, 1);
  assert.equal((page.match(/onClick=\{onSend\}/g) ?? []).length, 1);
  for (const label of ['보존 근거', '자료 요청 번호', '내보내기 사유']) assert.ok(page.includes(label), label);
  assert.match(page, /evidence\.edit\(bundleId, \{ basis: e\.target\.value \}\)/);
  for (const kind of ['AUTHORITY', 'PROMOTER', 'COMPLAINT']) assert.ok(page.includes(`evidence.exportAs(bundleId, '${kind}')`), kind);
});

test('UI-01 SCR-071 보드 미리보기는 __PREVIEW__와 ?state=에만 남는다', () => {
  const route = read('./Page.tsx');
  assert.match(route, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(route, /function BoardPage/);
});

test('UI-03 IP 원문은 화면 상태에만 두고 이탈·숨기기에서 지우며 저장소·URL에 쓰지 않는다', () => {
  const page = pageSource(new URL('../', import.meta.url));
  assert.match(page, /useState/);
  // 사건을 옮기거나 떠나면 상태째 사라진다(눌러 보는 시험은 case-reads.test.mjs의 UI-03)
  assert.match(page, /<CaseWorkspace key=\{caseId\}/);
  assert.match(page, /onClick=\{reveal\.hide\}>원문 숨기기</);
  assert.match(page, /hide: \(\) => setRevealed\(null\)/);
  assert.doesNotMatch(page, /sessionStorage|localStorage|indexedDB/i);
  assert.doesNotMatch(page, /window\.location[^\n]*ip/i);
  assert.doesNotMatch(page, /console\.(log|info|warn|error)\([^\n]*\bip\b/i);
  assert.doesNotMatch(page, /useRef\([^)]*\)[\s\S]{0,80}revealed/i);
});
