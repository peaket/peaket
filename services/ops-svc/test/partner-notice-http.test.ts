// F-06-3-notice J-T47 ①② O-01~O-04: 지급 연기 한 건을 core-svc 내부 입구로 넘기는 어댑터(시험 담당, 2026-12-14). 계획 §3.2·§4.2.
// 정본: docs/features/settlement.md §5.1 '알림과 경보를 보내는 길', docs/api/guidelines.md §8.1 'core-svc 파트너 알림 입구', ADR-0468 결정 1·3.
// 진짜: HttpPartnerNoticeNotifier·공용 HTTP 클라이언트·로거. 가짜: core-svc 자리의 HTTP 서버(core-notice-server.ts).
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createExternalHttpClient, createPlatformLogger, fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { HttpPartnerNoticeNotifier } from '../src/modules/approvals/index.js';
import type { ApprovalNotifier } from '../src/modules/approvals/domain/lifecycle-ports.js';
import { CORE_TOKEN, CoreNoticeServer, type NoticeReply } from './core-notice-server.js';

type Notice = Parameters<ApprovalNotifier['send']>[0];
const PATH = '/internal/v1/notify/partner-events';

let server: CoreNoticeServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function stage(o: { withoutCore?: boolean } = {}) {
  server = new CoreNoticeServer();
  const url = await server.listen();
  const fellBack: Notice[] = [];
  const fallback: ApprovalNotifier = { send: async (i) => void fellBack.push(i) };
  let log = '';
  const destination = new Writable({
    write: (chunk, _e, done) => {
      log += String(chunk);
      done();
    },
  });
  const logger = createPlatformLogger({ service: 'ops-svc', version: 'test', env: 'ci', clock: fakeClock({ now: 0 }), level: 'info', destination });
  // 시간 한도 3초는 어댑터가 정한다(클라이언트의 상한은 그보다 넉넉하다)
  const core = o.withoutCore ? undefined : createExternalHttpClient({ provider: 'core-svc', baseUrl: url, timeoutCapMs: 30_000 });
  return { server, fellBack, log: () => log, notifier: new HttpPartnerNoticeNotifier(core, CORE_TOKEN, fallback, logger) };
}

const postponed = (over: Partial<Notice> = {}): { notice: Notice; batchId: string; promoterId: string; approvalId: string } => {
  const [batchId, promoterId, approvalId] = [randomUUID(), randomUUID(), randomUUID()];
  const notice: Notice = { approvalId, event: 'PAYOUT_POSTPONED', recipient: { kind: 'PARTNER', promoterId }, payoutDate: '2026-12-02', dedupeKey: `payout-postponed:${batchId}:${promoterId}`, ...over };
  return { notice, batchId, promoterId, approvalId };
};

describe('F-06-3 NOTICE J-T47 지급 연기를 core-svc에 넘기기', () => {
  test('F-06-3 NOTICE J-T47 ① O-01 요청 하나에 중복 열쇠·종류·판매자·미룬 날짜만 실어 내부 토큰과 함께 보낸다 [ASVS v5.0.0-14.2.4]', async () => {
    const s = await stage();
    const { notice, batchId, promoterId } = postponed();
    await s.notifier.send(notice);
    expect(s.server.seen).toStrictEqual([
      { method: 'POST', path: PATH, token: CORE_TOKEN, body: { noticeId: `payout-postponed:${batchId}:${promoterId}`, type: 'PAYOUT_POSTPONED', promoterId, payoutDate: '2026-12-02' } },
    ]);
    expect(s.fellBack).toEqual([]);
    // 같은 알림을 다시 넘기면 core가 중복으로 받는다. 그것도 202라 성공이다
    await s.notifier.send(notice);
    expect(s.server.seen).toHaveLength(2);
  });

  test.each<{ name: string; reply: NoticeReply; status?: number }>([
    ...[200, 201, 204, 400, 401, 404, 409, 422, 429, 500, 503].map((status) => ({ name: String(status), reply: { status }, status })),
    { name: '연결 끊김', reply: 'cut' },
  ])('F-06-3 NOTICE J-T47 ② O-02 202가 아닌 답($name)은 던지고 저절로 다시 보내지 않으며 대역으로 물러나지 않는다 [ASVS v5.0.0-16.5.3]', async ({ reply }) => {
    const s = await stage();
    s.server.replies.push(reply);
    await expect(s.notifier.send(postponed().notice)).rejects.toThrow();
    expect(s.server.seen).toHaveLength(1);
    expect(s.fellBack).toEqual([]);
  });

  // real-time: 시간 한도는 AbortSignal.timeout이라 가짜 시계로 흐르지 않는다. 서버는 끝까지 답하지 않고, 30초 상한까지 기다리는 구현은 시험 제한 시간에 걸린다 F-06-3-notice
  test('F-06-3 NOTICE J-T47 ② O-02 core가 답하지 않으면 3초 한도에서 던진다', async () => {
    const s = await stage();
    s.server.replies.push('hang');
    await expect(s.notifier.send(postponed().notice)).rejects.toThrow();
    expect(s.server.seen).toHaveLength(1);
    expect(s.fellBack).toEqual([]);
  }, 15_000);

  test('F-06-3 NOTICE J-T47 ② O-02 실패 로그와 오류에는 상태와 중복 열쇠만 있고 core의 답 본문은 없다 [ASVS v5.0.0-16.2.5]', async () => {
    const s = await stage();
    s.server.replies.push({ status: 503, body: { detail: 'seller.owner@example.com 이 유로 거절' } });
    const { notice } = postponed();
    const error = await s.notifier.send(notice).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(s.log()).toContain(notice.dedupeKey);
    expect(s.log()).toMatch(/\b503\b/);
    for (const text of [s.log(), String(error), JSON.stringify(error)]) {
      for (const leaked of ['seller.owner@example.com', '거절', CORE_TOKEN]) expect(text, leaked).not.toContain(leaked);
    }
  });

  test('F-06-3 NOTICE J-T47 ② O-03 core 주소·미룬 날짜·중복 열쇠가 없으면 던지고 대역을 부르지 않는다', async () => {
    const noCore = await stage({ withoutCore: true });
    await expect(noCore.notifier.send(postponed().notice)).rejects.toThrow();
    expect(noCore.fellBack).toEqual([]);
    await server?.close();

    const s = await stage();
    for (const key of ['payoutDate', 'dedupeKey'] as const) {
      const { [key]: _dropped, ...incomplete } = postponed().notice;
      await expect(s.notifier.send(incomplete), key).rejects.toThrow();
    }
    expect(s.server.seen).toEqual([]);
    expect(s.fellBack).toEqual([]);
  });

  test('F-06-3 NOTICE J-T47 ② O-04 관리 계정·역할에게 가는 알림은 대역으로만 가고 core를 부르지 않는다', async () => {
    const s = await stage();
    const notices: Notice[] = [
      { approvalId: randomUUID(), event: 'EXPIRED', recipient: { kind: 'ACCOUNT', accountId: randomUUID() } },
      { approvalId: randomUUID(), event: 'WITHDRAWN', recipient: { kind: 'ROLE', role: 'commander' } },
    ];
    for (const n of notices) await s.notifier.send(n);
    expect(s.fellBack).toEqual(notices);
    expect(s.server.seen).toEqual([]);
  });
});
