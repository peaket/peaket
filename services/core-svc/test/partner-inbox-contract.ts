// 파트너 콘솔 알림함의 공용 계약 사례(PI-01~PI-09·PI-11, ADR-0509, SCR-062).
// 메모리(test/partner-inbox.http.test.ts)와 실제 PostgreSQL(test-int/partner-inbox.int.test.ts)이 같은 사례를 돈다(mock-policy '행동 짝').
// 정본: 계획 FEAT-partner-inbox-2026-12-22 §2·§2.1, docs/api/openapi.yaml listPartnerNotifications 등 넷.
// 사례끼리 판매자를 나눠 쓰지 않는다. 시계는 앞으로만 간다.
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { bodyOf, DAY, type Driver, kstDay, SEC, typeOf } from './partner-inbox-support.js';

export interface InboxCase {
  readonly name: string;
  run(d: Driver): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEYS = ['createdAt', 'kind', 'notificationId', 'readAt', 'targetId', 'vars'];
const FAILED = 'WEBHOOK_DELIVERY_FAILED';
const DISABLED = 'WEBHOOK_DISABLED';
const NO_STORE = 'private, no-store';

/** 지금 시각에 생긴, 아직 읽지 않은 알림 하나의 온전한 모양 */
const fresh = (d: Driver, kind: string, vars: Record<string, unknown>, targetId: string | null) => ({
  notificationId: expect.stringMatching(UUID),
  kind,
  vars,
  targetId,
  createdAt: d.now().toISOString(),
  readAt: null,
});
/** 다음 KST 자정(ms) */
const nextKstMidnight = (ms: number): number => Date.parse(`${kstDay(ms + DAY)}T00:00:00+09:00`);

export const partnerInboxCases: readonly InboxCase[] = [
  // ---- PI-01·PI-02 판매 승인·반려 ----
  {
    name: 'PI-01 ① 판매 승인이 끝나면 그 판매자에게만 승인 알림 한 줄이 생긴다',
    async run(d) {
      const [seller, other] = [await d.seller(), await d.seller()];
      const r = await d.submitted(seller, { title: '가을 뮤지컬' });
      const ok = await d.approve(r);
      expect(ok.statusCode, ok.payload).toBe(200);
      expect(await d.items(d.person(seller))).toStrictEqual([fresh(d, 'SALE_REVIEW_APPROVED', { productionTitle: '가을 뮤지컬', reapproval: false }, r.productionId)]);
      expect(await d.items(d.person(other))).toEqual([]);
    },
  },
  {
    name: 'PI-01 ② 판매 승인 반려가 끝나면 사유가 든 알림 한 줄이 생긴다',
    async run(d) {
      const seller = await d.seller();
      const r = await d.submitted(seller, { title: '가을 뮤지컬' });
      expect((await d.reject(r, '통신판매업 신고번호가 없습니다')).statusCode).toBe(200);
      expect(await d.items(d.person(seller))).toStrictEqual([fresh(d, 'SALE_REVIEW_REJECTED', { productionTitle: '가을 뮤지컬', reason: '통신판매업 신고번호가 없습니다', reapproval: false }, r.productionId)]);
    },
  },
  {
    name: 'PI-01 ③ 409·422·400으로 거절된 승인·반려는 알림을 만들지 않는다',
    async run(d) {
      const seller = await d.seller();
      const r = await d.submitted(seller);
      // 이 공연의 회차가 아닌 규모만 보내면 회차 규모가 빠진 것이다
      const missing = await d.approve(r, [{ eventId: randomUUID(), scale: 'SMALL' }]);
      expect([missing.statusCode, typeOf(missing)]).toEqual([422, 'sale-review-scales-missing']);
      expect((await d.reject(r, '')).statusCode).toBe(400);
      expect(await d.kinds(seller)).toEqual([]);

      expect((await d.approve(r)).statusCode).toBe(200);
      for (const again of [await d.approve(r), await d.reject(r, '늦은 반려')]) expect([again.statusCode, typeOf(again)]).toEqual([409, 'sale-review-not-submitted']);
      expect(await d.kinds(seller)).toEqual(['SALE_REVIEW_APPROVED']);
    },
  },
  {
    name: 'PI-02 ① 반려된 공연을 같은 사유로 다시 반려하면 새 알림이 없고, 사유가 다르면 생기고, 그 뒤의 승인도 따로 생긴다',
    async run(d) {
      const seller = await d.seller();
      const r = await d.submitted(seller);
      for (const reason of ['신고번호 누락', '신고번호 누락', '포스터 저작권 확인 필요']) {
        d.clock.advance(SEC);
        expect((await d.reject(r, reason)).statusCode).toBe(200);
      }
      const me = d.person(seller);
      expect((await d.items(me)).map((i) => i.vars['reason'])).toEqual(['포스터 저작권 확인 필요', '신고번호 누락']);
      d.clock.advance(SEC);
      expect((await d.approve(r)).statusCode).toBe(200);
      expect(await d.kinds(seller)).toEqual(['SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SALE_REVIEW_REJECTED']);
    },
  },
  {
    name: 'PI-02 ② 다시 요청한 뒤 같은 사유로 반려하면 새 결정이라 새 알림이 생긴다',
    async run(d) {
      const seller = await d.seller();
      const r = await d.submitted(seller);
      expect((await d.reject(r, '신고번호 누락')).statusCode).toBe(200);
      d.clock.advance(SEC);
      await d.resubmit(r);
      expect((await d.reject(r, '신고번호 누락')).statusCode).toBe(200);
      expect(await d.kinds(seller)).toEqual(['SALE_REVIEW_REJECTED', 'SALE_REVIEW_REJECTED']);
    },
  },
  {
    name: 'PI-02 ③ 이미 승인된 공연의 변경 승인·변경 반려는 reapproval이 true이고 저마다 한 줄이다',
    async run(d) {
      const seller = await d.seller();
      const r = await d.submitted(seller);
      expect((await d.approve(r)).statusCode).toBe(200);
      for (const act of [() => d.reject(r, '포스터 교체 필요'), () => d.approve(r)]) {
        d.clock.advance(SEC);
        await d.resubmit(r);
        const done = await act();
        expect(done.statusCode, done.payload).toBe(200);
      }
      expect((await d.items(d.person(seller))).map((i) => [i.kind, i.vars['reapproval']])).toEqual([
        ['SALE_REVIEW_APPROVED', true],
        ['SALE_REVIEW_REJECTED', true],
        ['SALE_REVIEW_APPROVED', false],
      ]);
    },
  },
  {
    name: 'PI-02 ④ 사유는 200자에서 자르고, 자른 뒤가 같아도 사유가 다르면 새 알림이며, 이모지가 자르는 자리에 걸려도 글자가 깨지지 않는다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      const r = await d.submitted(seller);
      const long = '가'.repeat(200);
      for (const reason of [long, `${long}나`, `${long}다`]) {
        d.clock.advance(SEC);
        expect((await d.reject(r, reason)).statusCode).toBe(200);
      }
      expect((await d.items(me)).map((i) => i.vars['reason'])).toEqual([long, long, long]);

      d.clock.advance(SEC);
      const emoji = await d.reject(r, `${'가'.repeat(199)}🎫🎫`);
      expect(emoji.statusCode, emoji.payload).toBe(200);
      const [latest] = await d.items(me);
      const reason = String(latest!.vars['reason']);
      // 짝 잃은 서로게이트가 있으면 UTF-8을 오가며 글자가 바뀐다
      expect(Buffer.from(reason, 'utf8').toString('utf8')).toBe(reason);
      expect(reason.startsWith('가'.repeat(199))).toBe(true);
      expect([...reason].length).toBeLessThanOrEqual(200);
    },
  },
  // ---- PI-03 판매자 정보 변경 ----
  {
    name: 'PI-03 ① 판매자 정보 변경이 승인되면 한 줄이고, 같은 결정을 다시 보내거나 다른 결정이 409여도 한 줄이다',
    async run(d) {
      const seller = await d.seller();
      const id = await d.sellerChange(seller);
      const ok = await d.decide(seller, id, { decision: 'APPLIED', reason: '신고증과 대조했습니다' });
      expect(ok.statusCode, ok.payload).toBe(200);
      const want = [fresh(d, 'SELLER_CHANGE_DECIDED', { result: 'APPROVED' }, null)];
      d.clock.advance(SEC);
      expect((await d.decide(seller, id, { decision: 'APPLIED', reason: '다시 보냄' })).statusCode).toBe(200);
      expect((await d.decide(seller, id, { decision: 'REJECTED', reason: '반려', reasonCategory: 'OTHER' })).statusCode).toBe(409);
      expect(await d.items(d.person(seller))).toStrictEqual(want);
    },
  },
  {
    name: 'PI-03 ② 판매자 정보 변경이 반려되면 결과만 알리고 운영자가 쓴 사유는 싣지 않는다',
    async run(d) {
      const seller = await d.seller();
      const id = await d.sellerChange(seller);
      expect((await d.decide(seller, id, { decision: 'REJECTED', reason: '내부메모-7f3a' })).statusCode).toBe(422);
      expect((await d.decide(seller, id, { decision: 'APPLIED', reason: '승인' }, d.identity.ops('cs_agent'))).statusCode).toBe(403);
      expect(await d.kinds(seller)).toEqual([]);
      const done = await d.decide(seller, id, { decision: 'REJECTED', reason: '내부메모-7f3a', reasonCategory: 'EVIDENCE_MISSING' });
      expect(done.statusCode, done.payload).toBe(200);
      expect(await d.items(d.person(seller))).toStrictEqual([fresh(d, 'SELLER_CHANGE_DECIDED', { result: 'REJECTED' }, null)]);
    },
  },
  // ---- PI-04·PI-05 웹훅 ----
  {
    name: 'PI-04 ① 웹훅은 재시도하는 동안 알리지 않고, 일곱 번째 시도까지 실패해 DEAD가 되면 한 줄이다',
    async run(d) {
      const seller = await d.seller();
      const endpoint = await d.endpoint(seller);
      expect(await d.enqueue(seller)).toHaveLength(1);
      for (const wait of [60, 300, 1_800, 7_200, 21_600, 43_200]) {
        await d.dispatch();
        expect(await d.kinds(seller)).toEqual([]);
        d.clock.advance(wait * SEC);
      }
      await d.dispatch();
      expect(await d.items(d.person(seller))).toStrictEqual([fresh(d, FAILED, { date: kstDay(d.clock.now()) }, endpoint)]);
    },
  },
  {
    name: 'PI-04 ② 같은 날 여러 건이 DEAD가 되어도 주소마다 한 줄이다',
    async run(d) {
      const seller = await d.seller();
      const [a, b] = [await d.endpoint(seller), await d.endpoint(seller)];
      await d.seeds.lastTry(a, d.now());
      await d.seeds.lastTry(a, d.now());
      await d.exhaust(b);
      d.clock.advance(SEC);
      await d.exhaust(a);
      const items = await d.items(d.person(seller));
      expect(items.map((i) => i.kind)).toEqual([FAILED, FAILED]);
      expect(items.map((i) => i.targetId).sort()).toEqual([a, b].sort());
    },
  },
  {
    name: 'PI-04 ③ KST 자정 1밀리초 앞과 자정 정각은 다른 날이라 두 줄이다',
    async run(d) {
      const seller = await d.seller();
      const endpoint = await d.endpoint(seller);
      const midnight = nextKstMidnight(d.clock.now());
      d.clock.advance(midnight - 1 - d.clock.now());
      await d.exhaust(endpoint);
      d.clock.advance(1);
      await d.exhaust(endpoint);
      expect((await d.items(d.person(seller))).map((i) => i.vars)).toEqual([{ date: kstDay(midnight) }, { date: kstDay(midnight - 1) }]);
      // UTC 자정(KST 09:00)을 지나도 같은 KST 날이다
      d.clock.advance(9 * 3_600 * SEC + SEC);
      await d.exhaust(endpoint);
      expect(await d.kinds(seller)).toEqual([FAILED, FAILED]);
    },
  },
  {
    name: 'PI-04 ④ PI-05 ② 파트너가 스스로 끈 것과, 꺼진 주소라 끝난 배달은 알리지 않는다',
    async run(d) {
      const seller = await d.seller();
      const endpoint = await d.endpoint(seller);
      await d.enqueue(seller);
      await d.switchEndpoint(seller, endpoint, 'DISABLED');
      expect((await d.dispatch()).dead).toBeGreaterThanOrEqual(1);
      expect(d.send).not.toHaveBeenCalled();
      expect(await d.kinds(seller)).toEqual([]);
    },
  },
  {
    name: 'PI-05 ① 50번째 DEAD에 주소가 FAILING으로 꺼지면 꺼짐 알림 한 줄이고, 49번째에는 없다',
    async run(d) {
      const seller = await d.seller();
      const endpoint = await d.endpoint(seller);
      await d.seeds.dead(endpoint, 48, new Date(d.clock.now() - 2 * DAY));
      await d.exhaust(endpoint);
      expect(await d.kinds(seller)).toEqual([FAILED]);
      d.clock.advance(SEC);
      // 끈 뒤에 남은 배달은 endpoint-disabled로 끝나고 알림을 더하지 않는다
      await d.seeds.lastTry(endpoint, d.now());
      await d.exhaust(endpoint);
      expect(await d.endpointState(seller, endpoint)).toMatchObject({ status: 'DISABLED', disabledReason: 'FAILING' });
      const items = await d.items(d.person(seller));
      expect(items.filter((i) => i.kind === DISABLED)).toStrictEqual([fresh(d, DISABLED, {}, endpoint)]);
      expect(items.filter((i) => i.kind === FAILED)).toHaveLength(1);
      expect(items).toHaveLength(2);
    },
  },
  {
    name: 'PI-05 ③ 다시 켠 주소가 또 꺼지면 꺼짐 알림이 새로 생긴다',
    async run(d) {
      const seller = await d.seller();
      const endpoint = await d.endpoint(seller);
      await d.seeds.dead(endpoint, 49, new Date(d.clock.now() - DAY));
      await d.exhaust(endpoint);
      await d.switchEndpoint(seller, endpoint, 'ACTIVE');
      d.clock.advance(SEC);
      await d.exhaust(endpoint);
      expect((await d.kinds(seller)).filter((k) => k === DISABLED)).toHaveLength(2);
    },
  },
  // ---- PI-06 지급 연기 ----
  {
    name: 'PI-06 ① 지급 연기를 받으면 한 줄이고, 같은 noticeId가 다시 오면 처음 날짜의 한 줄만 남는다',
    async run(d) {
      const seller = await d.seller();
      const noticeId = d.noticeId(seller);
      expect((await d.postpone(seller, noticeId, '2026-12-24')).statusCode).toBe(202);
      const want = [fresh(d, 'PAYOUT_POSTPONED', { payoutDate: '2026-12-24' }, null)];
      d.clock.advance(SEC);
      const again = await d.postpone(seller, noticeId, '2026-12-28');
      expect(bodyOf(again)).toEqual({ created: 0, duplicate: 1 });
      expect(await d.items(d.person(seller))).toStrictEqual(want);
      // 다른 묶음의 연기는 다른 알림이다
      expect((await d.postpone(seller, d.noticeId(seller), '2026-12-28')).statusCode).toBe(202);
      expect(await d.kinds(seller)).toEqual(['PAYOUT_POSTPONED', 'PAYOUT_POSTPONED']);
    },
  },
  {
    name: 'PI-06 ② 메일 주소가 없거나 메일 발송이 실패해도 알림은 한 줄 있고, 422로 거절된 사건은 만들지 않는다',
    async run(d) {
      const [noEmail, failing] = [await d.seller(null), await d.seller()];
      for (const seller of [noEmail, failing]) expect((await d.postpone(seller, d.noticeId(seller))).statusCode).toBe(202);
      const mail = vi.spyOn(d.mail, 'send').mockRejectedValue(new Error('메일 대행이 멈췄다'));
      await d.mailRound();
      expect(mail).toHaveBeenCalled();
      mail.mockRestore();
      for (const seller of [noEmail, failing]) expect(await d.kinds(seller)).toEqual(['PAYOUT_POSTPONED']);

      expect((await d.postpone(failing, d.noticeId(failing), '2026-02-30')).statusCode).toBe(422);
      expect(await d.kinds(failing)).toEqual(['PAYOUT_POSTPONED']);
    },
  },
  // ---- PI-07 목록 ----
  {
    name: 'PI-07 ① 새것부터 기본 20개를 주고, 커서로 이으면 겹침도 빠짐도 없으며 마지막 쪽의 nextCursor는 null이다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      await d.fill(seller, 25);
      // 같은 시각에 생긴 알림이 쪽 경계에 걸려도 빠지지 않는다
      await d.fill(seller, 20, 0);
      const all = await d.items(me);
      expect(all).toHaveLength(45);
      expect(all.map((i) => i.createdAt)).toEqual(all.map((i) => i.createdAt).sort().reverse());
      expect(new Set(all.map((i) => i.notificationId)).size).toBe(45);
      for (const i of all) expect(Object.keys(i).sort()).toEqual(KEYS);

      for (const [query, sizes] of [['', [20, 20, 5]], ['limit=15', [15, 15, 15]]] as const) {
        const got: string[] = [];
        let cursor: string | null = null;
        for (const size of sizes) {
          const r = await d.list(me, `?${query}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
          expect(r.statusCode, r.payload).toBe(200);
          const page = bodyOf<{ items: { notificationId: string }[]; nextCursor: string | null }>(r);
          expect(page.items).toHaveLength(size);
          got.push(...page.items.map((i) => i.notificationId));
          cursor = page.nextCursor;
          expect(typeof cursor === 'string').toBe(got.length < 45);
        }
        expect(cursor).toBeNull();
        expect(got).toEqual(all.map((i) => i.notificationId));
      }
    },
  },
  {
    name: 'PI-07 ② 커서가 틀리면 400 invalid-cursor이고, limit은 1부터 50까지만 받는다',
    async run(d) {
      const me = d.person(await d.seller());
      for (const cursor of ['not-a-cursor', '%00', Buffer.from('v1:1:nope').toString('base64url'), Buffer.from(`v1:99999999999999999999:${randomUUID()}`).toString('base64url')]) {
        const r = await d.list(me, `?cursor=${cursor}`);
        expect([cursor, r.statusCode, typeOf(r)]).toEqual([cursor, 400, 'invalid-cursor']);
      }
      for (const limit of ['0', '51', 'x']) expect([limit, (await d.list(me, `?limit=${limit}`)).statusCode]).toEqual([limit, 400]);
      for (const limit of ['1', '50']) expect([limit, (await d.list(me, `?limit=${limit}`)).statusCode]).toEqual([limit, 200]);
    },
  },
  {
    name: 'PI-07 ③ 쪽을 넘기는 사이 새 알림이 와도 앞 쪽과 겹치지 않고 처음에 있던 나머지가 차례대로 다 나온다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      await d.fill(seller, 7);
      const before = (await d.items(me)).map((i) => i.notificationId);
      const got: string[] = [];
      let cursor: string | null = null;
      for (const size of [3, 3, 1]) {
        const r = await d.list(me, `?limit=3${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
        expect(r.statusCode, r.payload).toBe(200);
        const page = bodyOf<{ items: { notificationId: string }[]; nextCursor: string | null }>(r);
        expect(page.items).toHaveLength(size);
        got.push(...page.items.map((i) => i.notificationId));
        cursor = page.nextCursor;
        await d.fill(seller, 1);
      }
      expect(cursor).toBeNull();
      expect(got).toEqual(before);
    },
  },
  // ---- PI-08·PI-09 읽음 ----
  {
    name: 'PI-08 ① 읽지 않은 수는 부른 사람의 것이고, 99까지 세고 100부터는 { count: 100, capped: true }다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      expect(await d.count(me)).toEqual({ count: 0, capped: false });
      await d.fill(seller, 99);
      expect(await d.count(me)).toEqual({ count: 99, capped: false });
      await d.fill(seller, 1);
      expect(await d.count(me)).toEqual({ count: 100, capped: true });
      await d.fill(seller, 1);
      expect(await d.count(me)).toEqual({ count: 100, capped: true });
      const [first, second] = await d.items(me);
      for (const i of [first!, second!]) expect((await d.read(me, i.notificationId)).statusCode).toBe(204);
      expect(await d.count(me)).toEqual({ count: 99, capped: false });
      expect(await d.count(d.person(seller, 'partner_member'))).toEqual({ count: 100, capped: true });
    },
  },
  {
    name: 'PI-09 ① 하나 읽음은 부른 사람의 것만 적고, 다시 불러도 204이며 처음 읽은 시각이 남는다',
    async run(d) {
      const seller = await d.seller();
      const [me, colleague] = [d.person(seller), d.person(seller, 'partner_member')];
      await d.fill(seller, 2);
      const [latest, older] = await d.items(me);
      d.clock.advance(SEC);
      const readAt = d.now().toISOString();
      const first = await d.read(me, latest!.notificationId);
      expect([first.statusCode, first.payload]).toEqual([204, '']);
      d.clock.advance(60 * SEC);
      expect((await d.read(me, latest!.notificationId)).statusCode).toBe(204);
      expect(await d.items(me)).toEqual([{ ...latest, readAt }, older]);
      expect(await d.count(me)).toEqual({ count: 1, capped: false });
      expect(await d.items(colleague)).toEqual([latest, older]);
      expect(await d.count(colleague)).toEqual({ count: 2, capped: false });
    },
  },
  {
    name: 'PI-09 ② 다른 판매자의 알림·없는 ID·꼴이 틀린 ID는 같은 404 notification-not-found이고 아무것도 읽음이 되지 않는다',
    async run(d) {
      const [seller, other] = [await d.seller(), await d.seller()];
      await d.fill(seller, 1);
      const [theirs] = await d.items(d.person(seller));
      const me = d.person(other);
      const answers = [];
      for (const id of [theirs!.notificationId, randomUUID(), 'not-a-uuid', '1', "x'%20or%201=1"]) {
        const r = await d.read(me, id);
        const { instance: _i, traceId: _t, ...rest } = bodyOf(r);
        answers.push({ status: r.statusCode, cache: r.headers['cache-control'], rest });
      }
      expect(typeOf(await d.read(me, randomUUID()))).toBe('notification-not-found');
      expect(answers[0]!.status).toBe(404);
      for (const a of answers) expect(a).toEqual(answers[0]);
      expect(await d.count(d.person(seller))).toEqual({ count: 1, capped: false });
    },
  },
  {
    name: 'PI-09 ③ 모두 읽음은 부른 사람의 것만 적고, 먼저 읽은 시각은 남고, 그 뒤에 생긴 알림은 읽지 않은 채다',
    async run(d) {
      const [seller, other] = [await d.seller(), await d.seller()];
      const [me, colleague] = [d.person(seller), d.person(seller, 'partner_member')];
      await d.fill(seller, 3);
      await d.fill(other, 1);
      const before = await d.items(me);
      const early = d.now().toISOString();
      expect((await d.read(me, before[1]!.notificationId)).statusCode).toBe(204);
      d.clock.advance(SEC);
      const late = d.now().toISOString();
      const all = await d.readAll(me);
      expect([all.statusCode, all.payload]).toEqual([204, '']);
      expect((await d.items(me)).map((i) => i.readAt)).toEqual([late, early, late]);
      expect(await d.count(me)).toEqual({ count: 0, capped: false });
      d.clock.advance(SEC);
      expect((await d.readAll(me)).statusCode).toBe(204);
      expect((await d.items(me)).map((i) => i.readAt)).toEqual([late, early, late]);

      await d.fill(seller, 1);
      expect(await d.count(me)).toEqual({ count: 1, capped: false });
      expect(await d.count(colleague)).toEqual({ count: 4, capped: false });
      expect(await d.count(d.person(other))).toEqual({ count: 1, capped: false });
    },
  },
  {
    name: 'PI-09 ④ 100개가 넘어도 모두 읽음이 되면 0이다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      await d.fill(seller, 103);
      expect((await d.readAll(me)).statusCode).toBe(204);
      expect(await d.count(me)).toEqual({ count: 0, capped: false });
    },
  },
  // ---- PI-11 권한 ----
  {
    name: 'PI-11 ① 두 역할 모두 읽고 읽음을 적으며, 응답은 private, no-store다 [ASVS v5.0.0-8.3.1]',
    async run(d) {
      const seller = await d.seller();
      await d.fill(seller, 1);
      for (const role of ['partner_admin', 'partner_member'] as const) {
        const me = d.person(seller, role);
        const [item] = await d.items(me);
        const answers = [await d.list(me), await d.unread(me), await d.read(me, item!.notificationId), await d.readAll(me), await d.read(me, randomUUID())];
        expect(answers.map((r) => [r.statusCode, r.headers['cache-control']])).toEqual([[200, NO_STORE], [200, NO_STORE], [204, NO_STORE], [204, NO_STORE], [404, NO_STORE]]);
      }
    },
  },
  {
    name: 'PI-11 ② 신원이 없거나 관제 신원이면 네 경로 모두 401이고 읽음도 적지 않는다 [ASVS v5.0.0-8.2.2]',
    async run(d) {
      const seller = await d.seller();
      await d.fill(seller, 1);
      const [item] = await d.items(d.person(seller));
      for (const who of [{}, d.identity.ops('commander')]) {
        const answers = [await d.list(who), await d.unread(who), await d.read(who, item!.notificationId), await d.readAll(who)];
        expect(answers.map((r) => r.statusCode)).toEqual([401, 401, 401, 401]);
      }
      expect(await d.count(d.person(seller))).toEqual({ count: 1, capped: false });
    },
  },
];
