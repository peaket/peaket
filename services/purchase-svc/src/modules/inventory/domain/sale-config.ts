// core-svc의 회차 판매 설정 사본(event_sale_config)을 purchase-svc가 읽는 값(BAT-051, HOT-252).
// core DB에 직접 접속하지 않고 core-svc의 내부 HTTP 경로가 답한 payload를 좌석맵 판 설정 위에 덮는다.
import type { SalePolicyRule } from '@peaket/validation/sale-policy';

/** 추가 오픈과 그 앞에 새 입장을 멈추는 구간 [holdFromMs, opensAtMs)(core가 정한다, ADR-0707) */
export interface ExtraOpenHold {
  holdFromMs: number;
  opensAtMs: number;
}

/** 회차 판매 설정 사본 가운데 purchase-svc가 쓰는 칸. core-svc EventSaleConfig와 같은 모양이다 */
export interface EventSaleConfigOverlay {
  /** 판매 승인·설정 고치기의 판. queue-svc처럼 purchase-svc도 판이 클 때만 바꾼다 */
  rev: number;
  /** 공연 제목(core event_sale_config의 title, 선택). 주문 내역 표시에만 쓴다(F-07-2) */
  title?: string;
  /** 회차 시작 시각(epoch ms, core event_sale_config의 startsAtMs, 선택). 주문 내역 표시에만 쓴다 */
  startsAtMs?: number;
  /** 회차 1인 한도(규칙이 낮추기 전 값) */
  perPersonLimit: number;
  /** 판매 종료 시각(epoch ms) */
  saleEndsAtMs: number;
  /** 공연 시작 시각(epoch ms, core 일정 사본 startsAtMs). 없으면 undefined */
  eventStartsAtMs?: number;
  /** 승인한 판매 정책 규칙(공개본) */
  salePolicy: readonly SalePolicyRule[];
  /** 그 회차에 걸리는 규칙이 쓰는 명단 키 모두(입장 토큰 lst의 후보) */
  eligLists: readonly string[];
  /** 좌석 배정 방식(POL-035). 옛 사본에는 없다 */
  seatAssignment?: 'PICK' | 'AUTO';
  /** 게시한 좌석맵 판(선택). 지금 파일 판과 다르면 로그만 남기고 파일 판을 쓴다 */
  layoutVersion?: number;
  /** 입장 시작 시각(epoch ms, core 일정 사본). 없으면 undefined(48시간만 쓴다) */
  entryOpensAtMs?: number;
  /** 예정된 추가 오픈(ADR-0707). 지난 것일 수 있다 */
  extraOpen?: ExtraOpenHold;
}

/** core-svc의 판매 설정 사본을 읽지 못했다(네트워크·5xx·모양 오류). 닫힌 쪽으로 홀드를 503으로 답한다 */
export class SaleConfigUnavailable extends Error {
  constructor(readonly reason: string, options?: { cause?: unknown }) {
    super(`회차 판매 설정을 읽지 못했다: ${reason}`, options);
    this.name = 'SaleConfigUnavailable';
  }
}
