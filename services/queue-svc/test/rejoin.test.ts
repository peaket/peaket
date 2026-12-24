// 다시 줄 서기 사례를 메모리 저장소로 돈다. 메모리 저장소는 진입과 입장 확정이 사람 키를 따로 들고 있어, 실제 Redis의 q:dup 하나처럼 부를 때마다 서로 맞춘다.
import { fakeClock } from '@peaket/platform';
import { MemoryAdmissionStore } from '../src/modules/admission/adapters/memory-admission-store.js';
import type { AdmissionStore } from '../src/modules/admission/domain/ports.js';
import { MemoryEntryStore, MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import type { EntryStore } from '../src/modules/entry/domain/ports.js';
import { rejoinCases } from './rejoin-cases.js';

/** 부르기 전에 저쪽 값을 가져오고 부른 뒤에 이쪽 값을 넘기는 겉옷 */
function shared<T extends object>(store: T, before: (pid: string, eventId: string) => void, after: (pid: string, eventId: string) => void): T {
  return new Proxy(store, {
    get(target, k) {
      const f = Reflect.get(target, k) as unknown;
      if (typeof f !== 'function') return f;
      return async (...args: unknown[]) => {
        const i = args[0] as { pid?: string; eventId?: string } | undefined;
        const key = i && typeof i.pid === 'string' && typeof i.eventId === 'string' ? ([i.pid, i.eventId] as const) : undefined;
        if (key) before(...key);
        const r = await (f as (...x: unknown[]) => unknown).apply(target, args);
        if (key) after(...key);
        return r;
      };
    },
  });
}

rejoinCases('메모리', async () => {
  const clock = fakeClock({ now: Date.UTC(2026, 10, 9, 5, 0, 0) });
  const entry = new MemoryEntryStore(clock);
  const admission = new MemoryAdmissionStore(clock);
  const db = admission.db;
  const toEntry = (p: string, e: string) => entry.setDupForTest(p, e, db.dup.get(`${p}|${e}`) ?? null);
  const toAdmission = (p: string, e: string) => {
    const v = entry.dupForTest(p, e).value;
    if (v === null) db.dup.delete(`${p}|${e}`);
    else db.dup.set(`${p}|${e}`, v);
  };
  return {
    // 진입 저장소의 값이 원본이다: 입장 확정은 부르기 전에 가져오고 지운 것을 돌려준다
    entry: entry as EntryStore,
    admission: shared<AdmissionStore>(admission, toAdmission, toEntry),
    schedules: new MemoryEventSchedules(),
    clock,
    setServing: async (e, serving, at) => {
      db.ev(e).set('serving', serving);
      db.servingLog(e).set(String(Math.floor(at / 1000)), serving);
    },
    dup: async (p, e) => entry.dupForTest(p, e).value,
    setDup: async (p, e, v) => entry.setDupForTest(p, e, v),
    counter: async (e) => entry.counterOf(e),
    publishLobby: async (e, size, hash, seq) => {
      entry.addLobbyForTest(e, size);
      db.batchDone(e).set('pub:lobby', String(clock.now()));
      db.lobbyMembers(e).add(hash);
      db.lobbyResults.set(hash, `${seq}:1`);
    },
  };
});
