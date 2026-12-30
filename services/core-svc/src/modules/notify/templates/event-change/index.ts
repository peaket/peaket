// 회차 취소·연기 이메일(docs/design/d5 §9.3 ①~④, FR-055, ADR-0680). 문안의 정본은 그 절이고 여기에는 그 글을 그대로 둔다.
// 값은 자리에 끼워 넣기만 하고, HTML에는 외부 그림·스크립트를 넣지 않는다.
import { kstDateText, kstText, type Vars, wonText } from '../../domain/notice-text.js';

export const EVENT_CHANGE_KINDS = ['EVENT_CANCELLATION_CONFIRMED', 'EVENT_POSTPONED', 'EVENT_CANCELLED_HOLDER', 'EVENT_POSTPONED_HOLDER'] as const;
export type EventChangeKind = (typeof EVENT_CHANGE_KINDS)[number];
export const EVENT_CHANGE_TEMPLATE_VERSION = 'v1';

export interface EventChangeEmailInput {
  readonly vars: Vars;
  /** 회차를 읽지 못했으면 빈 글자 */
  readonly venueName: string;
  readonly sellerName: string;
  readonly publicOrigin: string;
}

export interface RenderedEmail {
  readonly version: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

type Block = string | { readonly label: string; readonly url: string };

/** 문안에 넣는 값. 읽지 못한 값은 문장이 어색하지 않은 말로 바꾼다 */
interface Values {
  readonly show: string;
  readonly at: string;
  readonly venue: string;
  readonly reason: string;
  readonly origin: string;
  readonly closing: readonly Block[];
  text(key: string): string | undefined;
  number(key: string): number;
}

export function renderEventChange(kind: EventChangeKind, input: EventChangeEmailInput): RenderedEmail {
  const v = valuesOf(input);
  const { subject, blocks } = LETTERS[kind](v);
  const all = [...blocks, ...v.closing];
  return { version: EVENT_CHANGE_TEMPLATE_VERSION, subject: `[피켓] ${subject}`, text: all.map(textOf).join('\n\n'), html: htmlOf(`[피켓] ${subject}`, all) };
}

const LETTERS: Record<EventChangeKind, (v: Values) => { subject: string; blocks: readonly Block[] }> = {
  EVENT_CANCELLATION_CONFIRMED: (v) => ({
    subject: cancelledTitle(v),
    blocks: [
      `${[v.show, v.at].filter(Boolean).join(' ')}${v.venue ? `(${v.venue})` : ''} 공연이 취소되었습니다.`,
      ...reasonLine('취소 사유', v),
      `결제하신 ${v.number('ticketCount') > 0 ? `${v.number('ticketCount')}매 ${wonText(v.number('refundAmount'))}` : '금액'}은 공제 없이 전액 환급합니다. 결제하신 수단으로 ${v.text('refundDueAt') ? `${kstDateText(v.text('refundDueAt'))}까지` : '3영업일 안에'} 결제 취소를 마치며, 카드사나 은행에 따라 실제로 돌려받는 날은 이보다 늦을 수 있습니다.`,
      ...when(needsAccount(v), '가상계좌로 결제하셨다면 환급받을 계좌를 알려 주셔야 환급됩니다. 계좌를 입력하는 주소는 따로 보내 드립니다. 계좌번호는 저장하지 않고 환급 요청에만 씁니다.'),
      ...when(
        v.number('compensationAmount') > 0,
        `이번 취소는 소비자분쟁해결기준의 배상 대상으로 판정되어, 배상금 ${wonText(v.number('compensationAmount'))}(실제 결제 금액의 10%)을 판매자를 대신해 피켓이 먼저 지급합니다. 받으실 계좌를 입력하는 주소는 따로 보내 드립니다.`,
      ),
      ...when(v.text('transferred') === 'true', '다른 분께 양도한 티켓도 환급은 결제하신 분께 갑니다. 티켓값을 주고받으셨다면 두 분이 직접 정산해 주세요.'),
      ...when(v.number('withdrawnOffers') > 0, `보내신 양도 요청 ${v.number('withdrawnOffers')}건은 공연 취소로 철회했고, 그 티켓도 위 환급에 들어 있습니다. 받으실 분께는 철회를 따로 알렸습니다.`),
      '이 공연의 티켓은 더 이상 입장에 쓸 수 없습니다. 환급 진행 상황은 예매 내역에서 볼 수 있습니다.',
      { label: '예매 내역 보기', url: orderUrl(v) },
    ],
  }),
  EVENT_CANCELLED_HOLDER: (v) => ({
    subject: cancelledTitle(v),
    blocks: [
      `${[v.show, v.at].filter(Boolean).join(' ')}${v.venue ? `(${v.venue})` : ''} 공연이 취소되었습니다.`,
      ...reasonLine('취소 사유', v),
      '가지고 계신 티켓은 양도받은 티켓이라 환급은 결제하신 분께 갑니다. 티켓값을 주고받으셨다면 결제하신 분과 직접 정산해 주세요. 이 공연의 티켓은 더 이상 입장에 쓸 수 없습니다.',
    ],
  }),
  EVENT_POSTPONED: (v) => ({
    subject: postponedTitle(v),
    blocks: [
      `${v.show} 공연 일정이 바뀌었습니다.`,
      [`원래 일정: ${v.at || '예매 내역에서 확인해 주세요'}${v.at && v.venue ? ` · ${v.venue}` : ''}`, `바뀐 일정: ${kstText(v.text('postponedTo'))}${v.venue ? ` · ${v.venue}` : ''}`, ...reasonLine('바뀐 사유', v)].join('\n'),
      '가지고 계신 티켓은 바뀐 일정에 그대로 쓸 수 있습니다.',
      `바뀐 일정에 관람하기 어려우시면 ${kstText(v.text('refundWindowClosesAt'))}(바뀐 공연 시작 전)까지 공제 없이 전액 환급을 신청할 수 있습니다. 마이 티켓에서 티켓을 열고 [환급 신청]을 누르세요.`,
      { label: '환급 신청하기', url: `${v.origin}/my/tickets` },
      ...when(needsAccount(v), '가상계좌로 결제하셨다면 신청할 때 환급받을 계좌를 입력합니다.'),
      ...when(v.text('transferred') === 'true', '다른 분께 양도한 티켓은 받은 분이 결제하신 분께 돌려준 뒤에 환급을 신청할 수 있습니다. 돌려주기는 입장이 시작되기 전까지만 됩니다.'),
      ...when(v.number('withdrawnOffers') > 0, `보내신 양도 요청 ${v.number('withdrawnOffers')}건은 일정 변경으로 철회했습니다. 받으실 분께는 철회를 따로 알렸습니다. 바뀐 일정으로 다시 양도하시려면 마이 티켓에서 다시 요청해 주세요.`),
    ],
  }),
  EVENT_POSTPONED_HOLDER: (v) => ({
    subject: postponedTitle(v),
    blocks: [
      `${v.show} 공연 일정이 바뀌었습니다(${v.at ? `원래 ${v.at} → ` : ''}바뀐 ${kstText(v.text('postponedTo'))}${v.venue ? `, ${v.venue}` : ''}).`,
      ...reasonLine('바뀐 사유', v),
      '가지고 계신 티켓은 바뀐 일정에 그대로 쓸 수 있습니다. 환급은 결제하신 분만 신청할 수 있어, 원하시면 입장 시작 전까지 마이 티켓에서 [결제자에게 돌려주기]로 티켓을 돌려준 뒤 결제하신 분이 신청합니다.',
      { label: '마이 티켓 보기', url: `${v.origin}/my/tickets` },
    ],
  }),
};

function valuesOf(i: EventChangeEmailInput): Values {
  const text = (key: string): string | undefined => {
    const value = i.vars[key];
    return typeof value === 'string' ? oneLine(value) : typeof value === 'boolean' ? String(value) : undefined;
  };
  const origin = i.publicOrigin.replace(/\/+$/, '');
  const seller = oneLine(i.sellerName);
  return {
    text,
    number: (key) => (typeof i.vars[key] === 'number' ? (i.vars[key] as number) : 0),
    show: text('productionName') ?? '예매하신',
    at: kstText(text('eventStartsAt')),
    venue: oneLine(i.venueName),
    reason: text('fanNoticeReason') ?? '',
    origin,
    closing: [
      '궁금한 점은 피켓 고객센터로 문의해 주세요.',
      { label: '고객센터', url: `${origin}/help` },
      `${seller ? `판매자: ${seller}. ` : ''}PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다. 공연의 개최·변경·취소에 따른 책임은 판매자에게 있고, 예매 취소와 환불은 PEAKET이 처리합니다.`,
    ],
  };
}

const cancelledTitle = (v: Values): string => `${[v.show, v.at].filter(Boolean).join(' ')} 공연이 취소되었습니다`;
const postponedTitle = (v: Values): string => `${v.show} 공연 일정이 ${kstText(v.text('postponedTo'))}로 바뀌었습니다`;
const reasonLine = (label: string, v: Values): string[] => (v.reason ? [`${label}: ${v.reason}`] : []);
const needsAccount = (v: Values): boolean => v.text('refundAccountRequired') === 'true';
const orderUrl = (v: Values): string => `${v.origin}/my/orders/${encodeURIComponent(v.text('orderId') ?? '')}`;
const when = (condition: boolean, block: Block): Block[] => (condition ? [block] : []);

const oneLine = (s: string): string => s.replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim();
const textOf = (b: Block): string => (typeof b === 'string' ? b : `${b.label}: ${b.url}`);
const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function htmlOf(subject: string, blocks: readonly Block[]): string {
  const paragraph = (b: Block): string =>
    typeof b === 'string' ? escapeHtml(b).replace(/\n/g, '<br>') : `<a href="${escapeHtml(b.url)}" style="color:#0b57d0;">${escapeHtml(b.label)}</a>`;
  return `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background-color:#f6f6f6;color:#1a1a1a;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center" style="width:600px;max-width:600px;margin:0 auto;background-color:#ffffff;font-family:Arial,'Noto Sans KR',sans-serif;">
<tr><td style="padding:24px;font-size:14px;line-height:1.6;">
<h1 style="font-size:22px;line-height:1.4;margin:0 0 16px;">${escapeHtml(subject)}</h1>
${blocks.map((b) => `<p style="margin:0 0 12px;">${paragraph(b)}</p>`).join('\n')}
</td></tr></table>
</body></html>`;
}
