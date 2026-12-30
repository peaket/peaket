// 배상 송금 포트(BAT-425 GAT-130 잔여, FR-056, POL-014·019, ADR-0046 결정 5, ADR-0317).
// 실제 지급대행·은행 계정이 없으면 UNAVAILABLE로 답하고 받는 쪽이 503으로 드러낸다.
export type CompensationTransferStatus = 'REQUESTED' | 'PAID' | 'FAILED' | 'UNAVAILABLE';

export interface CompensationTransferRequest {
  readonly compensationId: string;
  readonly orderId: string;
  /** 결제자 계정. 매표소 표의 배상에는 없다(ADR-0691) */
  readonly accountId?: string;
  readonly amount: number;
  readonly bankCode: string;
  readonly accountNumber: string;
  readonly holderName: string;
  /** 요청한 관리 계정(감사 기록용) */
  readonly requestedBy: string;
  /**
   * 배상금을 상계할 파트너(주최 측). PAID일 때 COMPENSATION_ADVANCE 미수금의 promoter_id가 된다(ADR-0317).
   * proto 칸은 필수 글자지만, 옛 단위 시험 대역(송금 상태만 보는 호출)을 위해 타입에서는 선택으로 둔다. PAID인데 없으면 UNAVAILABLE이다
   */
  readonly promoterId?: string;
  /** 원래 회차. 상품 배상은 비운다 */
  readonly eventId?: string;
}

export interface CompensationTransferRecord {
  readonly transferId: string;
  readonly compensationId: string;
  readonly orderId: string;
  readonly accountId?: string;
  readonly amount: number;
  readonly status: CompensationTransferStatus;
  readonly failureReason?: string;
  /** 계좌번호 끝 4자리. 계좌 원문은 저장하지 않는다 */
  readonly accountLast4?: string;
  /** PAID일 때 만든 partner_receivable(COMPENSATION_ADVANCE)의 ID */
  readonly receivableId?: string;
}

/**
 * 지급대행에 보내지 못한 것이 확실한 기록인가(ADR-0652). 이 기록만 다시 선점해 새로 보낸다.
 * 송금 ID가 있으면 지급대행에 닿았을 수 있어 해당하지 않는다.
 */
export const isUnsentTransfer = (r: Pick<CompensationTransferRecord, 'status' | 'transferId'>): boolean => r.status === 'UNAVAILABLE' && r.transferId === '';

/**
 * 배상 송금 기록의 저장소(payment DB compensation_transfer, ADR-0317).
 * compensation_id가 유일하고, 같은 compensation_id의 다시 부름은 저장한 상태·transfer_id를 그대로 준다.
 * 보내지 못한 것이 확실한 기록(isUnsentTransfer)만 다시 선점할 수 있다(ADR-0652).
 */
export interface CompensationTransferStore {
  /** compensation_id로 한 행. 없으면 undefined */
  findByCompensationId(compensationId: string): Promise<CompensationTransferRecord | undefined>;
  /** 지급대행 송금 ID로 한 행. 없으면 undefined */
  findByTransferId(transferId: string): Promise<CompensationTransferRecord | undefined>;
  /**
   * 송금 전에 compensation_id 행을 선점한다(BAT-425 RV-23). 유일 인덱스로 한 쪽만 claimed=true를 받으므로
   * 같은 저장소를 보는 두 파드가 겹쳐도 결제사 포트를 부르는 쪽은 하나다.
   * 보내지 못한 것이 확실한 행(isUnsentTransfer)은 한 쪽만 다시 선점한다(ADR-0652).
   * 그 밖에 이미 행이 있으면 그 행을, 선점했으면 아직 답이 없는 REQUESTED 행(transfer_id가 `claim:`로 시작)을 돌려준다.
   * accountLast4는 필수이고 계좌 원문은 받지 않는다.
   */
  claim(record: {
    readonly compensationId: string;
    readonly orderId: string;
    readonly accountId?: string;
    readonly amount: number;
    readonly accountLast4: string;
    readonly promoterId: string;
    readonly eventId?: string;
  }): Promise<{ readonly record: CompensationTransferRecord; readonly claimed: boolean }>;
  /**
   * 자기가 선점한 행(claimTransferId = claim이 준 transferId)에만 포트 답을 쓴다. 다른 파드가 넘겨받았거나 먼저 썼으면
   * 덮지 않고 지금 행을 그대로 돌려준다. 늦게 온 옛 답이 새로 보낸 송금의 기록을 지우지 않게 한다(ADR-0652).
   */
  settle(claimTransferId: string, record: CompensationTransferRecord & { readonly accountLast4: string; readonly promoterId: string; readonly eventId?: string }): Promise<CompensationTransferRecord>;
  /** PAID 뒤 미수금 ID를 한 번만 적는다(이미 있으면 그대로). 바뀐 행을 돌려준다 */
  attachReceivable(compensationId: string, receivableId: string): Promise<CompensationTransferRecord>;
  // ---- F-07-8 송금 결과 확정(transfer-refund §6 '송금 결과 확정', R-T47 ③) ----
  /** 지급대행이 접수한(선점 행이 아닌) REQUESTED 송금. 오래된 차례. 상계할 파트너·회차를 함께 준다 */
  listRequested(limit: number): Promise<RequestedCompensationTransfer[]>;
  /** REQUESTED일 때만 결과(PAID는 미수금 ID와 함께)를 쓴다. 0행(이미 확정됨)이면 false */
  settleRequested(compensationId: string, input: { status: 'PAID' | 'FAILED'; failureReason?: string; receivableId?: string }): Promise<boolean>;
}

/** 결과 확정을 기다리는 송금 한 건 */
export type RequestedCompensationTransfer = CompensationTransferRecord & { readonly promoterId: string; readonly eventId?: string };

/** 배상 미수금 만들기(정산 모듈의 recordReceivable을 좁혀 잇는다). PAID일 때만 부른다 */
export interface CompensationReceivables {
  /** cause = COMPENSATION_ADVANCE, pg = NULL, source_ref = compensation:{id}. 같은 compensation_id면 한 행이다 */
  recordCompensationAdvance(input: {
    readonly compensationId: string;
    readonly promoterId: string;
    readonly eventId?: string;
    readonly amount: number;
  }): Promise<{ readonly receivableId: string }>;
}

export interface CompensationTransferPort {
  /**
   * 송금을 요청한다. compensationId로 멱등해야 한다(선점을 넘겨받은 파드가 같은 건을 다시 부를 수 있다).
   * UNAVAILABLE과 빈 송금 ID는 '보내지 않은 것이 확실하다'는 뜻이라 뒤에 새로 보낸다(ADR-0652).
   * 시간 초과처럼 보냈는지 모르면 UNAVAILABLE로 답하지 않고 던진다.
   */
  request(input: CompensationTransferRequest): Promise<CompensationTransferRecord>;
  get(transferId: string): Promise<CompensationTransferRecord | undefined>;
}
