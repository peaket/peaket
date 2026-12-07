// 퍼널 단계 issued 셈(OPS-140-S4-S4, F-01-11-s4). 구현 전 시험(test-first)이다.
// 정본: docs/observability.md §5 '처리량 급감 신호'(지표 funnel_stage_total{event_id, stage}, stage issued는 ticket-svc가 낸다).
// 계획: docs/review/plans/F-01-11-s4.md §3.1(FunnelStageSignals: new FunnelStageSignals({ stages }), register(registry), count(eventId, stage),
//       0으로 미리 만들지 않음)·§3.2 표 issued 줄(주문·발권 세대의 새 발권이 커밋된 뒤 주문마다 한 번, ticket-service.ts issue의 결과가 새 발권일 때.
//       같은 주문·세대의 되풀이 발권과 실패는 세지 않음, 셈은 커밋 뒤)·§5.4 S4.
// 시험이 정한 연결 자리:
// - 발권 유스케이스 TicketService의 생성자 인자 객체(TicketServiceDeps)에 새 선택지 `funnel`로 FunnelStageSignals({ stages: ['issued'] })를 넘긴다.
//   (AppModule.register는 이미 만든 TicketService를 받으므로 그 앞의 생성자가 경계다.)
// - 시작 파일 src/start.ts(TicketService를 만드는 유일한 파일)는 그 객체를 하나 만들어 서비스 레지스트리(service.metrics.registry)에 붙이고
//   new TicketService({ ..., funnel })로 넘긴다. TicketService는 createService보다 먼저 만들어지므로 붙이기는 서비스를 만든 뒤 따로 해도 된다.
// 저장소는 기존 메모리 구현(MemoryTicketStore)이고 발권 로직은 진짜다. 값은 서비스 지표 묶음(PlatformMetrics)의 긁기 글에서 funnel_stage_total 줄을 읽어 정확한 값까지 본다.
// 열어 둔 것: 같은 주문의 다음 발권 세대(입금 오류 뒤 재발권)를 다시 셀지는 계획 §3.2가 '주문마다 한 번'과 '주문·세대의 새 발권' 사이에서 정하지 않아 여기서 보지 않는다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakeClock, FunnelStageSignals, PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryTicketStore } from '../src/modules/ticket/adapters/memory-ticket-store.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import type { IssueStoreInput } from '../src/modules/ticket/domain/ports.js';
import { type IssueTicketsInput, type IssueTicketsResult, TicketConflictError, TicketInputError, TicketIssueBlockedError, type TicketRecord } from '../src/modules/ticket/domain/ticket.js';

const NOW = Date.parse('2026-12-08T03:00:00.000Z');
/** 회차 ID(UUID 꼴) */
const E1 = '0193f0a1-7c2e-7a00-8000-0000000000e1';
const E2 = '0193f0a1-7c2e-7a00-8000-0000000000e2';
const ACCOUNT = '0193f0a1-7c2e-7a00-8000-0000000000a1';
const order = (n: number): string => `0193f0a1-7c2e-7a00-8001-${String(n).padStart(12, '0')}`;
const seat = (n: number): string => `0193f0a1-7c2e-7a00-8002-${String(n).padStart(12, '0')}`;

interface FunnelLine {
  readonly eventId: string;
  readonly stage: string;
  readonly value: number;
}

/** 긁기 글의 funnel_stage_total 줄(라벨이 event_id·stage 둘뿐인지도 본다) */
async function funnelLines(registry: PlatformMetrics['registry']): Promise<FunnelLine[]> {
  const out: FunnelLine[] = [];
  for (const line of (await registry.metrics()).split('\n')) {
    const m = /^funnel_stage_total\{([^}]*)\} (\S+)$/.exec(line);
    if (!m) continue;
    const labels = Object.fromEntries([...m[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1]!, x[2]!]));
    expect(Object.keys(labels).sort()).toEqual(['event_id', 'stage']);
    out.push({ eventId: labels.event_id!, stage: labels.stage!, value: Number(m[2]) });
  }
  return out.sort((a, b) => `${a.eventId}/${a.stage}`.localeCompare(`${b.eventId}/${b.stage}`));
}

/** 커밋이 실패하는 저장소(메모리 구현 그대로에 issue만 던진다) */
class CommitFailingStore extends MemoryTicketStore {
  override async issue(_input: IssueStoreInput, _candidates: readonly TicketRecord[]): Promise<IssueTicketsResult> {
    throw new Error('발권 트랜잭션 커밋 실패');
  }
}

function harness(store: MemoryTicketStore = new MemoryTicketStore()) {
  const clock = fakeClock({ now: NOW });
  const metrics = new PlatformMetrics('ticket-svc');
  const funnel = new FunnelStageSignals({ stages: ['issued'] });
  expect(funnel.register(metrics.registry)).toBe(funnel);
  return { registry: metrics.registry, store, service: new TicketService({ store, clock, funnel }) };
}

const issue = (over: Partial<IssueTicketsInput> = {}): IssueTicketsInput => ({ orderId: order(1), eventId: E1, payerAccountId: ACCOUNT, seatIds: [seat(1), seat(2)], issueGeneration: 0, ...over });

describe('OPS-140-S4-S4 발권의 issued 셈', () => {
  test('OPS-140-S4-S4 ① 좌석 둘인 주문의 새 발권은 좌석 수와 상관없이 그 회차의 issued를 1 올린다', async () => {
    const h = harness();
    const r = await h.service.issue(issue());
    expect(r.replayed).toBe(false);
    expect(r.tickets).toHaveLength(2);
    expect(await funnelLines(h.registry)).toEqual([{ eventId: E1, stage: 'issued', value: 1 }]);
  });

  test('OPS-140-S4-S4 ② 같은 주문·세대의 되풀이 발권(좌석 차례만 다름)은 그대로 1이다', async () => {
    const h = harness();
    await h.service.issue(issue());
    const again = await h.service.issue(issue({ seatIds: [seat(2), seat(1)] }));
    expect(again.replayed).toBe(true);
    await h.service.issue(issue());
    expect(await funnelLines(h.registry)).toEqual([{ eventId: E1, stage: 'issued', value: 1 }]);
  });

  test('OPS-140-S4-S4 ③ 주문마다 하나씩 세고 회차는 따로 센다(E1 주문 둘 → 2, E2 주문 하나 → 1)', async () => {
    const h = harness();
    await h.service.issue(issue());
    await h.service.issue(issue({ orderId: order(2), seatIds: [seat(3), seat(4), seat(5)] }));
    await h.service.issue(issue({ orderId: order(3), eventId: E2, seatIds: [seat(6)] }));
    expect(await funnelLines(h.registry)).toEqual([
      { eventId: E1, stage: 'issued', value: 2 },
      { eventId: E2, stage: 'issued', value: 1 },
    ]);
  });

  test('OPS-140-S4-S4 ④ 실패한 발권은 세지 않는다: 같은 주문·세대의 다른 내용, 막힌 주문, 입력 오류', async () => {
    const h = harness();
    await h.service.issue(issue());
    await expect(h.service.issue(issue({ seatIds: [seat(1)] }))).rejects.toBeInstanceOf(TicketConflictError);

    await h.service.blockIssue({ orderId: order(2), nowMs: NOW });
    await expect(h.service.issue(issue({ orderId: order(2), eventId: E2 }))).rejects.toBeInstanceOf(TicketIssueBlockedError);
    await expect(h.service.issue(issue({ orderId: order(3), eventId: E2, seatIds: [] }))).rejects.toBeInstanceOf(TicketInputError);

    expect(await funnelLines(h.registry)).toEqual([{ eventId: E1, stage: 'issued', value: 1 }]);
  });

  test('OPS-140-S4-S4 ⑤ 저장소 커밋이 실패하면 세지 않는다', async () => {
    const h = harness(new CommitFailingStore());
    await expect(h.service.issue(issue())).rejects.toThrow('발권 트랜잭션 커밋 실패');
    expect(await funnelLines(h.registry)).toEqual([]);
  });
});

// ---- 시작 파일 조립(소스 경계, services/queue-svc/test/reassess-grpc.test.ts 끝 사례와 같은 꼴) ----

/** 주석을 뺀 시작 파일 글 */
const startSource = (): string =>
  readFileSync(fileURLToPath(new URL('../src/start.ts', import.meta.url)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//'))
    .join('\n');

/** `needle(`로 시작하는 호출의 괄호 안 글(짝 괄호까지). 없으면 undefined */
function callArgs(code: string, needle: string): string | undefined {
  const at = code.indexOf(needle);
  if (at < 0) return undefined;
  const open = at + needle.length - 1;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') depth += 1;
    else if (code[i] === ')') {
      depth -= 1;
      if (depth === 0) return code.slice(open + 1, i);
    }
  }
  return undefined;
}

/** 인자 객체가 funnel 키로 그 이름을 넘기는가(이름이 funnel이면 줄인 꼴도 된다) */
const passesFunnel = (args: string, name: string): boolean =>
  new RegExp(String.raw`(?:^|[{,\s])funnel\s*:\s*${name}\b`).test(args) || (name === 'funnel' && /(?:^|[{,\s])funnel\s*(?=[,}])/.test(args));

describe('OPS-140-S4-S4 조립', () => {
  test('OPS-140-S4-S4 ⑥ start.ts는 issued 단계만 가진 퍼널 셈 하나를 서비스 레지스트리에 붙이고 TicketService에 funnel로 넘긴다', () => {
    const code = startSource();
    expect(code.match(/new FunnelStageSignals\(/g)).toHaveLength(1);
    const made = /(?:const|let)\s+(\w+)\s*=\s*new FunnelStageSignals\(\s*\{\s*stages:\s*\[\s*['"]issued['"]\s*\]/.exec(code);
    expect(made?.[1]).toMatch(/^\w+$/);
    const name = made![1]!;
    // 따로 붙이든(name.register(...)) 만들며 잇든(new FunnelStageSignals({...}).register(...)) 서비스 레지스트리여야 한다
    const registered =
      new RegExp(String.raw`\b${name}\.register\(\s*service\.metrics\.registry\s*\)`).test(code) ||
      /new FunnelStageSignals\(\s*\{[^)]*\}\s*\)\s*\.register\(\s*service\.metrics\.registry\s*\)/.test(code);
    expect(registered).toBe(true);
    const serviceArgs = callArgs(code, 'new TicketService(');
    expect(serviceArgs).toBeTypeOf('string');
    expect(passesFunnel(serviceArgs!, name)).toBe(true);
  });
});
