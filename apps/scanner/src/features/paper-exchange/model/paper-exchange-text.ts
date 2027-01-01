// 예매 찾기 화면의 글(ADR-0708)
import type { PaperExchangeTicket } from '../../../shared/api/client.ts';
import { supportContactOf } from '../../../shared/lib/support-contact.ts';

interface TicketStateText {
  label: string;
  tone: 'neutral' | 'primary' | 'success' | 'warning';
  /** 바꿀 수 없는 까닭이나 할 일 */
  detail?: string;
}

const STATES: Record<string, TicketStateText> = {
  READY: { label: '휴대폰 표', tone: 'primary' },
  PRINTING: { label: '인쇄 전', tone: 'warning', detail: '종이로 바꿨지만 인쇄를 확인하지 않았습니다. 다시 뽑아 주세요' },
  ON_PAPER: { label: '종이로 드림', tone: 'success', detail: '다시 뽑기는 현장 책임자가 합니다' },
  ENTERED: { label: '입장함', tone: 'neutral', detail: '이미 입장해 바꿀 수 없습니다' },
  TRANSFER_PENDING: { label: '양도 중', tone: 'neutral', detail: '받는 분의 답을 기다리고 있어 바꿀 수 없습니다' },
  TRANSFERRED: { label: '넘긴 표', tone: 'neutral', detail: '다른 분이 받은 표라 바꿀 수 없습니다' },
  ENDED: { label: '취소됨', tone: 'neutral', detail: '취소했거나 환불한 표입니다' },
};

/** 서버가 새로 더한 상태는 바꿀 수 없는 표로 보인다 */
export const ticketStateOf = (t: Pick<PaperExchangeTicket, 'state'>): TicketStateText => STATES[t.state] ?? { label: '바꿀 수 없음', tone: 'neutral' };

/** 온라인에서 산 표라 환불과 연기는 PEAKET 웹에서 한다. 매표소에서 판 표와 안내가 다르다 */
export const exchangedPaperNotices = (sellerName: string | undefined): string[] => [
  '이 종이가 입장권입니다. 휴대폰의 QR은 쓸 수 없습니다. 복사한 표는 먼저 들어간 한 장만 입장합니다.',
  '잃어버리면 신분증을 들고 매표소로 오세요.',
  '취소와 환불은 온라인에서 예매한 표와 같습니다. PEAKET의 예매 내역에서 확인해 주세요.',
  '공연이 미뤄지면 바뀐 날짜에 이 표를 그대로 씁니다.',
  `문의는 ${supportContactOf()}`,
  sellerName === undefined ? '산 값보다 비싸게 되팔 수 없습니다. 영수증이 아닙니다.' : `산 값보다 비싸게 되팔 수 없습니다. 판매자 ${sellerName}. 영수증이 아닙니다.`,
];
