// 흉내 S3(PUT 하나만, HOT-012, ADR-0456 결정 9, 계획 docs/review/plans/HOT-012-edge-adapters.md §3). 무응답·503·403처럼 moto가 내지 않는 답을 본다(node:http).
// 머리와 바이트가 S3에 남는 모양은 moto로 본다(test-int/public-object-store.int.test.ts). admission-ctrl·queue-svc 시험도 이 파일을 쓴다.
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';

export interface S3Put {
  bucket: string;
  key: string;
  headers: IncomingHttpHeaders;
  body: string;
}
/** 이 PUT에 낼 답. 'hang'이면 답하지 않는다. undefined면 200이고 객체가 남는다 */
export type S3Answer = { status: number; code: string; message?: string } | 'hang' | undefined;

export class FakeS3 {
  /** 받은 PUT(답과 상관없이, 차례대로) */
  readonly puts: S3Put[] = [];
  /** 200으로 남은 객체(키 → 마지막 PUT) */
  readonly objects = new Map<string, S3Put>();
  /** n은 1부터 센 그 PUT의 차례다 */
  answer: (p: S3Put, n: number) => S3Answer = () => undefined;
  readonly #server = createServer((req, res) => void this.#handle(req, res).catch(() => void res.destroy()));
  #port = 0;
  #accepted = 0;
  #held: { connections: number; ready: Promise<void>; release: () => void } | undefined;

  static async start(): Promise<FakeS3> {
    const s = new FakeS3();
    // 쉬는 연결을 서버가 먼저 끊으면(기본 5초) 쓰는 쪽이 닫았는지 가를 수 없다
    s.#server.keepAliveTimeout = 120_000;
    s.#server.on('connection', () => {
      if (++s.#accepted === s.#held?.connections) s.#held.release();
    });
    await new Promise<void>((r) => s.#server.listen(0, '127.0.0.1', r));
    const a = s.#server.address();
    s.#port = typeof a === 'object' && a ? a.port : 0;
    return s;
  }
  get url(): string {
    return `http://127.0.0.1:${this.#port}`;
  }
  /**
   * 새 연결을 n개 받을 때까지 답을 잡아 둔다(첫 요청 전에 부른다). 서버가 시험과 한 이벤트 루프를 쓰고 Linux의 Node는 한 바퀴에 새 연결을 하나만 받는다.
   * 먼저 붙은 연결에 바로 답하면 그 일이 바퀴를 채워, 바쁜 러너에서는 늦게 붙은 연결의 첫 PUT이 마감까지 답을 받지 못한다(실제 S3에는 없는 일)
   */
  holdUntilConnected(n: number): void {
    let release = (): void => undefined;
    const ready = new Promise<void>((r) => (release = r));
    this.#held = { connections: n, ready, release };
  }
  /** 지금 열려 있는 연결 수(쉬는 것 포함) */
  connections(): Promise<number> {
    return new Promise((ok, no) => this.#server.getConnections((err, n) => (err ? no(err) : ok(n))));
  }
  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((r) => this.#server.close(() => r()));
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    // 경로 꼴 주소: /{버킷}/{키}
    const [, bucket = '', ...rest] = new URL(req.url ?? '/', 'http://s3').pathname.split('/').map(decodeURIComponent);
    const p: S3Put = { bucket, key: rest.join('/'), headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
    if (req.method !== 'PUT') return this.#error(res, { status: 405, code: 'MethodNotAllowed' });
    this.puts.push(p);
    await this.#held?.ready;
    const a = this.answer(p, this.puts.length);
    if (a === 'hang') return;
    if (a) return this.#error(res, a);
    this.objects.set(p.key, p);
    res.writeHead(200, { etag: '"0"' });
    res.end();
  }

  #error(res: ServerResponse, a: { status: number; code: string; message?: string }): void {
    res.writeHead(a.status, { 'content-type': 'application/xml' });
    res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${a.code}</Code><Message>${a.message ?? a.code}</Message></Error>`);
  }
}
