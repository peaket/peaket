// F-04-21-close 결정 기록·리포트 생성 시험 공용 도우미(계획 docs/review/plans/F-04-21-close.md §3·§4.1).
// 실제 createService(메모리 조립)에 리포트 원천·저장소 경계만 짝 가짜로 끼운다. 결정 도메인·응용·컨트롤러·감사 체인·계약 검사는 진짜다.
// - 리포트 저장소: 진짜 MemoryReportStore를 감싸 '읽지 못함'만 더한다(ReportStore를 implements).
// - 리포트 원천: ReportSource를 implements하는 가짜. recentStageRuns는 포트 주석(계획 §3.3) 그대로
//   '최근 sinceMs 뒤 끝난 STAGE 실행의 (회차, 단계)별 가장 최근 한 줄'을 낸다. 부른 sinceMs는 기록해 시험이 정본 값(7일)으로 단언한다.
// - 시계는 createService의 fakeClock이다. 결정 기록은 플랫폼 시계(CLOCK)로 decidedAt을 찍는다고 본다(계획 §3.2, 시험이 정한 모양).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, fakeClock, type FakeClock } from '@peaket/platform';
import { expect } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  MemoryReportStore,
  storedReportOf,
  type ReportPayload,
  type ReportRuleCheck,
  type ReportSource,
  type ReportStage,
  type ReportStore,
  type StageRun,
  type StoredReport,
} from '../src/modules/reports/index.js';
import { FakeIdentity, quiet } from './support.js';

export const T0 = Date.parse('2026-11-20T01:00:00.000Z');
export const MINUTE = 60_000;
export const DAY = 86_400_000;
/** 계기 회차 A·B와 확인 줄을 받을 회차 C(모두 UUID v7 꼴) */
export const EVENT_A = '0194f041-0000-7000-8000-00000000a0a1';
export const EVENT_B = '0194f041-0000-7000-8000-00000000b0b1';
export const EVENT_C = '0194f041-0000-7000-8000-00000000c0c1';

/** 원문이 감사·로그에 새지 않았는지 찾는 글(요약·결정·되돌릴 조건) */
export const SECRET_SUMMARY = '요약-원문-ZQX1 첫 홀드 성공률이 기준선 밖';
export const SECRET_DECISION = '결정-원문-ZQX2 자동 배정 기본값을 켠다';
export const SECRET_REVERT = '되돌림-원문-ZQX3 두 회차 연속 미달';

/** 계기 규칙 이름(F12 rule_id 꼴). 판의 규칙 판정 줄 */
export const RULE_HIT = 'first_hold_success_rate';
export const RULE_HOLD = 'payment_approval_rate';
export const RULE_MISS = 'sold_out_minutes';

/** 진짜 메모리 저장소를 감싸 '읽지 못함'만 더한 짝 가짜 */
export class SwitchableReportStore implements ReportStore {
  readonly inner = new MemoryReportStore();
  down = false;
  puts: StoredReport[] = [];
  /** 버킷에서 객체를 잃은 판('회차/단계'). get이 없음으로 답하고 put하면 다시 보인다 */
  readonly lost = new Set<string>();
  /** 이 회차들의 put은 던진다(만든 판은 rejected에 남겨 시험이 '결정을 읽은 뒤 실패'였는지 본다) */
  readonly failingPut = new Set<string>();
  readonly rejected: StoredReport[] = [];
  async get(eventId: string, stage: ReportStage): Promise<StoredReport | null> {
    if (this.down) throw new Error('report bucket down');
    if (this.lost.has(`${eventId}/${stage}`)) return null;
    return this.inner.get(eventId, stage);
  }
  async put(report: StoredReport): Promise<void> {
    if (this.down) throw new Error('report bucket down');
    if (this.failingPut.has(report.eventId)) {
      this.rejected.push(report);
      throw new Error('report bucket put failed');
    }
    this.puts.push(report);
    this.lost.delete(`${report.eventId}/${report.stage}`);
    await this.inner.put(report);
  }
}

export interface RecentRun extends StageRun {
  readonly eventId: string;
}

/** ReportSource 짝 가짜. 실행 기록·지금 판을 넣어 두고, 원천 장애와 문(gate)을 만든다 */
export class FakeReportSource implements ReportSource {
  readonly runs: RecentRun[] = [];
  readonly currents = new Map<string, ReportPayload | null>();
  readonly sinceCalls: number[] = [];
  down = false;
  /** eventId별 current() 실패(한 회차 실패가 다음 회차를 막지 않는지 보는 데 쓴다) */
  readonly failingCurrent = new Set<string>();
  /** 설정하면 recentStageRuns가 이 약속이 풀릴 때까지 멈춘다 */
  gate: Promise<void> | undefined;
  /** recentStageRuns에 들어왔음을 알린다 */
  onEnter: (() => void) | undefined;

  addRun(eventId: string, stage: string, result: 'DONE' | 'FAILED' | 'TIMEOUT', finishedAtMs: number): void {
    this.runs.push({ eventId, stage, runId: `${eventId.slice(-4)}-${stage}-${result}-${finishedAtMs}`, result, finishedAtMs, qualityFailed: [] });
  }

  async stageRuns(eventId: string): Promise<readonly StageRun[]> {
    if (this.down) throw new Error('clickhouse down');
    return this.runs.filter((r) => r.eventId === eventId).map(({ eventId: _e, ...run }) => run);
  }

  async current(eventId: string): Promise<ReportPayload | null> {
    if (this.down || this.failingCurrent.has(eventId)) throw new Error('clickhouse down');
    return this.currents.get(eventId) ?? null;
  }

  async recentStageRuns(sinceMs: number): Promise<readonly RecentRun[]> {
    this.sinceCalls.push(sinceMs);
    this.onEnter?.();
    if (this.gate) await this.gate;
    if (this.down) throw new Error('clickhouse down');
    const latest = new Map<string, RecentRun>();
    for (const r of this.runs) {
      if (r.finishedAtMs < sinceMs) continue;
      const k = `${r.eventId}/${r.stage}`;
      const prev = latest.get(k);
      if (!prev || r.finishedAtMs >= prev.finishedAtMs) latest.set(k, r);
    }
    return [...latest.values()];
  }
}

/** 문: 열기 전까지 기다리게 한다(고정 대기 없이 겹침을 만든다) */
export class Gate {
  private release: () => void = () => undefined;
  readonly promise = new Promise<void>((r) => {
    this.release = r;
  });
  open(): void {
    this.release();
  }
}

export function payloadOf(
  eventId: string,
  stage: ReportStage,
  o: { generatedAtMs?: number; metrics?: ReportPayload['metrics']; ruleChecks?: readonly ReportRuleCheck[] } = {},
): ReportPayload {
  return {
    eventId,
    stage,
    generatedAtMs: o.generatedAtMs ?? T0,
    metrics: o.metrics ?? [{ name: RULE_HIT, value: 0.95, numerator: 950, denominator: 1_000, sampleSize: 1_000, final: true }],
    ruleChecks: o.ruleChecks ?? [
      { rule: RULE_HIT, verdict: 'HIT' },
      { rule: RULE_HOLD, verdict: 'HOLD', deferReason: 'QUALITY_FAILED' },
      { rule: RULE_MISS, verdict: 'MISS' },
    ],
    quality: { coverageOk: true },
  };
}

/** 계기 판(저장된 리포트) 하나 */
export function triggerReport(eventId: string, stage: ReportStage = 'R1', o: Parameters<typeof payloadOf>[2] = {}): StoredReport {
  return storedReportOf(payloadOf(eventId, stage, o));
}

export function decisionInput(o: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventId: EVENT_A,
    triggerRule: RULE_HIT,
    triggerStage: 'R1',
    kind: 'PRODUCT',
    summary: SECRET_SUMMARY,
    decision: SECRET_DECISION,
    evidenceStrength: 'MEDIUM',
    expectedEffect: { metric: RULE_HIT, target: '>=0.93', checkAfterEvents: 2 },
    revertCondition: SECRET_REVERT,
    ref: 'POL-040',
    ...o,
  };
}

export type Who = Record<string, string>;
export interface Res {
  readonly status: number;
  readonly headers: Record<string, string | string[] | number | undefined>;
  readonly body: any;
  readonly raw: string;
}

/** 로그 줄을 모으는 목적지 */
export function logSink(): { readonly lines: string[]; readonly stream: Writable } {
  const lines: string[] = [];
  return {
    lines,
    stream: new Writable({
      write(chunk, _e, cb) {
        lines.push(...String(chunk).split('\n').filter(Boolean));
        cb();
      },
    }),
  };
}

export async function decisionWorld(o: { logs?: Writable; env?: Record<string, string> } = {}) {
  const clock: FakeClock = fakeClock({ now: T0 });
  const identity = new FakeIdentity();
  const store = new SwitchableReportStore();
  const source = new FakeReportSource();
  const audit = new MemoryAuditChain();
  const svc = await createService({
    name: 'ops-svc-f0421-close',
    module: AppModule.register({ memory: true, auditChain: audit, reports: { source, store } }),
    env: { PEAKET_ENV: 'ci', ...(o.env ?? {}) },
    clock,
    logDestination: o.logs ?? quiet(),
    adminAuthz: identity,
  });
  const commander = identity.ops('commander');

  const parse = (raw: string): any => {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  };
  const res = (r: { statusCode: number; headers: Record<string, any>; payload: string }): Res => ({ status: r.statusCode, headers: r.headers, body: parse(r.payload), raw: r.payload });

  const create = async (body: Record<string, unknown>, who: Who = commander, key: string | null = randomUUID()): Promise<Res> =>
    res(
      await svc.http.inject({
        method: 'POST',
        url: '/v1/ops/decisions',
        headers: { ...who, 'content-type': 'application/json', ...(key === null ? {} : { 'idempotency-key': key }) },
        payload: JSON.stringify(body),
      }),
    );
  const getOne = async (id: string, who: Who = commander): Promise<Res> => res(await svc.http.inject({ method: 'GET', url: `/v1/ops/decisions/${id}`, headers: who }));
  const list = async (query = '', who: Who = commander): Promise<Res> => res(await svc.http.inject({ method: 'GET', url: `/v1/ops/decisions${query}`, headers: who }));
  const patch = async (id: string, body: Record<string, unknown>, ifMatch: string | null, who: Who = commander): Promise<Res> =>
    res(
      await svc.http.inject({
        method: 'PATCH',
        url: `/v1/ops/decisions/${id}`,
        headers: { ...who, 'content-type': 'application/json', ...(ifMatch === null ? {} : { 'if-match': ifMatch }) },
        payload: JSON.stringify(body),
      }),
    );

  /** 계기 판을 넣고 결정 하나를 만든다(201을 단언하지 않는다. 부르는 쪽이 본다) */
  const seedTrigger = async (eventId: string, stage: ReportStage = 'R1', p: Parameters<typeof payloadOf>[2] = {}) => {
    await store.inner.put(triggerReport(eventId, stage, p));
  };

  return { svc, clock, identity, store, source, audit, commander, create, getOne, list, patch, seedTrigger, close: () => svc.close() };
}

export type DecisionWorld = Awaited<ReturnType<typeof decisionWorld>>;

/** Problem 응답의 type 꼬리(https://…/problems/<name>) */
export const typeOf = (r: Res): string => String((r.body as { type?: unknown })?.type ?? '');

const MISSING = /Cannot find module|ERR_MODULE_NOT_FOUND|Failed to load url|Failed to resolve import|Cannot find package|Unknown file extension/i;

/**
 * 아직 없을 수 있는 모듈을 파일 URL로 가져온다. 없는 파일만 null로 바꾸고 문법·실행 오류는 그대로 던진다
 * (수집 실패를 '실패를 봤다'로 세지 않게, trust-svc test/reassess-support.ts와 같은 꼴).
 */
export async function load<T>(rel: string): Promise<T | null> {
  try {
    return (await import(/* @vite-ignore */ new URL(rel, import.meta.url).href)) as T;
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    if (MISSING.test(message)) return null;
    throw err;
  }
}

export function need<T>(value: T | null | undefined, what: string): T {
  expect(value, `${what}이(가) 없다(계획 §3). 구현 전 기준 트리에서는 이 단언이 실패해야 한다`).not.toBeNull();
  expect(value, `${what}이(가) 없다(계획 §3)`).not.toBeUndefined();
  return value as T;
}

/** 모듈의 공개 심볼. 파일은 있으나 심볼이 없으면 단언 실패 */
export function member<T>(mod: Record<string, unknown>, name: string, file: string): T {
  expect(mod[name], `${file}에 ${name} 공개 심볼이 없다`).not.toBeUndefined();
  return mod[name] as T;
}
