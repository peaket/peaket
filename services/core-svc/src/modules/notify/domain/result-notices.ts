// 사람이 맡긴 일의 결과를 알리는 문안: 추가 확인 이의, 게시물 신고·권리 침해 삭제 요청, 굿즈 주문, 보안 로그아웃, 탈퇴(ADR-0681, notify §4.21).
// 담당자가 적은 사유, 신고한 글의 본문, 글쓴이, 상품 이름은 싣지 않는다.
import { kstMinuteText, kstText, type NoticeMessage, type TextVar, type Vars, withLink, wonText } from './notice-text.js';

export const RESULT_NOTICE_KINDS = ['VERIFICATION_APPEAL_DECIDED', 'REVIEW_REPORT_DECIDED', 'MERCH_ORDER_UPDATED', 'SECURITY_SIGNED_OUT', 'ACCOUNT_WITHDRAWN'] as const;
export type ResultNoticeKind = (typeof RESULT_NOTICE_KINDS)[number];

export const RESULT_NOTICE_VARS: Record<ResultNoticeKind, readonly string[]> = {
  VERIFICATION_APPEAL_DECIDED: ['result', 'url'],
  REVIEW_REPORT_DECIDED: ['outcome', 'rightsHolder', 'url'],
  MERCH_ORDER_UPDATED: ['result', 'url', 'amount', 'dueAt', 'trackingNo', 'sellerName', 'reason'],
  SECURITY_SIGNED_OUT: ['occurredAt'],
  ACCOUNT_WITHDRAWN: [],
};

/** PASSED: 대기를 이어 감, PASSED_LATE: 사람으로 확인했지만 그 대기는 이미 끝남, BLOCKED: 처음 판단을 유지 */
export type VerificationAppealResult = 'PASSED' | 'PASSED_LATE' | 'BLOCKED';
export type MerchOrderNews = 'DEPOSIT_REQUESTED' | 'PAID' | 'SHIPPED' | 'CANCELLED' | 'REFUND_ACCOUNT_REQUIRED';
export type ReportDecision = 'NO_ACTION' | 'TEMP_BLOCKED' | 'BLOCKED';

export function resultNoticeMessageOf(kind: ResultNoticeKind, text: TextVar, vars: Vars): NoticeMessage {
  switch (kind) {
    case 'VERIFICATION_APPEAL_DECIDED':
      return appealMessage(text('result'), text('url'));
    case 'REVIEW_REPORT_DECIDED':
      return reportMessage(text('outcome'), vars.rightsHolder === true, text('url'));
    case 'MERCH_ORDER_UPDATED':
      return merchMessage(text, typeof vars.amount === 'number' ? wonText(vars.amount) : undefined);
    case 'SECURITY_SIGNED_OUT':
      return withLink(
        '보안을 위해 로그아웃했습니다',
        `${kstMinuteText(text('occurredAt'))}에 이미 지난 로그인 정보가 다시 쓰여 그 기기에서 로그아웃했습니다. 다른 사람이 로그인 정보를 가져갔을 수 있습니다. 다시 로그인한 뒤 계정 설정에서 모르는 기기가 있는지 확인하고, 있으면 고객센터로 알려 주세요.`,
        '/my/settings',
      );
    case 'ACCOUNT_WITHDRAWN':
      return {
        title: '탈퇴를 마쳤습니다',
        body: '피켓(PEAKET) 계정의 탈퇴 처리를 마쳤습니다. 법에 따라 보관해야 하는 거래 기록은 정한 기간 동안 따로 보관한 뒤 지웁니다. 직접 하신 일이 아니면 피켓 고객센터로 알려 주세요.',
      };
  }
}

function appealMessage(result: string | undefined, url: string | undefined): NoticeMessage {
  switch (result as VerificationAppealResult | undefined) {
    case 'PASSED':
      return withLink('추가 확인을 통과했습니다', '담당자가 다시 검토해 대기를 이어 갑니다. 대기실로 돌아와 주세요.', url);
    case 'PASSED_LATE':
      return withLink('추가 확인을 다시 검토한 결과를 알려 드립니다', '담당자가 다시 검토해 자동 판단을 바로잡았습니다. 다만 이번 대기는 이미 끝나 이어 갈 수 없습니다.', url);
    default:
      return withLink('추가 확인을 다시 검토한 결과를 알려 드립니다', '담당자가 다시 검토했지만 처음 판단을 유지합니다. 이번 대기열에는 들어갈 수 없습니다. 궁금한 점은 고객센터로 문의해 주세요.', url);
  }
}

function reportMessage(outcome: string | undefined, rightsHolder: boolean, url: string | undefined): NoticeMessage {
  const title = rightsHolder ? '권리 침해 삭제 요청의 처리 결과를 알려 드립니다' : '신고하신 후기의 검토 결과를 알려 드립니다';
  switch (outcome as ReportDecision | undefined) {
    case 'BLOCKED':
      return withLink(title, '검토한 결과 그 후기를 가렸습니다. 알려 주셔서 고맙습니다.', url);
    case 'TEMP_BLOCKED':
      return withLink(title, '검토하는 동안 그 후기를 임시로 가렸습니다. 임시로 가리는 기간은 30일을 넘지 않습니다.', url);
    default:
      return withLink(title, `검토한 결과 그 후기를 그대로 두기로 했습니다.${rightsHolder ? ' 받아들이기 어려우시면 고객 문의로 알려 주세요.' : ''}`, url);
  }
}

const MERCH_CANCEL_REASONS: Readonly<Record<string, string>> = {
  EVENT_CANCELLED: '공연이 취소되어 함께 주문하신 상품도 취소했습니다.',
  TICKET_CANCELLED: '티켓이 취소되어 그 티켓에 딸린 상품도 취소했습니다.',
  SELLER_UNAVAILABLE: '판매자가 상품을 보낼 수 없어 주문을 취소했습니다.',
  UNCLAIMED: '받는 시간이 끝날 때까지 찾아가지 않으셔서 주문을 취소했습니다.',
};

function merchMessage(text: TextVar, amount: string | undefined): NoticeMessage {
  const url = text('url');
  switch (text('result') as MerchOrderNews | undefined) {
    case 'DEPOSIT_REQUESTED':
      return withLink('상품 주문의 입금을 기다리고 있습니다', `${kstText(text('dueAt')) ? `${kstText(text('dueAt'))}까지 ` : ''}${amount ?? '결제 금액'}을 입금하시면 주문이 확정됩니다. 기한이 지나면 주문이 취소됩니다. 입금하실 계좌는 주문 상세에서 확인해 주세요.`, url);
    case 'SHIPPED':
      return withLink('주문하신 상품을 보냈습니다', `${text('trackingNo') ? `송장 번호는 ${text('trackingNo')}입니다. ` : ''}받으신 날부터 7일 안에 반품을 신청할 수 있습니다.`, url);
    case 'CANCELLED':
      return withLink('상품 주문이 취소되었습니다', `${MERCH_CANCEL_REASONS[text('reason') ?? ''] ?? '주문하신 상품을 취소했습니다.'} ${amount ?? '결제하신 금액'}을 결제하신 수단으로 돌려 드립니다. 결제 수단에 따라 며칠 뒤에 보일 수 있습니다.`, url);
    case 'REFUND_ACCOUNT_REQUIRED':
      return withLink('환불받을 계좌를 알려 주세요', `취소한 상품의 ${amount ?? '결제 금액'}을 돌려 드리려면 계좌가 필요합니다. 주문 상세에서 계좌를 입력하면 바로 환불합니다.`, url);
    default:
      return withLink('상품 주문이 확정되었습니다', `${amount ? `${amount}의 ` : ''}결제를 확인했습니다. 주문 상세에서 받는 방법과 진행 상황을 볼 수 있습니다.`, url);
  }
}

const MERCH_INTERMEDIARY =
  '판매자: {seller}. PEAKET은 통신판매중개자로서 이 상품 거래의 당사자가 아닙니다. 상품의 제공(배송·이용)과 품질에 따른 책임은 판매자에게 있고, 주문 취소·반품과 환불은 PEAKET이 처리합니다.';
export const MINOR_CONTRACT_NOTICE = '만 19세 미만 미성년자가 법정대리인(부모 등)의 동의 없이 결제하면, 미성년자 본인이나 법정대리인이 이 계약을 취소할 수 있습니다.';

/** 주문 확인 이메일에 붙이는 고지(전자상거래법 §13②·③, §20, docs/features/transfer-refund.md §2.2). 주문 확인이 아니면 없다 */
export function merchOrderDisclosures(vars: Vars): readonly string[] {
  if (vars.result !== 'PAID' || typeof vars.sellerName !== 'string') return [];
  const { sellerName } = vars;
  return [MERCH_INTERMEDIARY.replace('{seller}', () => sellerName), MINOR_CONTRACT_NOTICE];
}
