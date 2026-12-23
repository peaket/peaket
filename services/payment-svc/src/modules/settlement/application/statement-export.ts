// 유스케이스: 파트너가 정산서를 파일로 내려받는다(openapi createPartnerEventSettlementExport·createPartnerSettlementExport, FR-027·062, ADR-0537).
// 없는 회차·정산서와 남의 것은 같은 404이고, 남의 것이면 인가 실패 보안 로그를 남긴다(J-T10). 내보낸 기록은 로그 사건 settlement_exported다.
import { ProblemError, type Clock } from '@peaket/platform';
import type { EventLabelSource, SettlementApprovalLog, SettlementStore } from '../domain/ports.js';
import type { StatementRecord } from '../domain/settlement.js';
import { type EventLabel, type StatementFileFormat, statementSheets } from '../domain/statement-file.js';
import { tabularFile } from '../domain/tabular-file.js';
import { kstDateOf } from './portone-payouts.js';

export interface StatementExportDeps {
  readonly store: Pick<SettlementStore, 'listEvent' | 'hasEventStatementOfOther' | 'findStatement' | 'findStatementById' | 'summarizeReceivables'>;
  readonly clock: Clock;
  /** 회차의 공연 이름과 시작 시각. 없거나 답하지 못하면 파일에 '확인하지 못함'으로 적는다 */
  readonly eventLabels?: EventLabelSource | undefined;
  readonly log?: SettlementApprovalLog | undefined;
}

export interface StatementFile {
  body: Buffer;
  contentType: string;
  /** 서버가 만든 종류와 날짜뿐이다(ASVS v5.0.0-1.2.1) */
  filename: string;
}

interface Partner {
  promoterId: string;
  accountId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });

export class StatementExports {
  constructor(private readonly d: StatementExportDeps) {}

  /** 회차의 결제사별 정산서. 새 판으로 바뀐 옛 판은 뺀다(더하면 두 번 세게 된다) */
  async ofEvent(who: Partner, eventId: string, format: StatementFileFormat): Promise<StatementFile> {
    if (!UUID.test(eventId)) throw notFound();
    const statements = (await this.d.store.listEvent(who.promoterId, eventId)).filter((s) => s.status !== 'SUPERSEDED');
    if (statements.length === 0) {
      if (await this.d.store.hasEventStatementOfOther(who.promoterId, eventId)) this.#denied(who, null, eventId);
      throw notFound();
    }
    return this.#file(who, statements, eventId, format);
  }

  /** 정산서 하나 */
  async ofStatement(who: Partner, statementId: string, format: StatementFileFormat): Promise<StatementFile> {
    if (!UUID.test(statementId)) throw notFound();
    const statement = await this.d.store.findStatement(who.promoterId, statementId);
    if (!statement) {
      if (await this.d.store.findStatementById(statementId)) this.#denied(who, statementId);
      throw notFound();
    }
    return this.#file(who, [statement], statement.eventId, format);
  }

  async #file(who: Partner, statements: readonly StatementRecord[], eventId: string | null, format: StatementFileFormat): Promise<StatementFile> {
    const statementIds = statements.map((s) => s.statementId);
    const [receivables, label] = await Promise.all([this.d.store.summarizeReceivables({ promoterId: who.promoterId, statementIds, eventId }), eventId === null ? undefined : this.#labelOf(eventId)]);
    const now = new Date(this.d.clock.now());
    const title = `${eventId === null ? '상품' : '회차'} 정산서`;
    const file = tabularFile(format, title, statementSheets(statements, receivables, label));
    this.d.log?.statementExported?.({ partnerId: who.promoterId, accountId: who.accountId, statementIds, format, at: now });
    return { ...file, filename: `${title.replace(' ', '')}_${kstDateOf(now)}.${format.toLowerCase()}` };
  }

  /** 이름을 읽지 못해도 금액은 줄 수 있으므로 내려받기를 막지 않는다 */
  async #labelOf(eventId: string): Promise<EventLabel | undefined> {
    try {
      return await this.d.eventLabels?.labelOf(eventId);
    } catch {
      return undefined;
    }
  }

  #denied(who: Partner, statementId: string | null, eventId?: string): void {
    this.d.log?.authzDenied?.({ partnerId: who.promoterId, accountId: who.accountId, statementId, ...(eventId ? { eventId } : {}), action: 'export', at: new Date(this.d.clock.now()) });
  }
}
