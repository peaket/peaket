// 증거 묶음의 조사 기록 원천: ClickHouse `inv` 표 넷(forensic-replay §6.7.6, docs/data.md '부정 예매 사후 조사의 표', ADR-0619).
// - 읽기 사용자 inv_reader로 고정 문장만 보내고 값은 param_*로만 넘긴다(ASVS v5.0.0-1.2.4).
// - 사건 계정의 행과, 로그인 전이라 계정이 비었지만 그 계정들만 지난 여정의 행을 담는다. 다른 계정도 지난 여정의 빈 행은 담지 않는다.
//   계정 칸은 원문 그대로 두고, 여정으로 짐작한 계정은 journey_account_id에 따로 적는다. 여정의 계정이 여럿이면 비운다.
// - 파일은 ClickHouse가 만든 Arrow 스트림 바이트 그대로다. 문장은 queries.json에 남는다.
import type { EvidenceRow } from '../domain/fraud-evidence.js';
import { problem, type FraudSnapshotRecord } from '../domain/investigation.js';
import type { EvidenceInventory, InvestigationStore } from '../domain/ports.js';

/** 기관 제출로 한 표에서 읽는 행 상한 [가정]. 법정 자료 추출의 한 항목 상한과 같다 */
export const EVIDENCE_ROW_LIMIT = 100_000;

export interface EvidenceReader {
  rows<T = Record<string, unknown>>(sql: string, params?: Readonly<Record<string, string>>): Promise<T[]>;
  bytes(sql: string, params: Readonly<Record<string, string>>, format: 'ArrowStream'): Promise<Uint8Array>;
}

interface TableSpec {
  readonly table: string;
  /** 시각 칸과 차례를 정하는 열쇠 칸 */
  readonly at: string;
  readonly order: string;
  /** 계정 칸이 있는가(행동 요약에는 없어 여정으로만 잇는다) */
  readonly hasAccount: boolean;
  readonly columns: readonly string[];
}

const TABLES: readonly TableSpec[] = [
  { table: 'inv_request', at: 'ts', order: 'request_id', hasAccount: true, columns: ['event_id', 'request_id', 'ts', 'ingested_at', 'journey_id', 'gateway', 'route_kind', 'status', 'account_id', 'pid', 'ip', 'asn', 'net_class', 'ja4', 'edge_bot_labels', 'device_ref'] },
  { table: 'inv_step', at: 'ts', order: 'source_key', hasAccount: true, columns: ['event_id', 'source_key', 'ts', 'ingested_at', 'journey_id', 'step', 'pid', 'account_id', 'queue_entry_id', 'purchase_session_id', 'order_id', 'ticket_id', 'seat_ids', 'held_at', 'result', 'verify_route', 'payment_method_ref', 'card_bin', 'ref_missing'] },
  { table: 'inv_behavior', at: 'ts', order: 'event_key', hasAccount: false, columns: ['event_id', 'event_key', 'ts', 'ingested_at', 'journey_id', 'pid', 'screen', 'device_ref', 'ref_missing', 'net_class', 'asn', 'v', 'window_ms', 'pointer_moves', 'pointer_entropy', 'input_interval_mean_ms', 'input_interval_std_ms', 'scroll_events', 'scroll_distance_px'] },
  { table: 'inv_link', at: 'last_seen_at', order: 'kind, value, account_id, pid, journey_id', hasAccount: true, columns: ['event_id', 'kind', 'value', 'account_id', 'pid', 'journey_id', 'source', 'first_seen_at', 'last_seen_at', 'ingested_at'] },
];

/** 원래 IP와 행동 요약을 없앤 회차에 남은 표(ADR-0668) */
const REDUCED_TABLES: readonly TableSpec[] = [
  { table: 'inv_request_reduced', at: 'ts', order: 'request_id', hasAccount: true, columns: ['event_id', 'request_id', 'ts', 'ingested_at', 'journey_id', 'gateway', 'route_kind', 'status', 'account_id', 'pid', 'ip_ref', 'asn', 'net_class', 'device_ref'] },
  ...TABLES.filter((t) => t.table === 'inv_step' || t.table === 'inv_link'),
];

/** IPv4는 IPv6 꼴(::ffff:a.b.c.d)로 들어 있어 풀어 적는다 */
const columnSql = (c: string): string => (c === 'ip' ? `replaceRegexpOne(IPv6NumToString(t.ip), '^::ffff:', '') AS ip` : `t.${c} AS ${c}`);

const tableSql = (s: TableSpec, accounts: string, requestTable: string): string =>
  `SELECT ${s.columns.map(columnSql).join(', ')}, j.journey_account_id AS journey_account_id
     FROM inv.${s.table} AS t FINAL
     LEFT JOIN (
       SELECT journey_id, if(uniqExact(account_id) = 1, any(account_id), '') AS journey_account_id
         FROM (
           SELECT journey_id, account_id FROM inv.inv_step FINAL WHERE event_id = {eventId:String} AND journey_id <> '' AND account_id <> ''
           UNION ALL
           SELECT journey_id, account_id FROM inv.${requestTable} FINAL WHERE event_id = {eventId:String} AND journey_id <> '' AND account_id <> ''
         )
        GROUP BY journey_id
       HAVING countIf(account_id NOT IN (${accounts})) = 0
     ) AS j ON t.journey_id = j.journey_id
    WHERE t.event_id = {eventId:String}
      AND t.${s.at} >= fromUnixTimestamp64Milli({fromMs:Int64})
      AND t.${s.at} <= fromUnixTimestamp64Milli({toMs:Int64})
      AND (${s.hasAccount ? `t.account_id IN (${accounts}) OR (t.account_id = '' AND j.journey_id <> '')` : `j.journey_id <> ''`})
    ORDER BY ${[s.at, ...s.order.split(', ')].map((c) => `t.${c}`).join(', ')}`;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export class ClickHouseEvidenceInventory implements EvidenceInventory {
  readonly #limit: number;

  constructor(private readonly d: { readonly reader: EvidenceReader; readonly snapshots: Pick<InvestigationStore, 'latestSnapshot'>; readonly rowLimit?: number }) {
    this.#limit = d.rowLimit ?? EVIDENCE_ROW_LIMIT;
  }

  async read(i: Parameters<EvidenceInventory['read']>[0]): ReturnType<EvidenceInventory['read']> {
    const latest = await this.d.snapshots.latestSnapshot(i.eventId);
    const snapshots = this.#snapshots(latest, i.snapshotVersions);
    const tables = latest?.reduced ? REDUCED_TABLES : TABLES;
    const accountIds = [...new Set(i.accountIds.filter((a) => a !== ''))];
    // 계정을 모두 뺀 사건은 기록 파일이 없다
    if (accountIds.length === 0) return { files: [], snapshots };
    const accounts = accountIds.map((_, n) => `{a${n}:String}`).join(', ');
    const params: Record<string, string> = { eventId: i.eventId, fromMs: String(i.fromMs), toMs: String(i.toMs) };
    accountIds.forEach((a, n) => (params[`a${n}`] = a));

    const files: { name: string; table: string; sql: string; arrow: Uint8Array; rows: EvidenceRow[] }[] = [];
    // 표 하나가 메모리 상한에 가까울 수 있어 하나씩 읽는다
    for (const spec of tables) {
      const sql = tableSql(spec, accounts, tables[0]!.table);
      try {
        const rows = i.need === 'ARROW' ? [] : await this.#rows(spec, sql, params);
        const arrow = i.need === 'ROWS' ? new Uint8Array() : await this.d.reader.bytes(sql, params, 'ArrowStream');
        files.push({ name: `records/${spec.table}.arrow`, table: spec.table, sql, arrow, rows });
      } catch (e) {
        if ((e as { status?: unknown }).status === 422) throw e;
        throw problem('dependency-unavailable', 503, '조사 기록을 읽지 못했습니다');
      }
    }
    return { files, snapshots };
  }

  async #rows(spec: TableSpec, sql: string, params: Readonly<Record<string, string>>): Promise<EvidenceRow[]> {
    const raw = await this.d.reader.rows(`SELECT *, toUnixTimestamp64Milli(${spec.at}) AS row_at_ms FROM (${sql}) LIMIT ${this.#limit + 1}`, params);
    // 잘린 자료를 내지 않는다
    if (raw.length > this.#limit) throw problem('data-request-scope-invalid', 422, `기록이 ${this.#limit}행을 넘습니다. 요청 기간을 나눠 주세요`);
    return raw.map((r) => {
      const { row_at_ms: at, journey_account_id: byJourney, ...values } = r;
      return { table: spec.table, accountId: str(values.account_id) || str(byJourney), tsMs: Number(at), values };
    });
  }

  #snapshots(latest: FraudSnapshotRecord | null, versions: readonly number[]): { version: number; invHash: string; tableRowCounts: Record<string, number> }[] {
    if (versions.length === 0) return [];
    // 부르는 쪽은 마지막 판만 묻는다. 그사이 새 판이 생겼으면 다음에 다시 읽는다
    if (!latest || versions.some((v) => v !== latest.version)) throw problem('dependency-unavailable', 503, '기록 고정 판이 바뀌었습니다');
    return [{ version: latest.version, invHash: latest.invHash, tableRowCounts: latest.reduced?.rowCounts ?? latest.rowCounts }];
  }
}
