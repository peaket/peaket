// 파기 작업이 ops DB에 쓰는 한 트랜잭션. 로그인 역할에는 권한이 없고, 역할 ops_purge_writer로 바꾼 동안에만 쓴다(ops 0091·0146).
import type { Database } from '@peaket/platform';

export interface PurgeClient {
  query<R>(text: string, values?: readonly unknown[]): Promise<{ rows: R[] }>;
}

export async function asPurgeWriter<T>(database: Pick<Database, 'pool'>, run: (client: PurgeClient) => Promise<T>): Promise<T> {
  const client = await database.pool.connect();
  try {
    await client.query('begin');
    await client.query('set local role ops_purge_writer');
    const result = await run({ query: async <R>(text: string, values: readonly unknown[] = []) => ({ rows: (await client.query(text, [...values])).rows as R[] }) });
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
