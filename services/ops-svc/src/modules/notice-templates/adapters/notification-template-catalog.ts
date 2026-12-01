// 코드에 고정된 알림 문안 판(SCR-073, notify §4.12.1). 이 파일이 등록할 수 있는 판의 정본이다.
// 문안 원문은 여기에만 있고, 장부(notification_template)는 등록 때 해시·스냅숏을 뜬다. 보낼 때 이 파일을 다시 읽지 않는다.
// 새 판은 파일·코드 변경과 배포로만 더한다(화면에서 문안을 고치지 않는다).
import type { NotificationTemplateCatalog } from '../domain/notification-template-ports.js';
import type { NotificationLocale, NotificationTemplateDefinition } from '../domain/notification-template.js';

const GIT_SHA = process.env.PEAKET_GIT_SHA ?? process.env.GIT_SHA ?? 'unknown';
const CHANNEL_ID = process.env.PEAKET_SOLAPI_CHANNEL_ID ?? 'PEAKET-UNCONFIGURED-CHANNEL';
const BOOKING_CATEGORY = process.env.PEAKET_SOLAPI_CATEGORY_BOOKING ?? '003001';

const MY_TICKETS = 'https://peaket.example/my/tickets';
const MY_ORDERS = 'https://peaket.example/my/orders';

const bookingButtons = [{ type: 'WL', name: '마이 티켓 보기', linkMo: MY_TICKETS, linkPc: MY_TICKETS }] as const;
const cancelButtons = [{ type: 'WL', name: '환불 안내 보기', linkMo: MY_ORDERS, linkPc: MY_ORDERS }] as const;

const TEXT = {
  booking: {
    ko: {
      v1: {
        body: '[피켓] #{공연명} 예매가 확정되었습니다.\n#{회차일시}\n좌석과 예매번호는 마이 티켓에서 확인해 주세요.',
        fallback: '피켓: #{공연명} #{회차일시} 예매 확정. 마이 티켓에서 확인해 주세요.',
        variables: ['공연명', '회차일시'],
      },
      v2: {
        body: '[피켓] #{공연명} 예매가 확정되었습니다.\n#{회차일시}\n예매 확인서는 마이 티켓에서 보세요.',
        fallback: '피켓: #{공연명} #{회차일시} 예매 확정. 마이 티켓에서 확인하세요.',
        variables: ['공연명', '회차일시'],
      },
    },
    en: {
      v1: {
        body: '[PEAKET] Your booking for #{공연명} is confirmed.\n#{회차일시}\nSeats and booking number are in My Tickets.',
        fallback: 'PEAKET: #{공연명} #{회차일시} booking confirmed. See My Tickets.',
        variables: ['공연명', '회차일시'],
      },
    },
    ja: {
      v1: {
        body: '[PEAKET] #{공연명} の予約が確定しました。\n#{회차일시}\n座席と予約番号はマイチケットでご確認ください。',
        fallback: 'PEAKET: #{공연명} #{회차일시} 予約確定。マイチケットでご確認ください。',
        variables: ['공연명', '회차일시'],
      },
    },
    zh: {
      v1: {
        body: '[PEAKET] #{공연명} 预订已确认。\n#{회차일시}\n座位和预订编号请在“我的门票”中查看。',
        fallback: 'PEAKET: #{공연명} #{회차일시} 预订确认。请在“我的门票”中查看。',
        variables: ['공연명', '회차일시'],
      },
    },
  },
  cancel: {
    ko: {
      v1: {
        body: '[피켓] #{공연명} #{회차일시} 회차가 취소되었습니다.\n환불은 결제 수단으로 영업일 기준 며칠 안에 처리됩니다.\n자세한 내용은 고객센터 공지를 확인해 주세요.',
        fallback: '피켓: #{공연명} #{회차일시} 회차 취소. 환불은 결제 수단으로 처리됩니다.',
        variables: ['공연명', '회차일시'],
      },
    },
    en: {
      v1: {
        body: '[PEAKET] The event #{공연명} #{회차일시} has been cancelled.\nRefunds are processed to your payment method within a few business days.\nSee the support notice for details.',
        fallback: 'PEAKET: #{공연명} #{회차일시} cancelled. Refunds go to your payment method.',
        variables: ['공연명', '회차일시'],
      },
    },
    ja: {
      v1: {
        body: '[PEAKET] #{공연명} #{회차일시} の公演が中止になりました。\n返金は決済方法へ数営業日以内に処理されます。\n詳しくはサポートのお知らせをご確認ください。',
        fallback: 'PEAKET: #{공연명} #{회차일시} 中止。返金は決済方法へ処理されます。',
        variables: ['공연명', '회차일시'],
      },
    },
    zh: {
      v1: {
        body: '[PEAKET] #{공연명} #{회차일시} 场次已取消。\n退款将在几个工作日内退回原支付方式。\n详情请查看客服公告。',
        fallback: 'PEAKET: #{공연명} #{회차일시} 取消。退款将退回原支付方式。',
        variables: ['공연명', '회차일시'],
      },
    },
  },
} as const;

type TextEntry = { body: string; fallback: string; variables: readonly string[] };

function definitions(): NotificationTemplateDefinition[] {
  const out: NotificationTemplateDefinition[] = [];
  const add = (kind: string, locale: NotificationLocale, version: number, entry: TextEntry, buttons: readonly Readonly<Record<string, unknown>>[], categoryCode: string | null) => {
    out.push({
      kind,
      locale,
      version,
      body: entry.body,
      fallbackBody: entry.fallback,
      variables: entry.variables,
      buttons,
      channelId: CHANNEL_ID,
      categoryCode,
      messageType: 'BA',
      emphasizeType: 'NONE',
      gitSha: GIT_SHA,
    });
  };
  for (const [version, entry] of Object.entries(TEXT.booking.ko) as [string, TextEntry][]) add('BOOKING_CONFIRMED', 'ko', Number(version.slice(1)), entry, bookingButtons, BOOKING_CATEGORY);
  for (const locale of ['en', 'ja', 'zh'] as const) add('BOOKING_CONFIRMED', locale, 1, TEXT.booking[locale].v1, bookingButtons, BOOKING_CATEGORY);
  for (const locale of ['ko', 'en', 'ja', 'zh'] as const) add('EVENT_CANCELLED', locale, 1, TEXT.cancel[locale].v1, cancelButtons, null);
  return out;
}

/** 코드에 있는 판만 읽는 카탈로그. 없으면 undefined이고 응용이 422로 바꾼다 */
export class CodeNotificationTemplateCatalog implements NotificationTemplateCatalog {
  readonly #defs = new Map<string, NotificationTemplateDefinition>();

  constructor(list: readonly NotificationTemplateDefinition[] = definitions()) {
    for (const def of list) this.#defs.set(`${def.kind}|${def.locale}|${def.version}`, def);
  }

  get(kind: string, locale: NotificationLocale, version: number): NotificationTemplateDefinition | undefined {
    return this.#defs.get(`${kind}|${locale}|${version}`);
  }

  list(): readonly NotificationTemplateDefinition[] {
    return [...this.#defs.values()];
  }
}
