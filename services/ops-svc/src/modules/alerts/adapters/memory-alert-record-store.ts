// 경보 기록의 메모리 저장소(단위 시험·local). DrizzleAlertRecordStore와 같은 규칙을 지킨다.
import type { AlertRecord, AlertRecordHistory, AlertRecordInput, AlertRecordList, AlertRecordStore } from '../domain/alert-record.js';

interface Row extends AlertRecord {
  readonly status: 'FIRING' | 'RESOLVED';
  readonly receivedAtMs: number;
}

export class MemoryAlertRecordStore implements AlertRecordStore, AlertRecordList, AlertRecordHistory {
  readonly rows: Row[] = [];

  async upsertFiring(i: AlertRecordInput & { receivedAtMs: number }): Promise<{ inserted: boolean }> {
    const same = this.rows.find((r) => r.alertId === i.alertId && r.startsAtMs === i.startsAtMs);
    if (same) {
      // 같은 (지문, startsAt)은 한 행이다. 풀렸던 행이 다시 울리면 다시 열되 새로 넣은 것은 아니다
      if (same.status !== 'FIRING') this.reopen(same, i);
      return { inserted: false };
    }
    // 같은 지문의 다른 FIRING 행은 새 startsAt으로 닫는다(지문마다 FIRING 하나)
    for (const r of this.rows) {
      if (r.alertId === i.alertId && r.status === 'FIRING') {
        this.rows[this.rows.indexOf(r)] = { ...r, status: 'RESOLVED', endsAtMs: i.startsAtMs };
      }
    }
    this.rows.push({ ...i, status: 'FIRING' });
    return { inserted: true };
  }

  async resolve(i: { alertId: string; startsAtMs?: number; endsAtMs: number }): Promise<boolean> {
    const hits = this.rows.filter((r) => r.alertId === i.alertId && r.status === 'FIRING' && (i.startsAtMs === undefined || r.startsAtMs === i.startsAtMs));
    for (const r of hits) this.rows[this.rows.indexOf(r)] = { ...r, status: 'RESOLVED', endsAtMs: i.endsAtMs };
    return hits.length > 0;
  }

  async setFold(i: { alertId: string; foldedUnder: string | null }): Promise<boolean> {
    const row = this.rows.find((r) => r.alertId === i.alertId && r.status === 'FIRING');
    if (!row || (row.foldedUnder ?? null) === i.foldedUnder) return false;
    const { foldedUnder: _previous, ...rest } = row;
    this.rows[this.rows.indexOf(row)] = i.foldedUnder === null ? rest : { ...rest, foldedUnder: i.foldedUnder };
    return true;
  }

  async listFiring(): Promise<readonly { alertId: string; foldedUnder?: string }[]> {
    return this.rows
      .filter((r) => r.status === 'FIRING')
      .map((r) => ({ alertId: r.alertId, ...(r.foldedUnder !== undefined ? { foldedUnder: r.foldedUnder } : {}) }));
  }

  async list(q: { eventKey?: string; resolvedSinceMs: number; limit: number }): Promise<readonly AlertRecord[]> {
    const firingFirst = (r: Row) => (r.status === 'FIRING' ? 0 : 1);
    return this.rows
      .filter((r) => (q.eventKey === undefined || r.eventId === q.eventKey) && (r.endsAtMs === undefined || r.endsAtMs >= q.resolvedSinceMs))
      .sort((a, b) => firingFirst(a) - firingFirst(b) || (b.endsAtMs ?? b.startsAtMs) - (a.endsAtMs ?? a.startsAtMs))
      .slice(0, Math.max(0, q.limit))
      .map(({ status: _status, receivedAtMs: _receivedAtMs, ...r }) => r);
  }

  async overlapping(q: Parameters<AlertRecordHistory['overlapping']>[0]): Promise<readonly AlertRecord[]> {
    return this.rows
      .filter((r) => (q.eventKey === undefined || r.eventId === undefined || r.eventId === q.eventKey) && r.startsAtMs < q.toMs && (r.endsAtMs === undefined || r.endsAtMs > q.fromMs))
      .sort((a, b) => a.startsAtMs - b.startsAtMs || (a.alertId < b.alertId ? -1 : 1))
      .slice(0, q.limit)
      .map(({ status: _status, receivedAtMs: _receivedAtMs, ...r }) => r);
  }

  private reopen(row: Row, i: AlertRecordInput & { receivedAtMs: number }): void {
    const { endsAtMs: _ends, ...rest } = row;
    this.rows[this.rows.indexOf(row)] = { ...rest, ...i, status: 'FIRING', receivedAtMs: i.receivedAtMs };
  }
}
