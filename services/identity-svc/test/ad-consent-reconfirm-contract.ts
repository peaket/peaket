// 광고성 정보 수신 동의를 2년마다 확인하는 규칙(I-T97, 정보통신망법 §50⑧, ADR-0621). 메모리와 PostgreSQL 저장소가 같은 시험을 지난다.
import { randomUUID } from 'node:crypto';
import { AdConsentChanged } from '@peaket/contracts/asyncapi';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { ReconfirmAdConsents } from '../src/modules/session/application/reconfirm-ad-consents.js';
import type { SessionStore } from '../src/modules/session/domain/ports.js';

const DAY = 86_400_000;
const AGREED = Date.parse('2026-12-27T03:00:00.000Z');
/** 2028-12-27의 30일 전 */
const DUE = Date.parse('2028-11-27T03:00:00.000Z');

export interface ReconfirmStage {
  store: SessionStore;
  /** 그 계정의 identity.ad-consents-changed 사건(적은 차례) */
  events(accountId: string): Promise<Record<string, unknown>[]>;
}

export function adConsentReconfirmContract(name: string, stage: () => ReconfirmStage): void {
  describe(`${name}: 광고 수신 동의 2년마다 확인`, () => {
    const fan = async (consents: { version?: string; at?: number }[] = [{}]): Promise<string> => {
      const id = randomUUID();
      const { store } = stage();
      await store.transaction((tx) => tx.createAccount({ id, email: `${id}@example.com`, emailVerified: true }, AGREED));
      for (const c of consents) await store.transaction((tx) => tx.saveConsent({ accountId: id, kind: 'MARKETING', noticeVersion: c.version ?? '2026-12-24', channels: 'EMAIL,PUSH', now: c.at ?? AGREED }));
      return id;
    };
    const runAt = (now: number) => new ReconfirmAdConsents(stage().store, fakeClock({ now })).run();
    const dueOf = async (id: string) => (await stage().events(id)).filter((e) => e.change === 'RECONFIRM_DUE');

    test('I-T97 ① 2년이 되기 30일 전에 동의한 날을 실어 한 번만 적고, 다시 2년이 될 때 또 적는다', async () => {
      const id = await fan();
      await runAt(DUE - 1);
      expect(await dueOf(id)).toEqual([]);
      await runAt(DUE);
      await runAt(DUE + DAY);
      const [e, ...more] = await dueOf(id);
      expect(more).toEqual([]);
      expect(e).toEqual({ eventKey: expect.any(String), accountId: id, change: 'RECONFIRM_DUE', agreedAt: new Date(AGREED).toISOString(), occurredAt: new Date(DUE).toISOString() });
      expect(AdConsentChanged.safeParse(e).success).toBe(true);
      await runAt(Date.parse('2030-10-28T03:00:00.000Z'));
      expect(await dueOf(id)).toHaveLength(2);
    });

    test('I-T97 ② 새 판에 다시 동의했으면 그 동의부터 2년을 세고, 철회했거나 이용 중이 아닌 계정에는 적지 않는다', async () => {
      const again = await fan([{}, { version: '2027-06-01', at: AGREED + 200 * DAY }]);
      const withdrawn = await fan();
      const gone = await fan();
      const { store } = stage();
      await store.transaction((tx) => tx.deleteConsentsOf(withdrawn, 'MARKETING'));
      await store.transaction((tx) => tx.eraseAccount(gone, AGREED + DAY));
      await runAt(DUE);
      for (const id of [again, withdrawn, gone]) expect(await dueOf(id)).toEqual([]);
      await runAt(DUE + 200 * DAY);
      expect((await dueOf(again)).map((e) => e.agreedAt)).toEqual([new Date(AGREED + 200 * DAY).toISOString()]);
    });

    test('I-T97 ③ 한 묶음(200)을 넘는 계정도 한 번에 모두 적는다', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 201; i++) ids.push(await fan());
      await runAt(DUE);
      for (const id of ids) expect(await dueOf(id)).toHaveLength(1);
    });
  });
}
