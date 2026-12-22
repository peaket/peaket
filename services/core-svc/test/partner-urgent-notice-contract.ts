// 파트너 긴급 공지의 공용 계약 사례(UN-01~UN-06·UN-11, ADR-0518, SCR-062).
// 메모리(test/partner-urgent-notice.http.test.ts)와 실제 PostgreSQL(test-int/partner-urgent-notice.int.test.ts)이 같은 사례를 돈다(mock-policy '행동 짝').
// 정본: 계획 FEAT-partner-urgent-notice-2026-12-22 §2, ADR-0518, docs/api/openapi.yaml PartnerNotification·PartnerNotificationUnreadCount.
// 사례끼리 판매자를 나눠 쓰지 않는다. '전체' 공지는 앞 사례의 판매자에게도 가므로 수는 늘어난 만큼으로 본다. 시계는 앞으로만 간다.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { bodyOf, DAY, kstDay, SEC, typeOf } from './partner-inbox-support.js';
import { BODY, KIND, TITLE, type UrgentDriver } from './partner-urgent-notice-support.js';

export interface UrgentCase {
  readonly name: string;
  run(d: UrgentDriver): Promise<void>;
}

const MIN = 60 * SEC;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ago = (d: UrgentDriver, ms: number): Date => new Date(d.clock.now() - ms);
/** 아직 읽지 않은 긴급 공지 하나의 온전한 모양. 칸이 더 있어도 실패한다 */
const row = (vars: Record<string, unknown>, createdAt: Date) => ({ notificationId: expect.stringMatching(UUID), kind: KIND, vars, targetId: null, createdAt: createdAt.toISOString(), readAt: null });
const VARS = { phase: 'OCCURRED', title: TITLE, body: BODY, popup: true, email: true };

export const urgentCases: readonly UrgentCase[] = [
  // ---- UN-01·UN-03 ----
  {
    name: 'UN-01 ① UN-03 전체 공지는 등록된 모든 판매자에게 한 줄씩 생기고, 값은 말머리·제목·본문·채널뿐이며 만든 시각은 보낸 시각이다 [ASVS v5.0.0-14.2.6]',
    async run(d) {
      const before = await d.accepted(d.notice());
      const sellers = [(await d.mailed()).id, (await d.mailed()).id, await d.seller(null)];
      const at = ago(d, 2 * MIN);
      expect(await d.accepted(d.notice({ sentAt: at.toISOString() }))).toBe(before + 3);
      for (const id of sellers) expect(await d.items(d.person(id))).toStrictEqual([row(VARS, at)]);
    },
  },
  {
    name: 'UN-01 ② 회차 공지는 그 회차 공연의 판매자에게만 가고 다른 판매자에게는 알림도 메일도 없다 [ASVS v5.0.0-8.2.2]',
    async run(d) {
      const [mine, other] = [await d.mailed(), await d.mailed()];
      const r = await d.submitted(mine.id);
      await d.submitted(other.id);
      expect(await d.accepted(d.notice(d.toRound(r)))).toBe(1);
      expect(await d.notices(mine.id)).toStrictEqual([row(VARS, d.now())]);
      expect(await d.items(d.person(other.id))).toEqual([]);
      expect([(await d.mailsTo(mine.email)).length, (await d.mailsTo(other.email)).length]).toEqual([1, 0]);
    },
  },
  {
    name: 'UN-01 ③ 공지 뒤에 등록된 판매자에게는 앞의 공지가 없다',
    async run(d) {
      await d.accepted(d.notice());
      const late = await d.mailed();
      expect(await d.items(d.person(late.id))).toEqual([]);
      expect(await d.mailsTo(late.email)).toEqual([]);
    },
  },
  {
    name: 'UN-01 ⑥ UN-02 답을 잃어 다시 보내는 사이 등록된 판매자는 다시 온 요청에서 받고 판매자 수에도 들며, 앞서 받은 판매자는 그대로 한 줄·한 통이다 [ASVS v5.0.0-2.3.4]',
    async run(d) {
      const early = await d.mailed();
      const at = d.now();
      const notice = d.notice();
      const count = await d.accepted(notice);
      expect(await d.mailsTo(early.email)).toHaveLength(1);
      d.clock.advance(MIN);
      const late = await d.mailed();
      for (let i = 0; i < 2; i += 1) expect(await d.accepted(notice)).toBe(count + 1);
      for (const s of [early, late]) {
        expect(await d.notices(s.id)).toStrictEqual([row(VARS, at)]);
        expect(await d.mailsTo(s.email)).toHaveLength(1);
      }
    },
  },
  {
    name: 'UN-03 ② 팝업 여부와 이메일 여부는 고른 채널을 따르고, 이메일만 골라도 알림함에는 남는다',
    async run(d) {
      const s = await d.mailed();
      const r = await d.submitted(s.id);
      const got: unknown[] = [];
      for (const channels of [['CONSOLE_POPUP'], ['EMAIL'], ['EMAIL', 'CONSOLE_POPUP']]) {
        d.clock.advance(SEC);
        await d.accepted(d.notice({ ...d.toRound(r), channels }));
        const { popup, email } = (await d.notices(s.id))[0]!.vars;
        got.push([popup, email]);
      }
      expect(got).toEqual([[true, false], [false, true], [true, true]]);
    },
  },
  {
    name: 'UN-03 ③ 제목 40자와 본문 500자를 자르지 않고, 줄바꿈·이모지·HTML 꼴 글자를 그대로 싣는다 [ASVS v5.0.0-1.2.1]',
    async run(d) {
      const s = await d.mailed();
      const r = await d.submitted(s.id);
      const texts = [
        { title: '🎫'.repeat(40), body: `${'가'.repeat(248)}\n\n${'🎫'.repeat(250)}` },
        { title: '<b>급함</b> & "확인"', body: '<img src=x onerror=alert(1)>\n&amp;' },
      ];
      for (const text of texts) {
        d.clock.advance(SEC);
        await d.accepted(d.notice({ ...d.toRound(r), ...text }));
        expect((await d.notices(s.id))[0]!.vars).toMatchObject(text);
      }
    },
  },

  // ---- UN-02 ----
  {
    name: 'UN-02 ① 같은 공지가 다시 와도(메일이 나간 뒤에도) 판매자마다 한 줄·한 통이고 받은 수도 같으며, 글이 같아도 다른 공지면 새 줄이다 [ASVS v5.0.0-2.3.4]',
    async run(d) {
      const sellers = [await d.mailed(), await d.mailed()];
      const notice = d.notice();
      const count = await d.accepted(notice);
      for (const s of sellers) expect(await d.mailsTo(s.email)).toHaveLength(1);
      for (const wait of [0, MIN, 10 * MIN]) {
        d.clock.advance(wait);
        expect(await d.accepted(notice)).toBe(count);
      }
      for (const s of sellers) {
        expect(await d.notices(s.id)).toHaveLength(1);
        expect(await d.mailsTo(s.email)).toHaveLength(1);
      }
      await d.accepted({ ...notice, noticeId: randomUUID() });
      for (const s of sellers) {
        expect(await d.notices(s.id)).toHaveLength(2);
        expect(await d.mailsTo(s.email)).toHaveLength(2);
      }
    },
  },

  // ---- UN-04 ----
  {
    name: 'UN-04 ① 채널에 이메일이 없으면 메일을 만들지 않는다',
    async run(d) {
      const s = await d.mailed();
      await d.accepted(d.notice({ channels: ['CONSOLE_POPUP'] }));
      expect(await d.notices(s.id)).toHaveLength(1);
      expect(await d.mailsTo(s.email)).toEqual([]);
    },
  },
  {
    name: 'UN-04 ② 보낸 시각에서 24시간이 되기 전까지는 메일을 보내고, 지나면 보내지 않고 못 보낸 것으로 끝낸다',
    async run(d) {
      // 받은 때가 아니라 보낸 시각에서 센다: 23시간 59분 늦게 받은 공지다
      const sentAt = ago(d, DAY - MIN).toISOString();
      const [edge, late] = [await d.mailed(), await d.mailed()];
      await d.accepted(d.notice({ ...d.toRound(await d.submitted(edge.id)), sentAt }));
      expect(await d.mailsTo(edge.email), '24시간이 되기 1분 전').toHaveLength(1);
      await d.accepted(d.notice({ ...d.toRound(await d.submitted(late.id)), sentAt }));
      const dead = await d.undelivered();
      d.clock.advance(MIN + SEC);
      expect(await d.mailsTo(late.email), '24시간을 넘긴 뒤').toEqual([]);
      expect(await d.undelivered()).toBe(dead + 1);
    },
  },
  {
    name: 'UN-04 ③ 이메일이 없는 판매자도 알림함에는 받고, 다른 판매자의 메일을 막지 않는다',
    async run(d) {
      const [bare, s] = [await d.seller(null), await d.mailed()];
      await d.accepted(d.notice());
      expect(await d.notices(bare)).toHaveLength(1);
      expect(await d.mailsTo(s.email)).toHaveLength(1);
    },
  },
  {
    name: 'UN-04 ④ UN-05 지급 연기와 긴급 공지를 한 바퀴에 보내도 저마다 제 글이고, 지급 연기의 알림도 그대로다',
    async run(d) {
      const s = await d.mailed();
      expect((await d.postpone(s.id, d.noticeId(s.id), '2027-06-24')).statusCode).toBe(202);
      await d.accepted(d.notice());
      const mails = await d.mailsTo(s.email);
      expect(mails.map((m) => m.subject).sort()).toEqual(['[PEAKET] 정산 지급일이 6월 24일(목)로 바뀌었습니다', `[PEAKET] [발생] ${TITLE}`].sort());
      const postponed = mails.find((m) => m.subject.includes('지급일'))!;
      expect(postponed.body).toBe(
        '지급 처리가 마감 시각까지 끝나지 않아 정산 지급일이 2027년 6월 24일(목)로 미뤄졌습니다. 정산서의 지급액은 바뀌지 않았고, 따로 하실 일은 없습니다. 자세한 내용은 파트너 콘솔의 정산 화면에서 확인해 주세요. 궁금한 점은 파트너 지원으로 문의해 주세요.',
      );
      expect((await d.items(d.person(s.id))).find((i) => i.kind === 'PAYOUT_POSTPONED')?.vars).toEqual({ payoutDate: '2027-06-24' });
    },
  },

  // ---- UN-05 ----
  {
    name: 'UN-05 ① 메일 제목은 말머리가 붙은 공지 제목이고, 본문에 공지 본문·보낸 시각(KST)·알림함 안내가 있으며, 글자만 있는 메일이다 [ASVS v5.0.0-1.2.1]',
    async run(d) {
      const s = await d.mailed();
      const r = await d.submitted(s.id);
      const body = '첫 줄입니다.\n<b>둘째 줄</b>입니다.';
      // 가장 최근의 KST 00:30. UTC로는 전날이다(날짜를 UTC로 적으면 하루 어긋난다)
      const midnight = Date.parse(`${kstDay(d.clock.now() - 30 * MIN)}T00:30:00+09:00`);
      for (const [phase, prefix, sentAt] of [
        ['OCCURRED', '[발생]', ago(d, 7 * MIN)],
        ['ONGOING', '[진행]', new Date(midnight)],
        ['RESOLVED', '[해결]', ago(d, MIN)],
      ] as const) {
        await d.accepted(d.notice({ ...d.toRound(r), phase, title: '결제 지연', body, sentAt: sentAt.toISOString() }));
        const mail = (await d.mailsTo(s.email)).at(-1)!;
        expect(mail.subject).toBe(`[PEAKET] ${prefix} 결제 지연`);
        expect(mail.body).toContain(body);
        expect(mail.body).toContain('파트너 콘솔 알림함에서도 볼 수 있습니다');
        const kst = new Date(sentAt.getTime() + 9 * 60 * MIN);
        const stamp = mail.body.split('\n').find((line) => line.includes('KST')) ?? '';
        expect(stamp).toMatch(new RegExp(`(?<!\\d)${kst.getUTCMonth() + 1}(월 |/)${kst.getUTCDate()}(?!\\d)`));
        expect(stamp).toContain(kst.toISOString().slice(11, 16));
        expect(mail.headers).toEqual({ 'content-type': 'text/plain; charset=utf-8' });
        expect(Object.keys(mail).filter((k) => /html/i.test(k))).toEqual([]);
      }
    },
  },
  {
    name: 'UN-05 ② 제목에 줄바꿈이 들어 와도 받아서 한 줄의 메일 제목으로 보낸다 [ASVS v5.0.0-1.3.11]',
    async run(d) {
      const s = await d.mailed();
      const r = await d.submitted(s.id);
      for (const br of ['\r\n', '\n', '\r']) {
        await d.accepted(d.notice({ ...d.toRound(r), title: `결제 지연${br}Bcc: all@evil.example` }));
        const mail = (await d.mailsTo(s.email)).at(-1)!;
        expect(mail.subject).toMatch(/^\[PEAKET\] \[발생\] 결제 지연[^\r\n]*Bcc: all@evil\.example$/);
        expect(mail.to).toBe(s.email);
        expect(Object.keys(mail.headers ?? {})).toEqual(['content-type']);
      }
    },
  },

  // ---- UN-06 ----
  {
    name: 'UN-06 ① 내부 토큰이 없거나 틀리면 401이고 알림도 메일도 없다 [ASVS v5.0.0-13.2.1]',
    async run(d) {
      const s = await d.mailed();
      for (const headers of [{}, { 'x-peaket-internal-token': 'wrong' }, d.person(s.id), d.identity.ops('commander')]) {
        const r = await d.post(d.notice(), headers);
        expect([r.statusCode, typeOf(r)]).toEqual([401, 'unauthenticated']);
      }
      expect(await d.items(d.person(s.id))).toEqual([]);
      expect(await d.mailsTo(s.email)).toEqual([]);
    },
  },
  {
    name: 'UN-06 ② 꼴이 틀리거나 정하지 않은 칸이 있으면 422 invalid-notify-event이고, 받은 값을 오류 글에 싣지 않으며, 아무에게도 남지 않는다 [ASVS v5.0.0-2.2.1]',
    async run(d) {
      const s = await d.mailed();
      const r = await d.submitted(s.id);
      const secret = '내부메모-7f3a';
      const bad: Record<string, unknown> = {
        배열: [d.notice()],
        '공지 ID가 없음': d.notice({ noticeId: undefined }),
        '공지 ID가 UUID가 아님': d.notice({ noticeId: secret }),
        '모르는 대상': d.notice({ targetKind: secret }),
        '회차 대상인데 회차가 없음': d.notice({ targetKind: 'EVENT' }),
        '회차 ID가 UUID가 아님': d.notice({ targetKind: 'EVENT', eventId: secret }),
        // 회차를 고른 공지가 전체로 나가지 않게 한다
        '전체 대상인데 회차가 있음': d.notice({ eventId: r.eventId }),
        '모르는 말머리': d.notice({ phase: secret }),
        '제목이 빔': d.notice({ title: '' }),
        '본문이 없음': d.notice({ body: undefined }),
        '채널이 빔': d.notice({ channels: [] }),
        '모르는 채널': d.notice({ channels: ['CONSOLE_POPUP', secret] }),
        '보낸 시각이 틀림': d.notice({ sentAt: secret }),
        '보낸 시각이 없음': d.notice({ sentAt: undefined }),
        // 보낸 사람·역할이 실려 와도 조용히 저장되지 않는다(UN-03)
        '모르는 칸': d.notice({ sentBy: secret, sentByRole: 'operator' }),
      };
      for (const [what, body] of Object.entries(bad)) {
        const res = await d.post(body);
        expect([what, res.statusCode, typeOf(res)]).toEqual([what, 422, 'invalid-notify-event']);
        expect(res.payload).not.toContain(secret);
      }
      expect(await d.items(d.person(s.id))).toEqual([]);
      expect(await d.mailsTo(s.email)).toEqual([]);
    },
  },
  {
    name: 'UN-06 ③ 없는 회차를 가리키면 422이고 아무에게도 남지 않으며, 답에 그 ID가 없다',
    async run(d) {
      const s = await d.mailed();
      await d.submitted(s.id);
      const eventId = randomUUID();
      const res = await d.post(d.notice({ targetKind: 'EVENT', eventId }));
      expect([res.statusCode, typeOf(res)]).toEqual([422, 'invalid-notify-event']);
      expect(res.payload).not.toContain(eventId);
      expect(await d.items(d.person(s.id))).toEqual([]);
      expect(await d.mailsTo(s.email)).toEqual([]);
    },
  },

  // ---- UN-11 ----
  {
    name: 'UN-11 ① 팝업 공지는 그 판매자의 두 사람에게 저마다 알림 그대로 오고, 한 사람이 읽으면 그 사람에게만 null이 된다 [ASVS v5.0.0-8.2.2]',
    async run(d) {
      const [mine, other] = [await d.seller(), await d.seller()];
      const [admin, member, outsider] = [d.person(mine), d.person(mine, 'partner_member'), d.person(other)];
      expect(await d.urgent(admin)).toBeNull();
      await d.accepted(d.notice(d.toRound(await d.submitted(mine))));
      const shown = await d.urgent(admin);
      expect(shown).toStrictEqual(row(VARS, d.now()));
      expect(await d.urgent(member)).toStrictEqual(shown);
      expect(await d.urgent(outsider)).toBeNull();
      expect((await d.read(admin, shown!.notificationId)).statusCode).toBe(204);
      expect(await d.urgent(admin)).toBeNull();
      expect(await d.urgent(member)).toStrictEqual(shown);
      expect(await d.count(member)).toEqual({ count: 1, capped: false });
    },
  },
  {
    name: 'UN-11 ② 이메일만 고른 공지는 오지 않고, 앞서 온 팝업 공지를 가리지도 않는다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      const round = d.toRound(await d.submitted(seller));
      await d.accepted(d.notice({ ...round, channels: ['EMAIL'] }));
      expect(await d.urgent(me)).toBeNull();
      d.clock.advance(MIN);
      await d.accepted(d.notice({ ...round, title: '팝업 공지', channels: ['CONSOLE_POPUP'] }));
      d.clock.advance(MIN);
      await d.accepted(d.notice({ ...round, channels: ['EMAIL'] }));
      expect((await d.urgent(me))?.vars['title']).toBe('팝업 공지');
    },
  },
  {
    name: 'UN-11 ③ 여럿이면 보낸 시각이 가장 늦은 것만 오고, 그것을 읽으면 앞선 것도 늦게 닿은 옛 공지도 오지 않으며 알림함에는 읽지 않은 채 남는다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      const round = d.toRound(await d.submitted(seller));
      const at = (min: number) => new Date(d.clock.now() - min * MIN).toISOString();
      const [first, latest, delayed] = [d.notice({ ...round, title: '첫째', sentAt: at(30) }), d.notice({ ...round, title: '최근', sentAt: at(10) }), d.notice({ ...round, title: '늦게 닿음', sentAt: at(20) })];
      await d.accepted(first);
      await d.accepted(latest);
      expect((await d.urgent(me))?.vars['title']).toBe('최근');
      await d.accepted(delayed);
      const shown = await d.urgent(me);
      expect(shown?.vars['title']).toBe('최근');
      expect((await d.read(me, shown!.notificationId)).statusCode).toBe(204);
      expect(await d.urgent(me)).toBeNull();
      expect((await d.items(me)).map((i) => [i.vars['title'], i.readAt !== null])).toEqual([['최근', true], ['늦게 닿음', false], ['첫째', false]]);
    },
  },
  {
    name: 'UN-11 ④ 보낸 시각에서 24시간이 지나면 읽지 않았어도 null이고, 알림함에는 읽지 않은 채 남는다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      await d.accepted(d.notice({ ...d.toRound(await d.submitted(seller)), sentAt: ago(d, 60 * MIN).toISOString() }));
      d.clock.advance(23 * 60 * MIN - MIN);
      expect(await d.urgent(me)).not.toBeNull();
      d.clock.advance(MIN + SEC);
      expect(await d.urgent(me)).toBeNull();
      expect((await d.notices(seller)).map((i) => i.readAt)).toEqual([null]);
      expect(await d.count(me)).toEqual({ count: 1, capped: false });
    },
  },
  {
    name: 'UN-11 ⑤ 뒤에 다른 알림이 100개 넘게 쌓여도 팝업 공지는 오고, 모두 읽음이면 null이며, 그 뒤의 새 공지는 온다',
    async run(d) {
      const seller = await d.seller();
      const me = d.person(seller);
      const round = d.toRound(await d.submitted(seller));
      await d.accepted(d.notice(round));
      await d.fill(seller, 105);
      expect((await d.urgent(me))?.kind).toBe(KIND);
      expect(await d.count(me)).toEqual({ count: 100, capped: true });
      expect((await d.readAll(me)).statusCode).toBe(204);
      expect(await d.urgent(me)).toBeNull();
      d.clock.advance(MIN);
      await d.accepted(d.notice({ ...round, phase: 'RESOLVED' }));
      expect((await d.urgent(me))?.vars['phase']).toBe('RESOLVED');
    },
  },
  {
    name: 'UN-11 ⑥ UN-15 긴급 공지가 아닌 알림만 있으면 null이고, 답의 모양은 { count, capped, urgent }뿐이다',
    async run(d) {
      const seller = await d.seller();
      await d.fill(seller, 1);
      const r = await d.unread(d.person(seller));
      expect(bodyOf(r)).toStrictEqual({ count: 1, capped: false, urgent: null });
      expect(r.headers['cache-control']).toBe('private, no-store');
    },
  },
];
