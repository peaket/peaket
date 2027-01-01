// 코드에 고정된 알림 문안 판(SCR-073, notify §4.12.1). 이 파일이 등록할 수 있는 판의 정본이다.
// 문안 원문은 여기에만 있고, 장부(notification_template)는 등록 때 해시·스냅숏을 뜬다. 보낼 때 이 파일을 다시 읽지 않는다.
// 새 판은 파일·코드 변경과 배포로만 더한다(화면에서 문안을 고치지 않는다).
// 종류 이름은 core-svc 발송기의 FanNoticeKind와 같아야 한다. 다르면 활성해도 발송기가 찾지 못한다(ADR-0660).
import { publicAddressFromEnv } from '@peaket/platform';
import type { NotificationTemplateCatalog } from '../domain/notification-template-ports.js';
import type { NotificationLocale, NotificationTemplateDefinition } from '../domain/notification-template.js';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * 버튼 주소의 팬 웹 출처(PEAKET_PUBLIC_ORIGIN, core-svc 알림과 같은 값). 승인받은 템플릿의 버튼 주소는 나중에 고칠 수 없으므로
 * 제출 전에 실제 주소여야 한다. staging·prod는 없거나 자리 표시 도메인이면 시작하지 않는다. 그 밖에는 예약 도메인을 쓰고, 실제 제공자 어댑터(core-svc)가 그 주소의 등록을 막는다(notify §4.12.3)
 */
function webOriginOf(env: Env): string {
  const origin = publicAddressFromEnv(env, 'PEAKET_PUBLIC_ORIGIN', 'https://peaket.example');
  // 승인받으면 고칠 수 없는 주소라 어느 환경에서도 http를 받지 않는다
  if (!origin.startsWith('https://')) throw new Error('PEAKET_PUBLIC_ORIGIN은 https 출처여야 한다(경로 없이)');
  return origin;
}

const linkButton = (name: string, url: string) => [{ type: 'WL', name, linkMo: url, linkPc: url }] as const;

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
  // 발송기는 한국어 템플릿만 쓴다(ADR-0722)
  paperExchange: {
    ko: {
      v1: {
        body: '[피켓] #{공연명} 표를 공연장에서 종이 표로 바꿨습니다.\n#{회차일시}\n바꾼 표의 휴대폰 QR은 더 쓸 수 없습니다.\n본인이 아니면 바로 현장 직원에게 알려 주세요.',
        fallback: '피켓: #{공연명} 표를 종이로 바꿨습니다. 본인이 아니면 현장에 알려 주세요.',
        variables: ['공연명', '회차일시'],
      },
    },
  },
} as const;

type TextEntry = { body: string; fallback: string; variables: readonly string[] };

function definitions(env: Env): NotificationTemplateDefinition[] {
  const gitSha = env.PEAKET_GIT_SHA ?? env.GIT_SHA ?? 'unknown';
  const channelId = env.PEAKET_SOLAPI_CHANNEL_ID ?? 'PEAKET-UNCONFIGURED-CHANNEL';
  const bookingCategory = env.PEAKET_SOLAPI_CATEGORY_BOOKING ?? '003001';
  const origin = webOriginOf(env);
  const bookingButtons = linkButton('마이 티켓 보기', `${origin}/my/tickets`);
  const cancelButtons = linkButton('환불 안내 보기', `${origin}/my/orders`);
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
      channelId,
      categoryCode,
      messageType: 'BA',
      emphasizeType: 'NONE',
      gitSha,
    });
  };
  for (const [version, entry] of Object.entries(TEXT.booking.ko) as [string, TextEntry][]) add('BOOKING_CONFIRMED', 'ko', Number(version.slice(1)), entry, bookingButtons, bookingCategory);
  for (const locale of ['en', 'ja', 'zh'] as const) add('BOOKING_CONFIRMED', locale, 1, TEXT.booking[locale].v1, bookingButtons, bookingCategory);
  for (const locale of ['ko', 'en', 'ja', 'zh'] as const) add('EVENT_CANCELLATION_CONFIRMED', locale, 1, TEXT.cancel[locale].v1, cancelButtons, null);
  add('TICKET_EXCHANGED_TO_PAPER', 'ko', 1, TEXT.paperExchange.ko.v1, bookingButtons, null);
  return out;
}

/** 코드에 있는 판만 읽는 카탈로그. 없으면 undefined이고 응용이 422로 바꾼다 */
export class CodeNotificationTemplateCatalog implements NotificationTemplateCatalog {
  static fromEnv(env: Env): CodeNotificationTemplateCatalog {
    return new CodeNotificationTemplateCatalog(definitions(env));
  }

  readonly #defs = new Map<string, NotificationTemplateDefinition>();

  constructor(list: readonly NotificationTemplateDefinition[] = definitions(process.env)) {
    for (const def of list) this.#defs.set(`${def.kind}|${def.locale}|${def.version}`, def);
  }

  get(kind: string, locale: NotificationLocale, version: number): NotificationTemplateDefinition | undefined {
    return this.#defs.get(`${kind}|${locale}|${version}`);
  }

  list(): readonly NotificationTemplateDefinition[] {
    return [...this.#defs.values()];
  }
}
