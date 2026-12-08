// J-T32 SCR-049 정산 지급 연결 화면(BAT-630 LCH-110, d5 §7.10, settlement §9, ASVS 8.2.1·8.2.2).
// 실제 API 함수·역할·재인증·승인 기한·보류 사유·계좌 끝 4자리·KYC 예고를 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./ConnectedPage.tsx');
const model = read('../model/settlement-payout.ts');
const routePage = read('./Page.tsx');

test('J-T32 ① 지급일 탭은 실제 묶음 목록·정산서·미수금 API를 부르고 승인 기한을 보인다', () => {
  for (const name of ['listOpsPayoutBatches', 'getOpsPayoutBatch', 'listOpsSettlements', 'listOpsReceivables', 'listOpsApprovalRequests']) {
    assert.match(page, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(page, /import\('@peaket\/api-client\/endpoints\/ops'\)/);
  assert.match(page, /ensureConsoleApi\(/);
  assert.match(page, /payoutDate/);
  assert.match(page, /approvalDueAt|승인 기한/);
  assert.match(page, /statementCount|건수/);
  assert.match(page, /totalAmount|합계/);
});

test('J-T32 ② 상세는 정산서·지급 건·보류 사유·계좌 끝 4자리·KYC 예고를 보인다', () => {
  assert.match(page, /getOpsPayoutBatch\(/);
  assert.match(page, /statements/);
  assert.match(page, /payouts/);
  assert.match(page, /holds/);
  assert.match(page, /holdReason/);
  assert.match(page, /payoutAccountLast4/);
  assert.match(page, /kycNotice|KYC 예고/);
  assert.match(page, /balanceConfirmed|잔액 확인/);
  assert.match(page, /role="button"[\s\S]{0,200}tabIndex=\{0\}/);
  assert.match(page, /onKeyDown/);
});

test('J-T32 ③ viewer는 읽기, operator는 확인 요청·실행 기록, commander는 재인증 뒤 승인·반려, CS는 차단한다', () => {
  assert.match(page, /canApprove\(/);
  assert.match(page, /canRequest\(/);
  assert.match(page, /canRecordExecution\(/);
  assert.match(page, /ReauthDialog/);
  assert.match(page, /createOpsApprovalRequestApproval/);
  assert.match(page, /createOpsApprovalRequestRejection/);
  assert.match(page, /createOpsPayoutBatch\(/);
  assert.match(page, /createOpsPayoutBatchPortoneExecution\(/);
  assert.match(model, /role === 'operator' \|\| role === 'commander'/);
  assert.match(model, /export function canApprove[\s\S]{0,80}role === 'commander'/);
  assert.match(model, /cs_agent/);
  assert.match(model, /cs_lead/);
  assert.match(page, /403|권한 없음|CS 담당자|NoAccess/);
});

test('J-T32 ④ 디자인 보드는 ?state= 미리보기에만 남기고 실제 경로는 연결 화면을 쓴다', () => {
  assert.match(routePage, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(routePage, /function BoardPage/);
});

test('J-T32 ⑥ 연결 화면은 확인 → 공용 재인증(act APPROVAL) → 해당 ops 경로를 재인증 토큰·멱등 키 머리와 함께 한 번 부르고 성공하면 그 줄을 다시 그린다', () => {
  for (const name of [
    'createOpsReceivableGuaranteeCollection',
    'createOpsReceivableBilling',
    'createOpsReceivableCollection',
    'createOpsReceivableWriteOff',
  ]) {
    assert.match(page, new RegExp(`\\b${name}\\(`), `${name} 호출이 없다`);
  }

  // 미수금 동작의 재인증은 공용 부품에 act="APPROVAL"과 그 동작 설명을 넘긴다(계획 §0.3·§3.3).
  // 지급 승인 대화상자와 같은 부품을 쓰더라도, 두 값을 함께 넘긴 호출이 하나는 있어야 한다.
  const reauthStarts = [...page.matchAll(/<ReauthDialog\b/g)].map((m) => m.index);
  assert.ok(reauthStarts.length >= 1, 'ReauthDialog를 쓰지 않는다');
  const reauthBlocks = reauthStarts.map((start, i) => page.slice(start, Math.min(start + 800, reauthStarts[i + 1] ?? page.length)));
  assert.ok(
    reauthBlocks.some((block) => /act="APPROVAL"/.test(block) && /description=/.test(block)),
    '미수금 재인증에 act="APPROVAL"과 동작을 설명하는 description을 함께 넘기지 않는다',
  );

  // 머리: 멱등 키와 재인증 토큰(guidelines §4, d5 §7.10).
  assert.match(page, /'Idempotency-Key'/);
  assert.match(page, /'x-reauth-token'/);

  // 성공하면 응답의 receivable로 그 줄만 다시 그린다.
  assert.match(page, /receivableResult\(/);
  assert.match(page, /setReceivables\(/);

  // 확인 전 검증·요청 본문·다시 시도 키는 모델 함수가 정한다(계획 §3.2·§3.3).
  assert.match(page, /receivableFormError\(/);
  assert.match(page, /receivableBody\(/);
  assert.match(page, /receivableKeyAfter\(/);

  // 확인 대화상자를 열 때 멱등 키를 한 번 만든다(계획 §3.3 상태 { row, kind, form, key, error, busy }).
  assert.match(page, /key:\s*newKey\(\)/);

  // 실행 중에는 두 번 부르지 않는다.
  assert.match(page, /if \([^\n]*busy[^\n]*\) return;/);
});

test('J-T32 ⑦ 409를 받으면 목록을 다시 읽고 422·403·503은 확인 대화상자에 남긴다', () => {
  assert.match(page, /receivableProblem\(/, 'receivableProblem으로 오류를 나누지 않는다');
  assert.match(page, /\.reload\b/, '409의 reload를 읽지 않는다');
  assert.match(page, /await load\(\)/, '409에서 목록을 다시 읽지 않는다');
  assert.match(page, /\.close\b/, 'close를 읽지 않는다');
  assert.match(page, /\.focus\b/, 'focus를 읽지 않는다');
  assert.match(page, /(\.focus\(\)|autoFocus)/, '422에서 칸에 초점을 주지 않는다');
});

test('J-T32 ⑧ 연결 화면은 휴대폰 배치에서 미수금 표에 동작을 넘기지 않는다', () => {
  assert.match(page, /useLayout\(\)/, '연결 화면이 배치를 읽지 않는다');
  assert.match(page, /<ReceivableTable\b/, '미수금 표 부품을 쓰지 않는다');
  assert.match(page, /layout=\{layout\}/, '미수금 표에 배치를 넘기지 않는다');
  assert.doesNotMatch(page, /receivables\.slice\(0,\s*8\)/, '미수금 8줄 자르기가 남아 있다');
  assert.match(page, /listOpsReceivables\(\{\s*limit:\s*100\s*\}\)/, '미수금 목록을 limit 100으로 읽지 않는다');
});
