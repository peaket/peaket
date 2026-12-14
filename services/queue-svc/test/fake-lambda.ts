// 흉내 Lambda(함수 호출 REST, HOT-012, ADR-0456 결정 2, 계획 §3). POST /2015-03-31/functions/{함수}/invocations를 받아 실제 쓰기 함수 코드(services/edge-flag-writer)를 부른다.
// 함수 뒤의 저장소도 흉내(services/edge-flag-writer/test/fake-kvs.ts)라 queue-svc 어댑터 → 함수 → 저장소가 HTTP로 이어지고, 실제 AWS에는 닿지 않는다.
// 손잡이: 잡아 두기(gate)·무응답(hang)·HTTP 오류(fail)·키마다 거절(rejects)·함수 오류 머리와 깨진 본문(reply). 오류 이름은 AWS Lambda Invoke API의 것이다.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { EdgeWriteResponse, Handler } from '../../edge-flag-writer/test/contract.js';
import { FakeKvs } from '../../edge-flag-writer/test/fake-kvs.js';
import type { EdgeFlagEntry, EdgeSaleFlag } from '../src/modules/sale/index.js';
import { edgeFlagEntry } from '../src/modules/sale/index.js';
import type { EdgeStore, RejectReason } from './edge-sale-flags-cases.js';

export const FUNCTION_ARN = 'arn:aws:lambda:ap-northeast-2:123456789012:function:peaket-edge-flag-writer-sale:live';

export interface Invocation {
  functionName: string;
  /** 머리 X-Amz-Invocation-Type(없으면 AWS 기본값 RequestResponse) */
  type: string;
  payload: unknown;
  /** 함수가 돌려준 답(부르지 않았거나 아직이면 undefined) */
  result?: EdgeWriteResponse;
}

export class FakeLambda {
  readonly invocations: Invocation[] = [];
  hang = false;
  fail: { status: number; type: string; message?: string } | undefined;
  /** 함수를 부르지 않고 이 본문을 낸다. functionError가 있으면 X-Amz-Function-Error 머리를 단다 */
  reply: { body: string; functionError?: string } | undefined;
  /** 키 → 거절 까닭. 함수를 부르지 않고 실제 함수의 거절과 같은 꼴(ADR-0456 결정 2)로 답한다 */
  readonly rejects = new Map<string, RejectReason>();
  onInvoke: ((i: Invocation) => void) | undefined;
  #gate: { enter: () => void; wait: Promise<void> } | undefined;
  #running = new Set<Promise<void>>();
  readonly #server = createServer((req, res) => {
    const p = this.#handle(req, res).catch(() => void res.destroy());
    this.#running.add(p);
    void p.finally(() => this.#running.delete(p));
  });
  #port = 0;

  private constructor(private readonly handler: Handler) {}

  static async start(handler: Handler): Promise<FakeLambda> {
    const l = new FakeLambda(handler);
    await new Promise<void>((r) => l.#server.listen(0, '127.0.0.1', r));
    const a = l.#server.address();
    l.#port = typeof a === 'object' && a ? a.port : 0;
    return l;
  }

  get url(): string {
    return `http://127.0.0.1:${this.#port}`;
  }

  /** 다음 호출 하나를 release까지 잡아 둔다. 함수 코드는 놓인 뒤에 돈다 */
  gate(): { entered: Promise<void>; release(): void } {
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((r) => (enter = r));
    const wait = new Promise<void>((r) => (release = r));
    this.#gate = { enter, wait };
    return { entered, release };
  }

  /** 받은 호출의 처리(부른 쪽이 포기한 것도)가 끝나기를 기다린다 */
  async settled(): Promise<void> {
    await Promise.all([...this.#running]);
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((r) => this.#server.close(() => r()));
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const m = /^\/2015-03-31\/functions\/([^/?]+)\/invocations$/.exec(new URL(req.url ?? '/', 'http://lambda').pathname);
    if (req.method !== 'POST' || !m) return this.#send(res, 400, '{"Message":"모르는 요청"}', { 'x-amzn-errortype': 'InvalidRequestContentException' });
    const i: Invocation = { functionName: decodeURIComponent(m[1]!), type: String(req.headers['x-amz-invocation-type'] ?? 'RequestResponse'), payload: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown };
    this.invocations.push(i);
    this.onInvoke?.(i);
    if (this.hang) return;
    if (this.fail) return this.#send(res, this.fail.status, JSON.stringify({ Type: 'User', message: this.fail.message ?? this.fail.type }), { 'x-amzn-errortype': this.fail.type });
    // 결과를 기다리지 않는 호출은 AWS도 본문 없이 202만 낸다
    if (i.type !== 'RequestResponse') return this.#send(res, 202, '');
    if (this.reply) return this.#send(res, 200, this.reply.body, this.reply.functionError ? { 'x-amz-function-error': this.reply.functionError } : {});
    const rejected = this.rejects.get((i.payload as { key?: string } | null)?.key ?? '');
    if (rejected) return this.#send(res, 200, JSON.stringify({ schema: 1, result: 'REJECTED', reason: rejected }));
    const g = this.#gate;
    if (g) {
      this.#gate = undefined;
      g.enter();
      await g.wait;
    }
    i.result = await this.handler(i.payload, { getRemainingTimeInMillis: () => 3_000 });
    this.#send(res, 200, JSON.stringify(i.result));
  }

  #send(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
    // 부른 쪽이 이미 끊었으면 조용히 버린다
    if (res.destroyed) return;
    res.writeHead(status, { 'content-type': 'application/json', 'x-amz-executed-version': '1', ...headers });
    res.end(body);
  }
}

/** 실제 어댑터를 흉내 Lambda·저장소에 붙여 사례의 저장소(EdgeStore) 모양으로 감싼다. 손잡이는 흉내 서버에 건다 */
export class HttpEdgeStore implements EdgeStore {
  #failWith: unknown = null;
  #onPut: ((e: EdgeFlagEntry) => void) | undefined;

  constructor(
    private readonly adapter: { put(e: EdgeFlagEntry): Promise<'WRITTEN' | 'NEWER_STORED'> },
    readonly lambda: FakeLambda,
    readonly kvs: FakeKvs,
  ) {}

  put(e: EdgeFlagEntry): Promise<'WRITTEN' | 'NEWER_STORED'> {
    return this.adapter.put(e);
  }

  get writes(): EdgeFlagEntry[] {
    return this.lambda.invocations.filter((i) => i.result?.result === 'WRITTEN').map((i) => entryOf(i));
  }
  get failWith(): unknown {
    return this.#failWith;
  }
  set failWith(v: unknown) {
    this.#failWith = v;
    this.lambda.fail = v ? { status: 500, type: 'ServiceException' } : undefined;
  }
  get hang(): boolean {
    return this.lambda.hang;
  }
  set hang(v: boolean) {
    this.lambda.hang = v;
  }
  get onPut(): ((e: EdgeFlagEntry) => void) | undefined {
    return this.#onPut;
  }
  set onPut(f: ((e: EdgeFlagEntry) => void) | undefined) {
    this.#onPut = f;
    this.lambda.onInvoke = f ? (i) => f(entryOf(i)) : undefined;
  }
  gate(): { entered: Promise<void>; release(): void } {
    return this.lambda.gate();
  }
  rejectFor(eventId: string, reason: RejectReason | null): void {
    if (reason) this.lambda.rejects.set(`sale:${eventId}`, reason);
    else this.lambda.rejects.delete(`sale:${eventId}`);
  }
  flagOf(eventId: string): EdgeSaleFlag | null {
    return this.kvs.json(`sale:${eventId}`) as EdgeSaleFlag | null;
  }
  deleteForTest(eventId: string): void {
    this.kvs.remove(`sale:${eventId}`);
  }
  overwriteForTest(eventId: string, f: EdgeSaleFlag): void {
    const e = edgeFlagEntry(eventId, f);
    this.kvs.set(e.key, e.value);
  }
}

function entryOf(i: Invocation): EdgeFlagEntry {
  const p = i.payload as { key: string; value: string };
  return { key: p.key, value: p.value, version: (JSON.parse(p.value) as EdgeSaleFlag).version };
}
