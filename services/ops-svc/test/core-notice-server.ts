// F-06-3-notice 시험의 core-svc 파트너 알림 입구 대역(시험 담당, 2026-12-14). 단위 시험 둘이 함께 쓴다.
// 답은 docs/review/plans/F-06-3-notice.md §2.2의 규칙 그대로다: 202 {created, duplicate}, 같은 noticeId는 duplicate 1.
// 실제 core-svc와의 짝은 test-int/payout-notice-flow.int.test.ts(O-20)가 본다.
// real-time: 상태·끊김·지연은 진짜 소켓에서만 우리 클라이언트가 겪는 모양으로 나온다 F-06-3-notice
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const CORE_TOKEN = 'notice-internal-token';

export interface SeenNotice {
  readonly method: string;
  readonly path: string;
  readonly token: string | undefined;
  readonly body: unknown;
}

/** 다음 답 하나. status면 그 상태로, cut이면 답 없이 소켓을 끊고, hang이면 닫을 때까지 답하지 않는다 */
export type NoticeReply = { status: number; body?: unknown } | 'cut' | 'hang';

const bodyOf = async (req: IncomingMessage): Promise<unknown> => {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text === '' ? undefined : (JSON.parse(text) as unknown);
};

export class CoreNoticeServer {
  readonly seen: SeenNotice[] = [];
  /** 비어 있으면 실제 입구처럼 202로 답한다 */
  readonly replies: NoticeReply[] = [];
  /** 이 판매자의 요청은 늘 이 상태로 답한다 */
  readonly failFor = new Map<string, number>();
  readonly #accepted = new Set<string>();
  readonly #server: Server = createServer((req, res) => void this.#answer(req, res));

  async #answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await bodyOf(req);
    const token = req.headers['x-peaket-internal-token'];
    this.seen.push({ method: req.method ?? '', path: req.url ?? '', token: typeof token === 'string' ? token : undefined, body });
    const { noticeId = '', promoterId = '' } = (body ?? {}) as { noticeId?: string; promoterId?: string };
    const reply = this.replies.shift() ?? (this.failFor.has(promoterId) ? { status: this.failFor.get(promoterId)! } : undefined);
    if (reply === 'hang') return;
    if (reply === 'cut') return void res.destroy();
    const json = (status: number, value: unknown) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (reply) return json(reply.status, reply.body ?? { type: 'https://docs.peaket.example/problems/x', status: reply.status });
    const duplicate = this.#accepted.has(noticeId);
    this.#accepted.add(noticeId);
    json(202, { created: duplicate ? 0 : 1, duplicate: duplicate ? 1 : 0 });
  }

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }
}
