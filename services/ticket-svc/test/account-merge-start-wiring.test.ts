// F-05-11-merge ticket-svc 시작 파일의 계정 병합 확인 조립 — Docker 없는 CI 지킴이(소스 경계). 실제 start() 연결은
// test-int/account-merge-start.int.test.ts(T8)가 본다. 계획 docs/review/plans/F-05-11-merge.md §4 'start.ts'·§5 T9, 감독 결정 D-2
// (internal.services에 넣어 서버 가로채기가 내부 토큰만 본다), §3 8(처리 실패 로그는 errorSummary만, 계정 ID·쿼리 매개변수 값 없음).
// 본보기 test/booth-start-wiring.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const SOURCE = readFileSync(new URL('../src/start.ts', import.meta.url), 'utf8');
/** 주석을 뺀 코드(주석 속 이름에 속지 않게) */
const CODE = SOURCE.split('\n')
  .filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*') && !l.trimStart().startsWith('/**'))
  .join('\n');
const START = CODE.slice(CODE.indexOf('export async function start('));

describe('ticket-svc 시작 파일의 계정 병합 확인 조립 [I-T31]', () => {
  test('F-05-11-merge T9-① I-T31 시작 파일이 AccountMergeCheckService를 업무 gRPC 포트에 싣고 내부 토큰 가로채기 목록에 넣으며 실패 로그는 errorSummary만 싣는다', () => {
    // 1) 업무 gRPC 포트에 계약의 서비스 정의를 싣는다(없으면 grpc-js가 UNIMPLEMENTED로 답한다, F-06-1 kind 2차 창 결함)
    expect(/ticketPackage\(\)\.AccountMergeCheckService\.service\b/.test(START), 'ticketPackage().AccountMergeCheckService.service').toBe(true);
    // 2) 유스케이스는 실제 Drizzle 읽기로 조립한다(메모리 짝은 시험 전용)
    expect(/new AccountMergeCheck\(\s*\{/.test(START), 'new AccountMergeCheck({').toBe(true);
    expect(/new DrizzleAccountMergeReads\(\s*database\s*\)/.test(START), 'new DrizzleAccountMergeReads(database)').toBe(true);
    expect(/new MemoryAccountMergeReads\(/.test(START), 'start()가 메모리 짝을 쓰지 않는다').toBe(false);

    // 3) 서버 가로채기(internal.services)가 이 서비스 경로의 내부 토큰을 본다
    const internalAt = START.indexOf('internal: {');
    expect(internalAt, 'startGrpcServer의 internal: {').toBeGreaterThan(-1);
    const internalBlock = START.slice(internalAt, START.indexOf('},', internalAt));
    const servicesList = /services:\s*\[([^\]]*)\]/.exec(internalBlock);
    expect(servicesList, 'internal.services 배열').not.toBeNull();
    expect(servicesList![1]).toContain("'peaket.ticket.v1.AccountMergeCheckService'");

    // 4) 처리 실패 로그: 처리기 조립부터 'AccountMergeCheckService 처리 실패'까지 errorSummary(를 쓰고, err를 그대로 싣지 않는다
    const handlersAt = START.indexOf('accountMergeCheckHandlers(');
    expect(handlersAt, 'accountMergeCheckHandlers(').toBeGreaterThan(-1);
    const messageAt = START.indexOf("'AccountMergeCheckService 처리 실패'", handlersAt);
    expect(messageAt, "'AccountMergeCheckService 처리 실패' 로그").toBeGreaterThan(handlersAt);
    const failureLog = START.slice(handlersAt, messageAt);
    expect(failureLog).toContain('errorSummary(');
    // 드라이버 오류(DrizzleQueryError)를 그대로 실으면 쿼리 매개변수(계정 ID)가 로그에 남는다(계획 M11).
    // `{ err }`·`{ err: err }`·`{ err: e }`처럼 err 칸의 값이 errorSummary( 호출이 아닌 꼴을 모두 막는다(시험 리뷰 RV-04)
    expect(/\berr\s*(?::(?!\s*errorSummary\()|[,}])/.test(failureLog), 'err 칸에 errorSummary 아닌 값').toBe(false);
  });
});
