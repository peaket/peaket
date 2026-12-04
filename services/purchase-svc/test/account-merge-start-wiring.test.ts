// F-05-11-merge-purchase purchase-svc 시작 파일의 계정 병합 확인 조립 — Docker 없는 CI 지킴이(소스 경계). 실제 start() 연결은
// test-int/account-merge-start.int.test.ts(T10)가 본다. 계획 docs/review/plans/F-05-11-merge-purchase.md §4 'start.ts'·§5 T11,
// '감독에게' 6(internal.services에 넣어 서버 가로채기가 내부 토큰만 본다)·8(purchase DB가 있을 때만 연다), §3 10(처리 실패 로그는 errorSummary만).
// 본보기 test/start-fraud-grpc.test.ts, services/ticket-svc/test/account-merge-start-wiring.test.ts(F-05-11-merge T9).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/** 주석을 뺀 코드(주석 속 이름에 속지 않게) */
const CODE = readFileSync(fileURLToPath(new URL('../src/start.ts', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
const START = CODE.slice(CODE.indexOf('export async function start('));

/** at 위치의 '{'에 짝이 맞는 '}'의 위치(중괄호 수만 센다) */
function closingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** at이 어떤 `if (database) {` 블록 안에 있는가 */
function insideDatabaseBlock(text: string, at: number): boolean {
  for (const m of text.matchAll(/if \(database\) \{/g)) {
    const open = m.index + m[0].length - 1;
    if (open < at && at < closingBrace(text, open)) return true;
  }
  return false;
}

describe('purchase-svc 시작 파일의 계정 병합 확인 조립 [I-T31]', () => {
  test('F-05-11-merge-purchase T11-① I-T31 시작 파일이 AccountMergeCheckService를 purchase DB 블록 안에서 업무 gRPC 포트에 싣고 내부 토큰 가로채기 목록에 넣으며 실패 로그는 errorSummary만 싣는다', () => {
    // 0) 블록 판정 도구가 맞는지: 이미 DB 블록 안에 있는 탈퇴 참여자 등록으로 확인한다(도구가 틀려 거짓 통과하지 않게)
    const withdrawalAt = START.indexOf('withdrawalParticipantPackage().WithdrawalParticipantService.service');
    expect(withdrawalAt, '탈퇴 참여자 등록(도구 확인용)').toBeGreaterThan(-1);
    expect(insideDatabaseBlock(START, withdrawalAt), '도구 확인: 탈퇴 참여자는 if (database) 안').toBe(true);
    expect(insideDatabaseBlock(START, START.indexOf('bookingRestrictionPackage().BookingRestrictionService.service')), '도구 확인: 예매 제한은 if (database) 밖').toBe(false);

    // 1) 업무 gRPC 포트에 계약의 서비스 정의를 grpcServices.push 안에서 싣는다(없으면 grpc-js가 UNIMPLEMENTED로 답한다, F-06-1 kind 2차 창 결함)
    const defAt = START.indexOf('accountMergeCheckPackage().AccountMergeCheckService.service');
    expect(defAt, 'accountMergeCheckPackage().AccountMergeCheckService.service').toBeGreaterThan(-1);
    const pushAt = START.lastIndexOf('grpcServices.push(', defAt);
    expect(pushAt, 'grpcServices.push 안에서 올린다').toBeGreaterThan(-1);
    expect(defAt - pushAt, '같은 push 호출 안').toBeLessThan(200);
    // 2) purchase DB가 있을 때만 연다('감독에게' 8, 계획 M19)
    expect(insideDatabaseBlock(START, defAt), 'if (database) 블록 안').toBe(true);

    // 3) 유스케이스는 실제 Drizzle 읽기·세션 저장소·계정 묶음·inventory 연장 상수로 조립한다(메모리 짝은 시험 전용)
    const caseAt = START.indexOf('new AccountMergeCheck(');
    expect(caseAt, 'new AccountMergeCheck(').toBeGreaterThan(-1);
    expect(insideDatabaseBlock(START, caseAt), '유스케이스도 if (database) 블록 안').toBe(true);
    const caseOpen = START.indexOf('{', caseAt);
    const caseCall = START.slice(caseAt, closingBrace(START, caseOpen) + 1);
    expect(caseCall).toMatch(/new DrizzleAccountMergeReads\(\s*\{\s*database\b/);
    expect(caseCall).toMatch(/sessions\s*:\s*sessionStore\b/);
    expect(caseCall).toMatch(/new DrizzleMergedAccounts\(/);
    expect(caseCall).toMatch(/holdExtensionMs\s*:\s*HOLD_EXTENSION_MS\b/);
    expect(/new MemoryAccountMergeReads\(/.test(START), 'start()가 메모리 짝을 쓰지 않는다').toBe(false);

    // 4) 서버 가로채기(internal.services)가 이 서비스 경로의 내부 토큰을 본다
    const internalAt = START.indexOf('internal: {');
    expect(internalAt, 'startPurchaseGrpcServer의 internal: {').toBeGreaterThan(-1);
    const servicesList = /services:\s*\[([^\]]*)\]/.exec(START.slice(internalAt));
    expect(servicesList, 'internal.services 배열').not.toBeNull();
    expect(servicesList![1]).toContain("'peaket.purchase.v1.AccountMergeCheckService'");

    // 5) 처리 실패 로그: 처리기 조립부터 'AccountMergeCheckService 처리 실패'까지 errorSummary(를 쓰고, err를 그대로 싣지 않는다
    const handlersAt = START.indexOf('accountMergeCheckHandlers(');
    expect(handlersAt, 'accountMergeCheckHandlers(').toBeGreaterThan(-1);
    const messageAt = START.indexOf("'AccountMergeCheckService 처리 실패'", handlersAt);
    expect(messageAt, "'AccountMergeCheckService 처리 실패' 로그").toBeGreaterThan(handlersAt);
    const failureLog = START.slice(handlersAt, messageAt);
    expect(failureLog).toContain('errorSummary(');
    // 드라이버 오류(DrizzleQueryError)를 그대로 실으면 쿼리 매개변수(계정 ID)가 로그에 남는다(계획 M15).
    // `{ err }`·`{ err: err }`·`{ err: e }`처럼 err 칸의 값이 errorSummary( 호출이 아닌 꼴을 모두 막는다(ticket 묶음 시험 리뷰 RV-04)
    expect(/\berr\s*(?::(?!\s*errorSummary\()|[,}])/.test(failureLog), 'err 칸에 errorSummary 아닌 값').toBe(false);

    // 6) 올린 뒤에 서버를 연다
    expect(START.indexOf('services: grpcServices', defAt), '올린 뒤에 services: grpcServices로 서버를 연다').toBeGreaterThan(defAt);
  });
});
