// 서비스 연결의 n번째 쓰기 문장을 실패시킨다(계획 FEAT-partner-merch-money-2026-12-23 RV-02·RV-03). 함께 남아야 하는 쓰기를 따로 커밋하는 구현을 드러낸다.
// 표와 칸의 이름은 보지 않는다. 실패한 문장은 DB에 보내지 않고, 나머지 문장은 진짜로 간다.
import type { Database } from '@peaket/platform';

/** 줄을 바꾸는 문장. `select … for update`는 아니고, with로 시작하는 문장은 든다 */
const WRITE = /\b(insert\s+into|delete\s+from|merge\s+into)\b|\bupdate\s+\S+\s+(as\s+\S+\s+)?set\b/i;

export interface FailingWrites {
  /** work를 하는 동안 n번째(1부터) 쓰기를 실패시킨다. 그 문장까지 가지 않았으면 hit가 undefined다. work가 던진 것은 error에 담는다 */
  during<T>(n: number, work: () => Promise<T>): Promise<{ hit: string | undefined; value?: T; error?: unknown }>;
}

/** 첫 연결을 열기 전에 부른다 */
export function failingWrites(database: Database): FailingWrites {
  let armed: { left: number; hit: string | undefined } | undefined;
  database.pool.on('connect', (client) => {
    const send = client.query.bind(client) as (...a: unknown[]) => unknown;
    // type-escape: pg의 query는 겹쳐 적은 꼴이 많아 감싼 함수의 타입을 맞출 수 없다(진짜 query를 그대로 부른다) FEAT-partner-merch-money-2026-12-23
    (client as unknown as { query: unknown }).query = (...a: unknown[]) => {
      const first = a[0] as string | { text?: string };
      const text = typeof first === 'string' ? first : (first.text ?? '');
      if (armed === undefined || armed.hit !== undefined || !WRITE.test(text)) return send(...a);
      armed.left -= 1;
      if (armed.left > 0) return send(...a);
      armed.hit = text.replace(/\s+/g, ' ').slice(0, 80);
      const failure = new Error('쓰기 실패(시험 주입)');
      const callback = a.at(-1);
      if (typeof callback !== 'function') return Promise.reject(failure);
      queueMicrotask(() => (callback as (e: Error) => void)(failure));
      return undefined;
    };
  });
  return {
    async during(n, work) {
      const mine: { left: number; hit: string | undefined } = { left: n, hit: undefined };
      armed = mine;
      try {
        const value = await work();
        return { hit: mine.hit, value };
      } catch (error) {
        return { hit: mine.hit, error };
      } finally {
        armed = undefined;
      }
    },
  };
}
