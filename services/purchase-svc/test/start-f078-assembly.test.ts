// F-07-8 시작 조립 시험(계획 §6 '시험 담당에게': 시작 파일 조립은 시험 조립과 따로 본다, 지시서 '자주 놓친 결함').
// 운영 조립(start.ts·relay-app.ts)에 결제사별 토큰 버킷(R-T52)·정산 다시 계산 알리기(J-T23 ①, ADR-0380)·배상 송금 결과 확정(R-T47 ③)이
// 실제로 꽂히는지 글 경계로 고정한다(start-refund-assembly.test.ts M46과 같은 방식). 실제 프로세스 동작은 bundle 시작 시험 몫이다.
// 시험을 처음 쓴 기준 트리에서는 세 부품이 조립에 없어 실패했다(지금은 조립에 있다).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const source = (file: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${file}`, import.meta.url)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

test('R-T52 ① relay-app.ts·start.ts는 일괄 환불 실행기에 결제사별 토큰 버킷을 만들어 넘긴다(설정 PEAKET_EVENT_REFUND_PG_RATE)', () => {
  for (const file of ['relay-app.ts', 'start.ts']) {
    const s = source(file);
    expect(s, `${file}: 토큰 버킷을 만든다`).toContain('new PgTokenBuckets(');
    expect(s, `${file}: 설정 이름`).toContain('PEAKET_EVENT_REFUND_PG_RATE');
  }
});

test('J-T23 ① relay-app.ts·start.ts는 정산 다시 계산 알리기 어댑터를 payment-svc 내부 HTTP 주소로 만든다', () => {
  for (const file of ['relay-app.ts', 'start.ts']) {
    const s = source(file);
    expect(s, `${file}: 정산 알리기 어댑터`).toContain('new HttpSettlementRecalculation(');
  }
});

test('R-T47 ③ relay-app.ts는 배상 송금 결과 확정을 만들어 일괄 환불 실행기 의존 compensationRefresh로 넘긴다(만들기만 하고 넘기지 않으면 안 됨, TR-09)', () => {
  const r = source('relay-app.ts');
  expect(r).toContain('new RefreshCompensationTransfers(');
  // 만든 인스턴스를 담은 이름(또는 그 자리의 new 식)이 EventRefundService 의존 compensationRefresh로 들어간다
  const made = /(?:const|let)\s+(\w+)\s*=\s*new RefreshCompensationTransfers\(/.exec(r);
  const name = made?.[1];
  const passed =
    name === undefined
      ? /compensationRefresh\s*:\s*new RefreshCompensationTransfers\(/.test(r)
      : new RegExp(String.raw`compensationRefresh\s*:\s*${name}\b`).test(r) || (name === 'compensationRefresh' && /[{,]\s*compensationRefresh\s*[,}]/.test(r));
  expect(passed).toBe(true);
});

test('R-T53 ⑨ relay-app.ts·start.ts는 core-svc 온세일 일정 어댑터로 달력을 만들어 일괄 환불 실행기 의존 onsaleCalendar로 넘긴다(ADR-0404)', () => {
  for (const file of ['relay-app.ts', 'start.ts']) {
    const s = source(file);
    expect(s, `${file}: core-svc 일정 어댑터`).toContain('new HttpCoreOnsaleOpens(');
    expect(s, `${file}: 달력 캐시`).toContain('new CachedOnsaleCalendar(');
    expect(/onsaleCalendar\s*[:,}]/.test(s), `${file}: 실행기 의존 onsaleCalendar`).toBe(true);
  }
});
