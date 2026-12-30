// F-06-8 예매 확정 이메일 템플릿(ADR-0388, notify §4.9.2).
// 템플릿은 코드에 고정하고 값은 자리표시자로만 넣는다(ASVS 1.3.7). 외부 이미지·추적 픽셀·JavaScript·폼이 없다.
// HTML은 600px 표와 인라인 CSS만 쓴다(Outlook 등 head style을 무시하는 클라이언트, IR068-08).
import { type RefundFeeBand, type RefundFeeRow, refundFeeTable } from '@peaket/validation/refund-fee';
import type { SellerNoticeInfo } from '../../domain/fan-notify-ports.js';

export const BOOKING_CONFIRMED_TEMPLATE_VERSION = 'v3';
export type BookingLocale = 'ko' | 'en' | 'ja' | 'zh';
export const BOOKING_LOCALES: readonly BookingLocale[] = ['ko', 'en', 'ja', 'zh'];

const INTERMEDIARY =
  '판매자: {seller}. PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다. 공연의 개최·변경·취소에 따른 책임은 판매자에게 있고, 예매 취소와 환불은 PEAKET이 처리합니다.';
const MINOR =
  '만 19세 미만 미성년자가 법정대리인(부모 등)의 동의 없이 결제하면, 미성년자 본인이나 법정대리인이 이 계약을 취소할 수 있습니다.';
const CANCEL_REFUND = '공연일까지 10일이 남지 않은 때 취소하면 기준에 따른 공제 후 환불됩니다.';
/** 이 주문에 적용되는 공제표를 한 문장으로 적는다. 판매자가 공제율을 낮춘 공연이면 그 값이다(ADR-0695) */
function feeSentenceOf(refundFees: readonly RefundFeeBand[]): string {
  const [free, ...charged] = refundFeeTable(refundFees);
  const whenText = ({ from, to }: RefundFeeRow): string => {
    if (to === 0) return '관람 당일 공연 시작 전까지';
    return from === to ? `${to}일 전` : `${from}~${to}일 전`;
  };
  return `관람일 ${free!.to}일 전까지는 전액 환급하고, ${charged.map((row) => `${whenText(row)}${row.to === 0 ? '는' : '은'} ${row.rate}%`).join(', ')}를 공제합니다.`;
}

/** 계약내용에 관한 서면에 적는 철회 기한·방법·효과와 환불 지연배상금(전자상거래법 §13② 5·6호, POL-032 공제율, 시행령 §21의3) */
const cancelRulesOf = (refundFees: readonly RefundFeeBand[]): string =>
  `마이 티켓에서 공연 시작 전까지 취소할 수 있습니다. ${feeSentenceOf(refundFees)} 공연일이 가까우면 다시 팔기 어렵기 때문입니다(전자상거래법 제17조 제2항 제3호). 예매 후 24시간 안에 취소하면 관람일 3일 전까지는 공제하지 않고, 주말·공휴일은 24시간 계산에서 뺍니다. 예매 후 7일 안이고 관람일이 10일 이상 남은 취소는 전자상거래법의 청약철회이며 위약금이 없습니다. 환급은 취소하신 날부터 3영업일 안에 원래 결제 수단으로 하고, 회사가 이 기한을 넘기면 늦어진 기간에 연 15%의 지연배상금을 더합니다.`;

const TEXT: Record<BookingLocale, { intro: string; ticket: string; cancel: string; help: string; subject: string }> = {
  ko: {
    intro: '예매가 확정되었습니다.',
    ticket: '티켓은 마이 티켓에서 확인할 수 있습니다.',
    cancel: '취소·환불 안내',
    help: '궁금한 점은 피켓 고객센터로 문의해 주세요.',
    subject: '{production} 예매가 확정되었습니다',
  },
  en: {
    intro: 'Your booking is confirmed.',
    ticket: 'You can view your ticket in My Tickets.',
    cancel: 'Cancellation and refund',
    help: 'If you have any questions, contact PEAKET support.',
    subject: 'Your booking for {production} is confirmed',
  },
  ja: {
    intro: '予約が確定しました。',
    ticket: 'チケットはマイチケットで確認できます。',
    cancel: 'キャンセル・返金のご案内',
    help: 'ご不明な点はPEAKETサポートまでお問い合わせください。',
    subject: '{production} の予約が確定しました',
  },
  zh: {
    intro: '您的预订已确认。',
    ticket: '您可以在“我的门票”中查看门票。',
    cancel: '取消与退款说明',
    help: '如有疑问，请联系 PEAKET 客服。',
    subject: '{production} 的预订已确认',
  },
};

const escapeHtml = (v: string): string =>
  v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const oneLine = (v: string): string => v.replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim();

/** 자리표시자 하나를 값 그대로 바꾼다. 문자열로 바꾸면 값 속의 `$&` 같은 글자를 바꾸기 명령으로 읽는다(ASVS 1.3.10) */
const fill = (template: string, name: string, value: string): string => template.replace(`{${name}}`, () => value);

/** ISO 시각을 KST 'YYYY-MM-DD HH:mm(KST)'로. 읽지 못하면 원문(IR068-07) */
export function kstDateTimeText(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}(KST)`;
}

export function resolveBookingLocale(locale: string | undefined): { locale: BookingLocale; missing: boolean } {
  const base = (locale ?? '').toLowerCase().split(/[-_]/)[0];
  if ((BOOKING_LOCALES as readonly string[]).includes(base)) return { locale: base as BookingLocale, missing: false };
  return { locale: 'ko', missing: true };
}

export interface BookingTemplateInput {
  vars: Readonly<Record<string, string | number>>;
  seller: SellerNoticeInfo | null;
  customerCenterUrl: string;
  publicOrigin: string;
  /** 주문에 적어 둔 판매자의 취소 공제율 구간. 빈 목록이면 기본 공제표다 */
  refundFees: readonly RefundFeeBand[];
}

export interface RenderedBookingEmail {
  version: string;
  subject: string;
  text: string;
  /** text와 같은 내용(시험·호출부 호환) */
  body: string;
  html: string;
}

export function renderBookingConfirmed(locale: BookingLocale, input: BookingTemplateInput): RenderedBookingEmail {
  const production = oneLine(String(input.vars.productionName ?? ''));
  const venue = oneLine(String(input.vars.venueName ?? ''));
  const starts = kstDateTimeText(oneLine(String(input.vars.eventStartsAt ?? '')));
  const seats = oneLine(String(input.vars.seatSummary ?? ''));
  const amount = Number(input.vars.amount ?? 0);
  const last4 = oneLine(String(input.vars.bookingNoLast4 ?? ''));
  const orderId = oneLine(String(input.vars.orderId ?? ''));
  const seller = input.seller;
  const cancelRules = cancelRulesOf(input.refundFees);
  const sellerName = seller ? oneLine(seller.legalName) : '';
  const orderUrl = `${input.publicOrigin.replace(/\/+$/, '')}/my/orders/${encodeURIComponent(orderId)}`;
  const helpUrl = input.customerCenterUrl;
  const policyBase = `${input.publicOrigin.replace(/\/+$/, '')}/policy`;
  const termsUrl = `${policyBase}/terms`;
  const disputeUrl = `${policyBase}/dispute`;
  const t = TEXT[locale];
  const subject = oneLine(`[피켓] ${fill(t.subject, 'production', production)}`);
  const reportLine = seller
    ? seller.mailOrderReportNo
      ? `통신판매업 신고번호: ${seller.mailOrderReportNo}`
      : seller.exemptionBasis
        ? `통신판매업 신고 면제 근거: ${seller.exemptionBasis}`
        : ''
    : '';
  const sellerLine = seller
    ? `상호: ${sellerName} · 대표자: ${seller.representative} · 주소: ${seller.address} · 전화: ${seller.phone} · 전자우편: ${seller.email} · 사업자등록번호: ${seller.businessRegNo} · ${reportLine}`
    : '';
  const intermediary = fill(INTERMEDIARY, 'seller', sellerName);
  const lines = [
    `${t.intro} ${production} ${starts} (${venue})`,
    `${seats} · 결제 금액 ₩${amount.toLocaleString('ko-KR')} · 예매번호 끝 4자리 ${last4}`,
    t.ticket,
    orderUrl,
    sellerLine,
    intermediary,
    MINOR,
    CANCEL_REFUND,
    cancelRules,
    `이용약관: ${termsUrl}`,
    `분쟁 해결 기준: ${disputeUrl}`,
    t.help,
    helpUrl,
  ];
  const text = lines.filter((line) => line.length > 0).join('\n\n');
  const sellerHtml = seller
    ? `<div style="font-size:14px;line-height:1.6;background-color:#fafafa;padding:12px;border:1px solid #e5e5e5" class="seller-info">
        <div>상호: ${escapeHtml(seller.legalName)}</div>
        <div>대표자: ${escapeHtml(seller.representative)}</div>
        <div>주소: ${escapeHtml(seller.address)}</div>
        <div>전화: ${escapeHtml(seller.phone)}</div>
        <div>전자우편: ${escapeHtml(seller.email)}</div>
        <div>사업자등록번호: ${escapeHtml(seller.businessRegNo)}</div>
        <div>${escapeHtml(reportLine)}</div>
      </div>`
    : '';
  const html = `<!doctype html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background-color:#f6f6f6;color:#1a1a1a;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center" style="width:600px;max-width:600px;margin:0 auto;background-color:#ffffff;font-family:Arial,'Noto Sans KR',sans-serif;">
<tr><td style="padding:24px;font-size:14px;line-height:1.6;">
<h1 style="font-size:22px;line-height:1.4;margin:0 0 16px;">${escapeHtml(subject)}</h1>
<p style="margin:0 0 12px;">${escapeHtml(`${t.intro} ${production} ${starts} (${venue})`)}</p>
<p style="margin:0 0 12px;">${escapeHtml(`${seats} · 결제 금액 ₩${amount.toLocaleString('ko-KR')} · 예매번호 끝 4자리 ${last4}`)}</p>
<p style="margin:0 0 12px;">${escapeHtml(t.ticket)}</p>
<p style="margin:0 0 12px;"><a href="${escapeHtml(orderUrl)}" style="color:#0b57d0;">예매 확인서 보기</a></p>
<h2 style="font-size:16px;margin:24px 0 8px;">판매자 정보</h2>
${sellerHtml}
<div style="font-size:14px;line-height:1.6;margin:16px 0;padding:12px;border-left:4px solid #555;" data-legal="intermediary" class="legal-notice">${escapeHtml(intermediary)}</div>
<div style="font-size:14px;line-height:1.6;margin:16px 0;padding:12px;border-left:4px solid #555;" data-legal="minor" class="legal-notice">${escapeHtml(MINOR)}</div>
<div style="font-size:14px;line-height:1.6;margin:16px 0;padding:12px;border-left:4px solid #555;" data-legal="cancel-refund" class="legal-notice">${escapeHtml(`${CANCEL_REFUND} ${t.cancel}`)}</div>
<p style="margin:0 0 12px;font-size:14px;line-height:1.6;" data-legal="cancel-rules">${escapeHtml(cancelRules)}</p>
<p style="margin:0 0 12px;"><a href="${escapeHtml(termsUrl)}" style="color:#0b57d0;">이용약관</a> · <a href="${escapeHtml(disputeUrl)}" style="color:#0b57d0;">분쟁 해결 기준</a></p>
<p style="margin:0 0 12px;">${escapeHtml(t.help)}</p>
<p style="margin:0;"><a href="${escapeHtml(helpUrl)}" style="color:#0b57d0;">고객센터</a></p>
</td></tr></table>
</body></html>`;
  return { version: BOOKING_CONFIRMED_TEMPLATE_VERSION, subject, text, body: text, html };
}
