// 진짜 core-svc와 ops-svc 사이의 대리 서버(통합 시험 전용). 회차 취소 판정 알림(ADR-0517)과 파트너 긴급 공지(ADR-0518)의 흐름 시험이 함께 쓴다.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** core 앞의 대리 서버. 고른 내부 입구만 막거나(down) 받은 뒤 답을 잃는다(cutNext) */
export class CoreProxy {
  down = false;
  cutNext = 0;
  readonly replies: { status: number; delivered: boolean }[] = [];
  #server!: Server;

  constructor(private readonly path: string) {}

  async listen(target: string): Promise<string> {
    this.#server = createServer((req, res) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const watched = req.url === this.path;
        if (watched && this.down) return void res.destroy();
        const reply = await fetch(`${target}${req.url}`, { method: req.method ?? 'POST', headers: { 'content-type': 'application/json', 'x-peaket-internal-token': String(req.headers['x-peaket-internal-token'] ?? '') }, body: Buffer.concat(chunks) });
        const text = await reply.text();
        const cut = watched && this.cutNext > 0;
        if (watched) this.replies.push({ status: reply.status, delivered: !cut });
        if (cut) {
          this.cutNext -= 1;
          return void res.destroy();
        }
        res.writeHead(reply.status, { 'content-type': reply.headers.get('content-type') ?? 'application/json' }).end(text);
      })().catch(() => res.destroy());
    });
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }
  async close(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.#server ? this.#server.close(() => resolve()) : resolve()));
  }
}
