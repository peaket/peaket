// 재승인 뒤 판매 중지 표시 풀기(F-07-4, ADR-0123 결정 5·ADR-0401 결정 2·ADR-0412).
// core-svc가 재개 때 다시 열지 않은 회차 가운데 오픈 시각이 미래로 바뀐 회차를 보내면 purchase → queue 내부 RESUME을 부른다.
// 보낸 회차에 판매 중지(SALE_STOP)가 승인 대기·실행 중이면 그 새 표시를 풀지 않도록 아무것도 부르지 않고 409로 거절한다.
// core는 거절을 실패로 보고 남은 목록에 남겨 정비 일이 다시 보낸다(판매 중지가 성공하면 core가 목록을 비운다).
import { ProblemError } from '@peaket/platform';
import type { CommandStore, SaleReopenPort } from '../domain/ports.js';

/** 판매 승인 상태(새 판매 중지가 진행 중)와 맞지 않는 풀기. 오류 이름은 목록에 있는 것을 다시 쓴다(ADR-0412 결정 2) */
const saleStopInFlight = (): ProblemError =>
  new ProblemError({ type: 'sale-suspension-conflict', status: 409, title: '판매 승인 상태와 맞지 않습니다', detail: '판매 중지가 승인 대기 중이거나 실행 중인 회차가 있어 다시 열지 않았습니다' });

const portMissing = (): ProblemError => new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', retryAfterSeconds: 5 });

export class ReopenSuspendedSales {
  constructor(
    private readonly store: Pick<CommandStore, 'saleStopsInFlight'>,
    private readonly port?: SaleReopenPort,
  ) {}

  /**
   * @param q.eventIds 중복을 접고 소문자로 맞춘 회차 ID(1개 이상)
   * @returns 푼 회차 수
   * @throws ProblemError 503 dependency-unavailable(포트를 잇지 않은 조립), 409 sale-suspension-conflict(판매 중지 승인 대기·실행 중)
   */
  async execute(q: { readonly productionId: string; readonly eventIds: readonly string[] }): Promise<number> {
    if (!this.port) throw portMissing();
    if ((await this.store.saleStopsInFlight(q.eventIds)).length > 0) throw saleStopInFlight();
    await this.port.reopen({ productionId: q.productionId, eventIds: q.eventIds });
    return q.eventIds.length;
  }
}
