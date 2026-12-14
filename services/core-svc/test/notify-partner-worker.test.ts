// F-06-3-notice N-T38 ②③④ C-05~C-12: 파트너 알림 발송 워커(시험 담당, 2026-12-14). 계획 docs/review/plans/F-06-3-notice.md §2.3·§4.1.
// 정본: docs/features/notify.md §4.16·§10, docs/design/d5-screen-blueprint.md §6.10. 입구(HTTP)로 넣고 조립된 워커로 보낸다.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FakeMailTransport, MailTransportError } from '../src/modules/notify/index.js';
import { MailLocalRateLimited, type MailMessage } from '../src/modules/notify/domain/fan-notify-ports.js';
import { FAN_NOTIFY_MAIL } from '../src/modules/notify/notify.module.js';
import { BODY, KST, MIN, NOW, noticeBody, oneLine, partnerNoticeStage, SEC, SUBJECT } from './partner-notice-support.js';

type Stage = Awaited<ReturnType<typeof partnerNoticeStage>>;
const open: Stage[] = [];
const stage = async (o: Parameters<typeof partnerNoticeStage>[0] = {}) => {
  const s = await partnerNoticeStage(o);
  open.push(s);
  return s;
};
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of open.splice(0)) await s.svc.close().catch(() => undefined);
});

/** 부른 횟수까지 세는 대행. fail에 넣은 오류를 차례대로 던진다 */
class CountingMail extends FakeMailTransport {
  calls = 0;
  override async send(input: MailMessage) {
    this.calls += 1;
    return super.send(input);
  }
}
const counted = async () => {
  const mail = new CountingMail();
  return { mail, s: await stage({ mail }) };
};
/** 한 건을 넣고 중복 열쇠를 준다 */
const enqueue = async (s: Stage, promoterId: string, over: Record<string, unknown> = {}): Promise<string> => {
  const body = noticeBody(promoterId, over);
  const r = await s.post(body);
  expect(r.statusCode, r.payload).toBe(202);
  return body['noticeId'] as string;
};
const retryable = (retryAfterMs?: number) => new MailTransportError('RETRYABLE', 'throttled', 503, retryAfterMs);

describe('F-06-3 NOTICE N-T38 지급 연기 메일', () => {
  test('F-06-3 NOTICE N-T38 ② C-05 판매자마다 자기 이메일로 정본 문안 한 통이 가고, 다음 바퀴에는 다시 가지 않는다', async () => {
    const { mail, s } = await counted();
    const [a, b] = [s.seller('owner-a@seller-a.example'), s.seller('owner-b@seller-b.example')];
    const idA = await enqueue(s, a);
    const idB = await enqueue(s, b, { payoutDate: '2027-01-04' });
    await s.round(NOW);

    expect(mail.sent.map((m) => ({ to: m.to, messageKey: m.messageKey, subject: m.subject })).sort((x, y) => x.to.localeCompare(y.to))).toEqual([
      { to: 'owner-a@seller-a.example', messageKey: idA, subject: SUBJECT },
      { to: 'owner-b@seller-b.example', messageKey: idB, subject: '[PEAKET] 정산 지급일이 1월 4일(월)로 바뀌었습니다' },
    ]);
    const sentA = mail.sent.find((m) => m.messageKey === idA)!;
    expect(oneLine(sentA.body)).toBe(BODY);
    expect(oneLine(mail.sent.find((m) => m.messageKey === idB)!.body)).toBe(BODY.replace('2026년 12월 2일(수)', '2027년 1월 4일(월)'));
    // 묶음 ID·금액 같은 내부 값은 메일의 어느 칸에도 없다(열쇠는 대행에 넘기는 식별 값일 뿐이다)
    const { messageKey: _key, ...visible } = sentA;
    expect(JSON.stringify(visible)).not.toContain(idA.split(':')[1]!);

    for (const id of [idA, idB]) expect(s.row(id)).toMatchObject({ status: 'SENT', leaseUntil: null, lastError: null, finishedAt: new Date(NOW), providerMessageId: expect.stringMatching(/^fake-/) });
    for (const at of [NOW + 5 * SEC, NOW + 10 * MIN, NOW + 24 * 60 * MIN]) await s.round(at);
    // 같은 요청이 늦게 다시 와도 보낸 행을 되살리지 않는다
    await s.post({ noticeId: idA, type: 'PAYOUT_POSTPONED', promoterId: a, payoutDate: '2026-12-07' });
    await s.round(NOW + 24 * 60 * MIN + MIN);
    expect(mail.calls).toBe(2);
    expect(s.row(idA)!.status).toBe('SENT');
  });

  test('F-06-3 NOTICE N-T38 ② C-06 적은 뒤 판매자가 이메일을 바꾸면 보내는 순간의 주소로 간다', async () => {
    const { mail, s } = await counted();
    const promoterId = s.seller('old@seller.example');
    const id = await enqueue(s, promoterId);
    expect(JSON.stringify(s.row(id))).not.toContain('old@seller.example');
    s.store.emails.set(promoterId, 'new@seller.example');
    await s.round(NOW);
    expect(mail.sent.map((m) => m.to)).toEqual(['new@seller.example']);
  });
});

describe('F-06-3 NOTICE N-T38 실패와 다시 보내기', () => {
  test.each([
    { name: '다시 해도 되는 실패', failure: retryable() },
    { name: '결과 모름', failure: new MailTransportError('UNKNOWN', 'timeout') },
    { name: '분류하지 못한 오류', failure: new Error('socket hang up') },
  ])('F-06-3 NOTICE N-T38 ③ C-07 $name은 보냄으로 적지 않고 1분 뒤에 다시 보낸다 [ASVS v5.0.0-16.5.3]', async ({ failure }) => {
    const { mail, s } = await counted();
    mail.fail.push(failure);
    const id = await enqueue(s, s.seller());
    await s.round(NOW);
    expect(s.row(id)).toMatchObject({ status: 'RETRYING', attempts: 1, leaseUntil: null, nextAttemptAt: new Date(NOW + MIN), finishedAt: null });
    await s.round(NOW + MIN - 1);
    expect(mail.calls).toBe(1);
    await s.round(NOW + MIN);
    expect(mail.calls).toBe(2);
    expect(s.row(id)).toMatchObject({ status: 'SENT' });
  });

  test.each([
    { after: 10 * MIN, wait: 10 * MIN, name: '더 길면 그때까지' },
    { after: 5 * SEC, wait: MIN, name: '더 짧으면 정한 간격만큼' },
  ])('F-06-3 NOTICE N-T38 ③ C-07 대행의 Retry-After가 $name 기다린다', async ({ after, wait }) => {
    const { mail, s } = await counted();
    mail.fail.push(retryable(after));
    const id = await enqueue(s, s.seller());
    await s.round(NOW);
    await s.round(NOW + wait - 1);
    expect(mail.calls).toBe(1);
    await s.round(NOW + wait);
    expect(s.row(id)).toMatchObject({ status: 'SENT' });
  });

  test('F-06-3 NOTICE N-T38 ③ C-08 여섯 번째 시도까지 실패하면 DEAD이고 더 보내지 않는다', async () => {
    const { mail, s } = await counted();
    mail.fail.push(...Array.from({ length: 8 }, () => retryable()));
    // 간격은 팬 메일과 같다(notify §10: 1·5·30분, 2·6시간). 쓸모 기한이 먼저 오지 않게 먼 날짜를 쓴다
    const id = await enqueue(s, s.seller(), { payoutDate: '2026-12-07' });
    let at = NOW;
    for (const [i, delay] of [0, 1, 5, 30, 120, 360].entries()) {
      at += delay * MIN;
      await s.round(at);
      expect(s.row(id), `${i + 1}번째`).toMatchObject(i < 5 ? { status: 'RETRYING', attempts: i + 1, finishedAt: null } : { status: 'DEAD', attempts: 6, leaseUntil: null, finishedAt: new Date(at) });
    }
    expect(mail.calls).toBe(6);
    await s.round(at + 24 * 60 * MIN);
    expect(mail.calls).toBe(6);
  });

  test('F-06-3 NOTICE N-T38 ③ C-08 영구 거절은 첫 시도에 DEAD다', async () => {
    const { mail, s } = await counted();
    mail.fail.push(new MailTransportError('PERMANENT', 'address rejected', 400));
    const id = await enqueue(s, s.seller());
    await s.round(NOW);
    expect(s.row(id)).toMatchObject({ status: 'DEAD', attempts: 1, finishedAt: new Date(NOW), providerMessageId: null });
    await s.round(NOW + 60 * MIN);
    expect(mail.calls).toBe(1);
  });

  test.each([
    { name: 'null', empty: null },
    { name: '빈 글', empty: '' },
  ])('F-06-3 NOTICE N-T38 ③ C-09 이메일이 비어 있으면($name) 대행을 부르지 않고 다시 보며, 이메일이 생기면 다음 차례에 간다', async ({ empty }) => {
    const { mail, s } = await counted();
    const promoterId = s.seller(empty);
    const id = await enqueue(s, promoterId);
    await s.round(NOW);
    expect(mail.calls).toBe(0);
    expect(s.row(id)).toMatchObject({ status: 'RETRYING', attempts: 1, nextAttemptAt: new Date(NOW + MIN), finishedAt: null });
    expect(s.row(id)!.lastError).toMatch(/\S/);
    s.store.emails.set(promoterId, 'late@seller.example');
    await s.round(NOW + MIN);
    expect(mail.sent.map((m) => m.to)).toEqual(['late@seller.example']);
    expect(s.row(id)).toMatchObject({ status: 'SENT' });
  });

  test('F-06-3 NOTICE N-T38 ③ C-10 미룬 지급일의 KST 끝까지 보내고, 다음 날 0시에는 보내지 않고 EXPIRED로 끝낸다', async () => {
    const last = await counted();
    const onTime = await enqueue(last.s, last.s.seller());
    await last.s.round(KST('2026-12-02T23:59:59.999'));
    expect(last.s.row(onTime)).toMatchObject({ status: 'SENT' });

    const { mail, s } = await counted();
    const late = await enqueue(s, s.seller());
    await s.round(KST('2026-12-03T00:00:00'));
    expect(mail.calls).toBe(0);
    expect(s.row(late)).toMatchObject({ status: 'EXPIRED', leaseUntil: null, finishedAt: new Date(KST('2026-12-03T00:00:00')) });
    await s.round(KST('2026-12-03T09:00:00'));
    expect(mail.calls).toBe(0);
  });

  test('F-06-3 NOTICE N-T38 ③ C-11 우리 초당 한도에 막히면 시도로 세지 않고 1초 뒤에 보낸다', async () => {
    const { mail, s } = await counted();
    mail.fail.push(new MailLocalRateLimited());
    const id = await enqueue(s, s.seller());
    await s.round(NOW);
    expect(s.row(id)).toMatchObject({ status: 'PENDING', attempts: 0, leaseUntil: null, nextAttemptAt: new Date(NOW + SEC), finishedAt: null });
    await s.round(NOW + SEC - 1);
    expect(mail.calls).toBe(1);
    await s.round(NOW + SEC);
    expect(s.row(id)).toMatchObject({ status: 'SENT' });
  });

  test('F-06-3 NOTICE N-T38 ③ C-11 팬 메일과 같은 전송기 인스턴스로 보낸다(초당 한도가 둘로 갈라지지 않는다)', async () => {
    // 전송기를 넣어 주지 않아야 조립이 하나만 만드는지 보인다
    const s = await stage({ mail: null });
    const shared = s.svc.app.get<FakeMailTransport>(FAN_NOTIFY_MAIL);
    const id = await enqueue(s, s.seller());
    await s.round(NOW);
    expect(shared.sent.map((m) => m.messageKey)).toEqual([id]);
  });

  test('F-06-3 NOTICE N-T38 ④ C-12 원장과 로그에 주소·본문·대행 오류 원문이 없고, 중복 열쇠와 분류한 오류 이름만 남는다 [ASVS v5.0.0-16.2.5]', async () => {
    const lines: string[] = [];
    for (const name of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, name).mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
    const RAW = '550 5.1.1 <owner.kim@seller.example> mailbox unavailable';
    const { mail, s } = await counted();
    mail.fail.push(new MailTransportError('RETRYABLE', RAW, 421), new Error(`connect failed: ${RAW}`), new MailTransportError('PERMANENT', RAW, 550));
    const id = await enqueue(s, s.seller('owner.kim@seller.example'));
    for (const at of [NOW, NOW + MIN, NOW + 6 * MIN]) {
      await s.round(at);
      expect(s.row(id)!.lastError).toMatch(/^[\w:.-]{1,64}$/);
    }
    expect(s.row(id)).toMatchObject({ status: 'DEAD', attempts: 3 });

    const log = lines.join('\n');
    expect(log).toContain(id);
    for (const text of [log, JSON.stringify(s.row(id))]) {
      for (const leaked of ['owner.kim', 'seller.example', 'mailbox unavailable', '5.1.1', '정산 지급일이', '마감 시각까지']) expect(text, leaked).not.toContain(leaked);
    }
  });
});
