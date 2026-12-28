// 스태프 로그인과 계정 삭제가 겹칠 때(ADR-0490, identity §2.1). 계정을 찾은 뒤 잠그기 전에 삭제가 끝나는 차례를 저장소 앞에 끼워 만든다.
// 다시 찾기의 null은 삭제가 로그인 수단 연결을 지운 것이다.
import { expect, test } from 'vitest';
import { MemorySessionStore } from '../src/modules/session/adapters/memory-session-store.js';
import type { SessionStore, SessionTx } from '../src/modules/session/domain/ports.js';
import { kit, newKey } from './support.js';

const LOGIN = { provider: 'kakao' as const, providerUserId: 'staff-1', email: 'staff@example.test', emailVerified: true, deviceId: null, accountKind: 'staff' as const };

/** 첫 트랜잭션에서만, 이미 있던 계정을 찾은 뒤 잠글 때 그 계정이 사라진다 */
async function raced(afterLock: { status: 'DELETED' | 'ACTIVE'; linkGone: boolean }) {
  const sessions = new MemorySessionStore();
  const first = await kit(sessions);
  const before = await first.create.run({ ...LOGIN, idempotencyKey: newKey() });
  const fanAccounts: string[] = [];
  let transactions = 0;
  const store = {
    transaction: <T>(fn: (tx: SessionTx) => Promise<T>) =>
      sessions.transaction((tx) => {
        const isFirst = ++transactions === 1;
        let locked = false;
        return fn({
          ...tx,
          createAccount: async (a, now) => {
            fanAccounts.push(a.id);
            return tx.createAccount(a, now);
          },
          lockAccount: async (id) => {
            locked = true;
            return tx.lockAccount(id);
          },
          findStaffAccountByProvider: async (p, sub) => ((isFirst && locked) || !isFirst) && afterLock.linkGone ? null : tx.findStaffAccountByProvider(p, sub),
          accountStatusOf: async (id) => (isFirst && id === before.accountId ? afterLock.status : tx.accountStatusOf(id)),
          linkStaffProvider: async () => {},
        });
      }),
  } as SessionStore;
  const k = await kit(store);
  return { k, before, fanAccounts, transactions: () => transactions };
}

test('잠그는 사이 스태프 계정이 지워졌으면 팬 계정이 아니라 새 스태프 계정으로 로그인한다', async () => {
  const t = await raced({ status: 'DELETED', linkGone: true });
  const after = await t.k.create.run({ ...LOGIN, idempotencyKey: newKey() });
  expect(after.newAccount).toBe(true);
  expect(after.accountId).not.toBe(t.before.accountId);
  expect(t.fanAccounts).toEqual([]);
  expect(t.transactions()).toBe(2);
});

test('상태만 바뀌고 연결이 남아 있으면 처음부터 다시 판단하고 팬 계정을 만들지 않는다', async () => {
  const t = await raced({ status: 'DELETED', linkGone: false });
  const after = await t.k.create.run({ ...LOGIN, idempotencyKey: newKey() });
  expect(after).toMatchObject({ accountId: t.before.accountId, newAccount: false });
  expect(t.fanAccounts).toEqual([]);
});
