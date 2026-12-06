// F-06-6 GAT-250 Solapi v4 문자·알림톡 전송기. F-06-9가 send-many/detail과 같은 요청 문자 대체를 더했다.
// 실제 발송은 자격 증명이 없으면 조립되지 않고(가짜·파일 대역), 여기서는 HMAC 인증·국내 표기·알림톡 payload·결과 채널만 담당한다.
// 정본: docs/features/notify.md §4.4·§4.8·§4.10.2·§10, docs/review/plans/F-06-9.md 1~3.
import { createHmac, randomBytes } from 'node:crypto';
import { domesticPhoneOf, smsChannelOf } from '../domain/fan-notify.js';
import { SmsTransportError } from '../domain/fan-notify-ports.js';
import type { SmsMessage, SmsSendResult, SmsTransport, TestRecipientAllowlist } from '../domain/fan-notify-ports.js';
import { redactProviderText } from './redact.js';
import { RefillingRateLimiter } from './rate-limit.js';

export interface SolapiResult {
  status: number;
  headers?: Record<string, string>;
  text(): Promise<string>;
}
export interface SolapiFetch {
  (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }): Promise<SolapiResult>;
}

/** 템플릿 관리 API v2의 channelId(구 pfId)와 보내기 API의 kakaoOptions.pfId는 같은 채널이다(notify §18) */
export interface SolapiAlimtalkOptions {
  pfId: string;
  /** 예전 설정(KIND=ID)과 새 설정(KIND:LOCALE:VERSION=ID)을 모두 받는다 */
  templates: Readonly<Record<string, string>>;
}

interface SolapiOptions {
  apiKey: string;
  apiSecret: string;
  senderNumber: string;
  ratePerSec?: number;
  clock?: () => number;
  fetch: SolapiFetch;
  alimtalk?: SolapiAlimtalkOptions;
  /** T4 시험용 수신 허용 목록. 있으면 목록 밖 번호는 보내지 않는다 */
  testAllowlist?: TestRecipientAllowlist;
  /** 시험은 지역 HTTP 서버를 가리킨다. 운영 기본값은 Solapi 공식 주소다 */
  endpoint?: string;
  log?: (line: Record<string, unknown>) => void;
  /** 템플릿 반려·휴면으로 볼 Solapi 응답 코드 표. 비어 있으면 모르는 코드로 본다(추측하지 않는다) */
  templateRejectCodes?: ReadonlySet<string>;
}

interface SolapiMessage {
  to: string;
  from: string;
  text: string;
  country: '82';
  kakaoOptions?: { pfId: string; templateId: string; variables: Record<string, string>; disableSms: boolean };
}

interface SolapiBody {
  messages: SolapiMessage[];
}

interface SolapiResponseRow {
  messageId?: unknown;
  statusCode?: unknown;
  type?: unknown;
}

const DEFAULT_ENDPOINT = 'https://api.solapi.com/messages/v4/send-many/detail';

const retryAfterMsOf = (headers: Record<string, string> | undefined): number | undefined => {
  if (!headers) return undefined;
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== 'retry-after') continue;
    const sec = Number(v);
    return Number.isFinite(sec) && sec >= 0 ? Math.round(sec * 1_000) : undefined;
  }
  return undefined;
};

/** 설정한 템플릿 ID를 고른다. `{kind}:{locale}:{version}` → `{kind}:{locale}` → `{kind}` 차례다 */
export function solapiTemplateIdOf(templates: Readonly<Record<string, string>>, kind: string, locale?: string, version?: string): string | undefined {
  if (locale && version) {
    const exact = templates[`${kind}:${locale}:${version}`];
    if (exact) return exact;
  }
  if (locale) {
    const byLocale = templates[`${kind}:${locale}`];
    if (byLocale) return byLocale;
  }
  return templates[kind];
}

/** 응답 2xx의 messageList에서 실제 채널과 메시지 ID를 고른다. 실패 코드만 있으면 영구 실패로 던진다 */
function resultOf(parsed: unknown, requested: SmsMessage, templateRejectCodes: ReadonlySet<string> | undefined): SmsSendResult {
  const fallbackChannel = requested.kind ? 'ALIMTALK' : smsChannelOf(requested.body);
  if (parsed === null || typeof parsed !== 'object') return { channel: fallbackChannel };
  const body = parsed as { messageId?: unknown; messageList?: unknown; groupInfo?: unknown };
  let rows: SolapiResponseRow[] = [];
  if (Array.isArray(body.messageList)) rows = body.messageList as SolapiResponseRow[];
  else if (typeof body.messageId === 'string') rows = [{ messageId: body.messageId, statusCode: '4000', type: requested.kind ? 'ATA' : smsChannelOf(requested.body) }];
  if (rows.length === 0) return { channel: fallbackChannel };

  const successful = rows.filter((r) => r.statusCode === undefined || r.statusCode === '4000' || r.statusCode === 4000 || /^2\d{3}$/.test(String(r.statusCode)));
  if (successful.length === 0) {
    const code = String(rows[0]?.statusCode ?? '');
    // 표에 있는 코드만 템플릿 반려다. 모르는 코드는 어느 쪽으로도 세지 않는다(실제 표는 T4가 채운다)
    throw new SmsTransportError('PERMANENT', `solapi-message-failed:${code}`, 200, undefined, undefined, templateRejectCodes?.has(code) ? 'template' : undefined);
  }
  // 같은 요청에서 알림톡이 실패해 문자로 대체되면 성공 행이 문자다. 문자 행이 있으면 그것을 실제 채널로 본다
  const actualRow = successful.find((r) => solapiChannelOf(r.type) !== 'ALIMTALK') ?? successful[0]!;
  const channel = solapiChannelOf(actualRow.type) ?? fallbackChannel;
  const id = typeof actualRow.messageId === 'string' ? actualRow.messageId : undefined;
  return { ...(id ? { providerMessageId: id } : {}), channel };
}

function solapiChannelOf(type: unknown): 'ALIMTALK' | 'SMS' | 'LMS' | undefined {
  if (typeof type !== 'string') return undefined;
  const t = type.trim().toUpperCase();
  if (t.startsWith('AT')) return 'ALIMTALK';
  if (t === 'SMS') return 'SMS';
  if (t === 'LMS' || t === 'MMS') return 'LMS';
  return undefined;
}

export class SolapiSmsTransport implements SmsTransport {
  #limiter: RefillingRateLimiter | undefined;

  constructor(private readonly o: SolapiOptions) {
    if (!/^\d+$/.test(o.senderNumber)) throw new Error('Solapi 발신번호는 숫자만이어야 합니다');
    if (o.ratePerSec !== undefined) this.#limiter = new RefillingRateLimiter({ ratePerSec: o.ratePerSec, clock: o.clock ?? Date.now });
  }

  describe(): { provider: 'solapi'; senderNumber: string; ratePerSec: number; alimtalk: { pfId: string; templateCount: number } | null } {
    return {
      provider: 'solapi',
      senderNumber: this.o.senderNumber,
      ratePerSec: this.o.ratePerSec ?? 0,
      alimtalk: this.o.alimtalk ? { pfId: this.o.alimtalk.pfId, templateCount: Object.keys(this.o.alimtalk.templates).length } : null,
    };
  }

  async send(input: SmsMessage): Promise<SmsSendResult> {
    if (this.#limiter && !this.#limiter.take()) throw new SmsTransportError('RETRYABLE', 'rate-limited', 429);
    const templateId = input.kind && this.o.alimtalk ? solapiTemplateIdOf(this.o.alimtalk.templates, input.kind, input.locale, input.templateVersion) : undefined;
    if (input.kind && this.o.alimtalk && !templateId) {
      throw new SmsTransportError('PERMANENT', `template-missing: ${input.kind}`, 400, undefined, 'template-missing');
    }
    const to = domesticPhoneOf(input.to);
    if (!to) throw new SmsTransportError('PERMANENT', 'foreign-or-invalid-phone', 400);
    if (this.o.testAllowlist && !this.o.testAllowlist.phones.has(to)) {
      throw new SmsTransportError('PERMANENT', 'test-recipient-not-allowed', 400);
    }
    const message: SolapiMessage = {
      to,
      from: this.o.senderNumber,
      text: input.body,
      country: '82',
      ...(templateId && this.o.alimtalk
        ? {
            kakaoOptions: {
              pfId: this.o.alimtalk.pfId,
              templateId,
              variables: input.templateVariables ?? {},
              // F-06-9: 같은 요청에서 문자로 대체한다. 둘 다 보내지 않는다(notify §4.8)
              disableSms: input.allowSmsFallback === false,
            },
          }
        : {}),
    };
    const nowMs = this.o.clock?.() ?? Date.now();
    const date = new Date(nowMs).toISOString();
    const salt = randomBytes(16).toString('hex');
    const signature = createHmac('sha256', this.o.apiSecret).update(`${date}${salt}`, 'utf8').digest('hex');
    try {
      const res = await this.o.fetch(this.o.endpoint ?? DEFAULT_ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `HMAC-SHA256 apiKey=${this.o.apiKey}, date=${date}, salt=${salt}, signature=${signature}`,
        },
        body: JSON.stringify({ messages: [message] } satisfies SolapiBody),
      });
      if (res.status < 200 || res.status >= 300) {
        const { kind, status, retryAfterMs } = solapiFailure(res.status, res.headers);
        // 허용 IP 밖 거절(403)은 T4 전까지 [가정]이다(notify §4.10.3, 계획 §3)
        throw new SmsTransportError(kind, `http-${status}`, status, retryAfterMs, undefined, res.status === 403 ? 'ip' : undefined);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(await res.text());
      } catch {
        throw new SmsTransportError('UNKNOWN', 'invalid-json', res.status);
      }
      return resultOf(parsed, input, this.o.templateRejectCodes);
    } catch (e) {
      const err = e instanceof SmsTransportError ? e : new SmsTransportError('RETRYABLE', e instanceof Error ? e.message : 'transport-error');
      const message = redactProviderText(err.message, [this.o.apiSecret, this.o.apiKey]);
      this.o.log?.({ provider: 'solapi', status: err.status, error: message });
      throw new SmsTransportError(err.kind, message, err.status, err.retryAfterMs, err.reason, err.providerReject);
    }
  }
}

function solapiFailure(status: number, headers: Record<string, string> | undefined): { kind: 'RETRYABLE' | 'PERMANENT' | 'UNKNOWN'; status: number; retryAfterMs?: number } {
  const retryAfterMs = retryAfterMsOf(headers);
  if (status === 400) return { kind: 'PERMANENT', status };
  if (status === 401 || status === 403 || status === 404 || status === 409 || status === 429 || status >= 500) {
    return { kind: 'RETRYABLE', status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
  }
  return { kind: 'UNKNOWN', status };
}
