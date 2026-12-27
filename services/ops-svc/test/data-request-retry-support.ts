// 자료 요청 다시 뽑기 시험의 공용 무대(F-03-8-ops-retry, 계획 docs/review/plans/F-03-8-ops-retry.md §3.1·§5, 감독 결정 R-1~R-3).
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - 가짜는 경계 포트뿐이다: 원천(AuthoritySubjectSource·AuthorityRowSource = identity gRPC 경계), 재인증(identity 경계), 시계, 파일 저장소를 끄는 스위치.
//   DataRequests·AuthorityExtraction(한 번 더 보기·CSV)·MemoryComplianceRecords·MemoryComplianceDocumentBlobs·감사 체인(AuditCompliance + MemoryAuditChain)은 진짜다.
// - 원천 가짜는 문(Gate)으로 호출을 붙잡을 수 있다. 시험은 '원천에 들어왔다(entered)'를 기다린 뒤 다른 파드를 돌린다(고정 대기 없음).
// - 파드 둘은 같은 저장소·파일 저장소·감사 체인·시계를 나눠 쓰고, 원천·추출기·신호 기록만 따로 갖는다(서버 두 대 흉내).
import { randomUUID } from 'node:crypto';
import { fakeClock, type FakeClock } from '@peaket/platform';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  AuditCompliance,
  AuthorityExtraction,
  DataRequests,
  MemoryComplianceDocumentBlobs,
  MemoryComplianceRecords,
  type AuthorityExtractionLog,
  type AuthorityExtractor,
  type AuthorityQuery,
  type AuthorityRow,
  type AuthorityRowSource,
  type AuthoritySubjectSource,
  type ComplianceDocumentBlobs,
  type ComplianceReauth,
  type DataItemKind,
  type DataRequestStatus,
  type DataRequestSubject,
} from '../src/modules/compliance/index.js';

export const NOW = Date.parse('2026-12-05T00:00:00.000Z');
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
/** 선점 창(감독 결정 R-2: 2분 [가정]). 코드 상수를 가져오지 않고 계획 값을 적는다 */
export const CLAIM_WINDOW_MS = 2 * MINUTE;
export const P_FROM = Date.parse('2026-11-01T00:00:00.000Z');
export const P_TO = Date.parse('2026-12-01T00:00:00.000Z');
export const REASON = '필요 최소 범위 CT78';
export const iso = (ms: number) => new Date(ms).toISOString();

/** 결과 신호 값(계획 §3.1, 감독 결정 R-3: 정본 제안 넷 + storage-error) */
export type ExtractResult = 'ok' | 'source-error' | 'out-of-scope' | 'over-limit' | 'storage-error';

// 대상 계정. X는 남(범위 밖 행 흉내에만 쓴다)
export const T1 = '0194c3a0-0000-7000-8000-0000000000a1';
export const T2 = '0194c3a0-0000-7000-8000-0000000000a3';
export const X = '0194c3a0-0000-7000-8000-0000000000b1';
export const T1_PHONE = '010-1111-0000';
const ACCOUNTS = new Map<string, { phone: string; email: string }>([
  [T1, { phone: T1_PHONE, email: 't1@example.com' }],
  [T2, { phone: '010-2222-3333', email: 't2@example.com' }],
  [X, { phone: '010-9999-8888', email: 'x@example.com' }],
]);

/** 원천 호출을 붙잡는 문. open이면 지나가고 fail이면 그 오류로 던진다 */
export class Gate {
  readonly promise: Promise<void>;
  open!: () => void;
  fail!: (e: Error) => void;
  constructor() {
    this.promise = new Promise<void>((resolve, reject) => {
      this.open = () => resolve();
      this.fail = reject;
    });
    // 아무도 기다리지 않을 때 처리 안 된 거부로 남지 않게 한다(기다리는 쪽은 그대로 거부를 받는다)
    this.promise.catch(() => undefined);
  }
}

/**
 * identity 원천 포트의 메모리 가짜: 계정 ID 대상자를 그 계정으로 잇고, 통신이용자정보 행을 묻는 계정만큼 준다(정본대로 거른 행).
 * down이면 던지고, failFor의 요청이면 던지며, extra는 범위 밖 행을 더한다(자료 주인 결함 흉내). hold(gate)로 다음 호출들을 문 앞에 붙잡는다.
 */
export class FakeAccountSource implements AuthoritySubjectSource, AuthorityRowSource {
  /** 원천 호출(잇기·셈·쪽) 수 */
  calls = 0;
  /** 잇기 호출을 받은 요청 ID(차례대로) */
  readonly resolvedFor: string[] = [];
  down = false;
  readonly failFor = new Set<string>();
  extra: AuthorityRow[] = [];
  entered: Promise<void> = Promise.resolve();
  #gate: Gate | undefined;
  #markEntered: (() => void) | undefined;

  hold(gate: Gate): void {
    this.#gate = gate;
    this.entered = new Promise<void>((resolve) => {
      this.#markEntered = resolve;
    });
  }

  async #pass(): Promise<void> {
    this.calls += 1;
    const gate = this.#gate;
    if (gate) {
      this.#markEntered?.();
      await gate.promise;
    }
    if (this.down) throw new Error('CANARY-IDENTITY-DOWN 010-1111-0000');
  }

  async resolve(q: { dataRequestId: string; subjects: readonly DataRequestSubject[] }): Promise<readonly (readonly string[])[]> {
    this.resolvedFor.push(q.dataRequestId);
    await this.#pass();
    if (this.failFor.has(q.dataRequestId)) throw new Error('CANARY-IDENTITY-FAIL');
    return q.subjects.map((s) => (s.kind === 'ACCOUNT_ID' && ACCOUNTS.has(s.value) ? [s.value] : []));
  }

  async count(q: AuthorityQuery): Promise<number> {
    await this.#pass();
    return this.#rows(q).length;
  }

  async page(q: AuthorityQuery, cursor: string): Promise<{ rows: readonly AuthorityRow[]; nextCursor: string }> {
    await this.#pass();
    return { rows: [...this.#rows(q), ...(cursor === '' ? this.extra : [])], nextCursor: '' };
  }

  #rows(q: AuthorityQuery): AuthorityRow[] {
    if (q.item !== 'SUBSCRIBER_INFO') return [];
    return q.ids
      .filter((id) => ACCOUNTS.has(id))
      .map((id) => ({ kind: 'SUBSCRIBER_INFO', accountId: id, phone: ACCOUNTS.get(id)!.phone, email: ACCOUNTS.get(id)!.email, joinedAtMs: Date.parse('2026-01-01T00:00:00.000Z'), savedBookerName: '' }));
  }
}

/** 범위 밖 행 하나(남 X의 통신이용자정보) */
export const outOfScopeRow = (): AuthorityRow => ({ kind: 'SUBSCRIBER_INFO', accountId: X, phone: '010-9999-8888', email: 'x@example.com', joinedAtMs: Date.parse('2026-01-01T00:00:00.000Z'), savedBookerName: '' });

/** 파일 저장소 경계: 진짜 메모리 저장소를 감싸 down이면 올리기를 실패시킨다 */
export class SwitchBlobs implements ComplianceDocumentBlobs {
  readonly inner = new MemoryComplianceDocumentBlobs();
  down = false;
  async put(key: string, bytes: Uint8Array): Promise<void> {
    if (this.down) throw new Error('CANARY-BLOB-DOWN');
    await this.inner.put(key, bytes);
  }
  async get(key: string): Promise<Uint8Array | undefined> {
    return this.inner.get(key);
  }
  get objects(): Map<string, Uint8Array> {
    return this.inner.objects;
  }
}

/** identity 재인증 경계 가짜: 토큰이 곧 계정 ID이고 패스키를 거쳤다고 답한다 */
export const reauth: ComplianceReauth = {
  async verify(token) {
    if (!token) throw new Error('재인증 토큰 없음');
    return { accountId: token, factors: ['password', 'passkey'] };
  },
};

export const quietLog: AuthorityExtractionLog = { info: () => undefined, warn: () => undefined };

export interface Stage {
  readonly clock: FakeClock;
  readonly records: MemoryComplianceRecords;
  readonly blobs: SwitchBlobs;
  readonly chain: MemoryAuditChain;
}

export function stage(o: { records?: MemoryComplianceRecords; now?: number } = {}): Stage {
  return { clock: fakeClock({ now: o.now ?? NOW }), records: o.records ?? new MemoryComplianceRecords(), blobs: new SwitchBlobs(), chain: new MemoryAuditChain() };
}

export interface Pod {
  readonly dataRequests: DataRequests;
  readonly source: FakeAccountSource;
  /** 이 파드의 결과 신호(extractSignals.extracted가 받은 값, 차례대로) */
  readonly signals: ExtractResult[];
}

/** 서버 한 대: 같은 무대(저장소·파일 저장소·감사·시계)를 쓰고 원천·추출기·신호만 따로 갖는다 */
export function pod(s: Stage, o: { source?: FakeAccountSource; rowLimit?: number; extractor?: AuthorityExtractor } = {}): Pod {
  const source = o.source ?? new FakeAccountSource();
  const signals: ExtractResult[] = [];
  const extraction = new AuthorityExtraction({ sources: { accounts: source }, clock: s.clock, log: quietLog, ...(o.rowLimit !== undefined ? { rowLimit: o.rowLimit } : {}) });
  const dataRequests = new DataRequests({
    records: s.records,
    audit: new AuditCompliance(s.chain),
    clock: s.clock,
    reauth,
    dataCounter: extraction,
    extractor: o.extractor ?? extraction,
    blobs: s.blobs,
    extractSignals: { extracted: (result: ExtractResult) => void signals.push(result) },
  });
  return { dataRequests, source, signals };
}

export const actor = (role: 'operator' | 'commander') => ({ accountId: randomUUID(), sessionId: randomUUID(), role });

export interface RequestShape {
  /** 지금부터 제출 기한까지 */
  readonly dueInMs: number;
  readonly subjects?: DataRequestSubject[];
  readonly items?: DataItemKind[];
}

/** 접수(RECEIVED)까지. 요청서 기간과 추출 기간은 같다 [P_FROM, P_TO) */
export async function receive(p: Pod, s: Stage, o: RequestShape): Promise<string> {
  const r = await p.dataRequests.create(
    {
      requester: 'POLICE',
      agencyName: '서울경찰청',
      kind: 'SUBSCRIBER',
      receivedAt: iso(s.clock.now() - HOUR),
      dueAt: iso(s.clock.now() + o.dueInMs),
      legalBasis: '전기통신사업법 제83조 제3항',
      purpose: '수사',
      subjects: o.subjects ?? [{ kind: 'ACCOUNT_ID', value: T1 }],
      dataItems: o.items ?? ['SUBSCRIBER_INFO'],
      periodFrom: iso(P_FROM),
      periodTo: iso(P_TO),
      checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: true },
    },
    actor('operator'),
    randomUUID(),
  );
  return r.requestId;
}

export async function requestExtraction(p: Pod, id: string, items: readonly DataItemKind[] = ['SUBSCRIBER_INFO']): Promise<void> {
  const operator = actor('operator');
  await p.dataRequests.requestExtraction(id, { dataItems: items, periodFrom: iso(P_FROM), periodTo: iso(P_TO), reason: REASON }, operator, operator.accountId);
}

export async function approve(p: Pod, id: string, fileSource?: 'EXTRACTION' | 'EVIDENCE_BUNDLE'): Promise<void> {
  const commander = actor('commander');
  await p.dataRequests.approve(id, commander, commander.accountId, fileSource);
}

/** 접수 → 추출 요청 → 다른 commander 승인. 승인 안 바로 뽑기의 결과는 p의 원천 상태를 따른다 */
export async function approvedRequest(p: Pod, s: Stage, o: RequestShape): Promise<string> {
  const id = await receive(p, s, o);
  await requestExtraction(p, id, o.items);
  await approve(p, id);
  return id;
}

export async function statusOf(s: Stage, id: string): Promise<DataRequestStatus> {
  const r = await s.records.findDataRequest(id);
  if (!r) throw new Error(`요청 ${id}가 없다`);
  return r.status;
}

/** 감사 체인에서 그 요청의 사건 종류별 수 */
export function auditCounts(s: Stage, id: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of s.chain.entries) if (e.recordId === id) out[e.recordType] = (out[e.recordType] ?? 0) + 1;
  return out;
}

export async function submissionDocs(s: Stage, id: string) {
  return (await s.records.documentsOfOwner('DATA_REQUEST', id)).filter((d) => d.kind === 'SUBMISSION_FILE');
}

/** 그 요청의 파일 저장소 객체 키 */
export const objectsOf = (s: Stage, id: string): string[] => [...s.blobs.objects.keys()].filter((k) => k.includes(id));
