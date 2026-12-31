// ops DB의 기록 고정 판 가운데 줄이는 데 드는 칸만 읽고 쓴다(docs/data.md fraud_snapshot, ops 0146).
// 역할 ops_purge_writer에는 이 표의 읽기와, 줄인 해시·검증 결과 칸의 고치기만 있다. 이 표에 개인정보는 없다.
import type { Database } from '@peaket/platform';
import { asPurgeWriter } from './purge-writer.js';
import type { FrozenVersion, ReducedVersion, SnapshotLedger } from './reduce.js';

interface SnapshotRow {
  version: number;
  frozen_ms: string;
  range_from_ms: string | null;
  prev_hash: string | null;
  late: boolean;
  inv_hash: string;
  reduced: boolean;
}

export class PgSnapshotLedger implements SnapshotLedger {
  constructor(private readonly database: Pick<Database, 'pool'>) {}

  async versionsOf(eventId: string): Promise<readonly FrozenVersion[]> {
    const { rows } = await asPurgeWriter(this.database, (client) =>
      client.query<SnapshotRow>(
        `select version, round(extract(epoch from frozen_at) * 1000)::bigint::text as frozen_ms, round(extract(epoch from range_from) * 1000)::bigint::text as range_from_ms,
                encode(prev_hash, 'hex') as prev_hash, late, encode(inv_hash, 'hex') as inv_hash, reduced_at is not null as reduced
           from fraud_snapshot where event_id = $1::uuid order by version`,
        [eventId],
      ),
    );
    return rows.map((r) => ({
      version: r.version,
      frozenAtMs: Number(r.frozen_ms),
      rangeFromMs: r.range_from_ms === null ? null : Number(r.range_from_ms),
      prevHash: r.prev_hash,
      late: r.late,
      invHash: r.inv_hash,
      reduced: r.reduced,
    }));
  }

  async markReduced(eventId: string, versions: readonly ReducedVersion[], atMs: number): Promise<void> {
    if (versions.length === 0) return;
    await asPurgeWriter(this.database, async (client) => {
      for (const v of versions) {
        await client.query(
          `update fraud_snapshot
              set reduced_at = $3::timestamptz, reduced_hash = decode($4, 'hex'), reduced_table_hashes = $5::jsonb, reduced_row_counts = $6::jsonb
            where event_id = $1::uuid and version = $2`,
          [eventId, v.version, new Date(atMs).toISOString(), v.reducedHash, JSON.stringify(v.tableHashes), JSON.stringify(v.rowCounts)],
        );
      }
    });
  }

  async markMismatch(eventId: string, version: number, atMs: number): Promise<void> {
    await asPurgeWriter(this.database, (client) =>
      client.query(`update fraud_snapshot set verify_status = 'MISMATCH', verified_at = $3::timestamptz where event_id = $1::uuid and version = $2`, [eventId, version, new Date(atMs).toISOString()]),
    );
  }
}
