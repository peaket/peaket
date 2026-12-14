// 흉내 엣지 저장소(CloudFront KeyValueStore의 데이터 쪽 REST, HOT-012, ADR-0456 맥락·결정 4, 계획 §3). node:http 하나로 만들고 실제 AWS에는 닿지 않는다.
// - 경로: /key-value-stores/{ARN}(판 표시 읽기), /key-value-stores/{ARN}/keys/{키}의 GET·PUT·DELETE
// - 쓰기마다 저장소 전체의 판 표시(ETag)가 바뀐다. If-Match가 지금 판 표시와 다르면 409 ConflictException, 없는 키는 404 ResourceNotFoundException
//   (SDK 원본 @aws-sdk/client-cloudfront-keyvaluestore 3.1159.0의 오류 이름. 실제 서비스의 오류 이름은 T4에서 확인한다)
// - SDK는 주소를 바꿔도 호스트 앞에 계정 번호를 붙인다({계정}.{주소}). requestHandler가 모든 이름을 127.0.0.1로 푼다(운영체제의 *.localhost 풀기에 기대지 않는다)
import { Agent, createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import type { LookupFunction } from 'node:net';
import { KVS_ARN } from './contract.js';

export type KvsOp = 'describe' | 'get' | 'put' | 'delete';
export interface KvsRequest {
  op: KvsOp;
  key: string | null;
  headers: IncomingHttpHeaders;
  body: string;
}
export interface KvsFailure {
  status: number;
  type: string;
  message?: string;
}

/** 어떤 이름이든 127.0.0.1로 푼다. 물은 이름은 seen에 적는다 */
export const loopback =
  (seen: string[] = []): LookupFunction =>
  (host, opts, cb) => {
    seen.push(host);
    if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: '127.0.0.1', family: 4 }]);
    else cb(null, '127.0.0.1', 4);
  };

export class FakeKvs {
  readonly arn = KVS_ARN;
  /** 받은 요청(차례대로) */
  readonly requests: KvsRequest[] = [];
  /** 함수가 물은 호스트 이름 */
  readonly hosts: string[] = [];
  /** 동시에 처리하던 요청 수의 최댓값(읽기 둘을 함께 보내는 구현을 잡는다) */
  maxInFlight = 0;
  #inFlight = 0;
  #seq = 1;
  readonly #values = new Map<string, string>();
  readonly #hooks: { match: (r: KvsRequest, n: number) => boolean; run: () => void | Promise<void> }[] = [];
  readonly #failures = new Map<KvsOp, KvsFailure>();
  readonly #hang = new Set<KvsOp>();
  readonly #agent = new Agent({ keepAlive: true, lookup: loopback(this.hosts) });
  readonly #server = createServer((req, res) => void this.#handle(req, res).catch(() => res.destroy()));
  #port = 0;

  static async start(): Promise<FakeKvs> {
    const k = new FakeKvs();
    await new Promise<void>((r) => k.#server.listen(0, '127.0.0.1', r));
    const a = k.#server.address();
    k.#port = typeof a === 'object' && a ? a.port : 0;
    return k;
  }

  get url(): string {
    return `http://kvs.localhost:${this.#port}`;
  }
  /** SDK requestHandler 옵션(WriterDeps.requestHandler) */
  get requestHandler(): object {
    return { httpAgent: this.#agent };
  }
  get etag(): string {
    return `"E${this.#seq}"`;
  }
  count(op: KvsOp): number {
    return this.requests.filter((r) => r.op === op).length;
  }
  raw(key: string): string | null {
    return this.#values.get(key) ?? null;
  }
  json(key: string): unknown {
    const v = this.#values.get(key);
    return v === undefined ? null : JSON.parse(v);
  }
  /** 다른 주체가 쓴 것처럼 넣는다(판 표시가 바뀐다) */
  set(key: string, value: string | object): void {
    this.#values.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    this.#seq++;
  }
  /** 다른 주체가 지운 것처럼 지운다 */
  remove(key: string): void {
    this.#values.delete(key);
    this.#seq++;
  }
  forgetRequests(): void {
    this.requests.length = 0;
  }

  /** op 요청이 올 때마다 times번까지, 상태를 읽기 전에 run을 돌린다 */
  before(op: KvsOp, run: () => void | Promise<void>, times = 1): void {
    let left = times;
    this.#hooks.push({ match: (r) => r.op === op && left-- > 0, run });
  }
  /** 지금부터 n번째 요청의 상태를 읽기 전에 run을 돌린다(무슨 요청인지는 묻지 않는다) */
  beforeRequest(n: number, run: () => void | Promise<void>): void {
    const at = this.requests.length + n;
    this.#hooks.push({ match: (_r, i) => i === at, run });
  }
  fail(op: KvsOp, f: KvsFailure): void {
    this.#failures.set(op, f);
  }
  hang(op: KvsOp): void {
    this.#hang.add(op);
  }
  heal(): void {
    this.#failures.clear();
    this.#hang.clear();
  }

  async close(): Promise<void> {
    this.#agent.destroy();
    this.#server.closeAllConnections();
    await new Promise<void>((r) => this.#server.close(() => r()));
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const path = new URL(req.url ?? '/', 'http://kvs').pathname.split('/').map(decodeURIComponent);
    // 경로 조각은 ARN을 한 조각으로 감싸 보낸 것만 받는다: ['', 'key-value-stores', ARN] 또는 [..., 'keys', 키]
    const key = path.length === 5 && path[3] === 'keys' ? path[4]! : null;
    const known = path[1] === 'key-value-stores' && path[2] === this.arn && (path.length === 3 || key !== null);
    const op = known ? ({ GET: key === null ? 'describe' : 'get', PUT: 'put', DELETE: 'delete' } as Record<string, KvsOp>)[req.method ?? ''] : undefined;
    if (!op || ((op === 'put' || op === 'delete') && key === null)) return this.#error(res, { status: 400, type: 'ValidationException', message: `모르는 요청 ${req.method} ${req.url}` });
    const r: KvsRequest = { op, key, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
    this.requests.push(r);
    const n = this.requests.length;
    this.maxInFlight = Math.max(this.maxInFlight, ++this.#inFlight);
    try {
      for (const h of this.#hooks) if (h.match(r, n)) await h.run();
      if (this.#hang.has(op)) return;
      const f = this.#failures.get(op);
      if (f) return this.#error(res, f);
      this.#reply(res, r);
    } finally {
      this.#inFlight--;
    }
  }

  #reply(res: ServerResponse, r: KvsRequest): void {
    const sizes = () => ({ ItemCount: this.#values.size, TotalSizeInBytes: [...this.#values].reduce((n, [k, v]) => n + Buffer.byteLength(k) + Buffer.byteLength(v), 0) });
    if (r.op === 'describe') return this.#json(res, 200, { ...sizes(), KvsARN: this.arn, Created: 1_790_000_000, Status: 'READY' }, { etag: this.etag });
    if (r.op === 'get') {
      const v = this.#values.get(r.key!);
      if (v === undefined) return this.#error(res, { status: 404, type: 'ResourceNotFoundException', message: 'Key not found' });
      return this.#json(res, 200, { Key: r.key, Value: v, ...sizes() });
    }
    if (r.headers['if-match'] !== this.etag) return this.#error(res, { status: 409, type: 'ConflictException', message: 'The IfMatch value does not match' });
    if (r.op === 'put') this.#values.set(r.key!, String((JSON.parse(r.body) as { Value?: unknown }).Value));
    else this.#values.delete(r.key!);
    this.#seq++;
    this.#json(res, 200, sizes(), { etag: this.etag });
  }

  #json(res: ServerResponse, status: number, body: object, headers: Record<string, string> = {}): void {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  }
  #error(res: ServerResponse, f: KvsFailure): void {
    this.#json(res, f.status, { Message: f.message ?? f.type }, { 'x-amzn-errortype': f.type });
  }
}
