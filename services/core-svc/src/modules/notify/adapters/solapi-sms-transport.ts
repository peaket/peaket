// F-06-6 GAT-250 Solapi v4 문자·알림톡 전송기. F-06-9가 send-many/detail과 같은 요청 문자 대체를 더했다.
// 실제 발송은 자격 증명이 없으면 조립되지 않고(가짜·파일 대역), 여기서는 HMAC 인증·국내 표기·알림톡 payload·결과 채널만 담당한다.
// 정본: docs/features/notify.md §4.4·§4.8·§4.10.2·§10, docs/review/plans/F-06-9.md 1~3.
import { createHmac, randomBytes } from 'node:crypto';
import { solapiTemplateIdOf, type AlimtalkTemplateChooser, type ChosenAlimtalkTemplate } from '../domain/alimtalk-template.js';
import { domesticPhoneOf, smsChannelOf } from '../domain/fan-notify.js';
import { noResponseKindOf, SmsLocalRateLimited, SmsTransportError } from '../domain/fan-notify-ports.js';
import type { SmsMessage, SmsSendResult, SmsTransport, TestRecipientAllowlist } from '../domain/fan-notify-ports.js';
import { SOLAPI_BALANCE_CODES } from '../domain/provider-webhook.js';
import { redactProviderText } from './redact.js';
import { RefillingRateLimiter } from './rate-limit.js';
import type { TemplateLinkCheck } from './template-link-check.js';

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
  /** 관제 장부를 보고 고른다(ADR-0394). 없으면 templates에서만 찾는다 */
  chooser?: AlimtalkTemplateChooser;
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
  /** 알림톡 템플릿의 주소가 모두 우리 팬 웹인지 본다(ADR-0553). 없으면 보지 않는다(흉내 서버·시험) */
  templateLinks?: Pick<TemplateLinkCheck, 'allOurs'>;
}

interface SolapiMessage {
  to: string;
  from: string;
  /** 문자(SMS·LMS)에만 있다. 알림톡에 text를 함께 넣으면 Solapi가 발송을 거절한다(공식 예제, notify §18) */
  text?: string;
  country: '82';
  kakaoOptions?: { pfId: string; templateId: string; variables: Record<string, string>; disableSms: boolean };
}

interface SolapiBody {
  messages: SolapiMessage[];
  /** true라야 응답에 messageList(메시지 ID·접수 코드)가 온다. 없으면 결과 웹훅을 원장에 붙일 수 없다(notify §18) */
  showMessageList: true;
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
    // Solapi는 429에 x-retry-after(초, 소수)를 준다. 표준 머리도 함께 읽는다
    if (k.toLowerCase() !== 'retry-after' && k.toLowerCase() !== 'x-retry-after') continue;
    const sec = Number(v);
    return Number.isFinite(sec) && sec >= 0 ? Math.round(sec * 1_000) : undefined;
  }
  return undefined;
};

/** 접수 응답에서 성공으로 볼 코드: 2000 정상 접수, 3000 이통사 접수, 4000 처리 완료. 나머지 2xxx(2230 잔액 부족 등)는 플랫폼 오류다(Solapi 상태 코드 표) */
const ACCEPTED_CODES: ReadonlySet<string> = new Set(['2000', '3000', '4000']);

/** 템플릿 변수의 키는 `#{이름}` 꼴이어야 치환된다. 우리 쪽 이름은 공연명처럼 괄호 없이 쓰고 보낼 때만 감싼다 */
const solapiVariablesOf = (vars: Readonly<Record<string, string>> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(vars ?? {}).map(([k, v]) => [/^#\{.+\}$/.test(k) ? k : `#{${k}}`, v]));

/**
 * 응답 2xx에서 실제 채널과 메시지 ID를 고른다. 성공은 messageList, 등록 실패는 failedMessageList에 온다(HTTP는 둘 다 200이다).
 * 실패 코드만 있으면 영구 실패로 던진다
 */
function resultOf(parsed: unknown, requested: SmsMessage, templateRejectCodes: ReadonlySet<string> | undefined): SmsSendResult {
  const fallbackChannel = requested.kind ? 'ALIMTALK' : smsChannelOf(requested.body);
  if (parsed === null || typeof parsed !== 'object') return { channel: fallbackChannel };
  const body = parsed as { messageId?: unknown; messageList?: unknown; failedMessageList?: unknown };
  let rows: SolapiResponseRow[] = [];
  if (Array.isArray(body.messageList)) rows = body.messageList as SolapiResponseRow[];
  else if (typeof body.messageId === 'string') rows = [{ messageId: body.messageId, statusCode: '4000', type: requested.kind ? 'ATA' : smsChannelOf(requested.body) }];
  const failed = Array.isArray(body.failedMessageList) ? (body.failedMessageList as SolapiResponseRow[]).filter((r) => r !== null && typeof r === 'object') : [];
  // 한 요청에 메시지는 하나다. 실패 목록에 있으면 발송되지 않았다. 그 줄의 코드로 실패를 가른다
  if (failed.length > 0) rows = failed.map((r) => ({ ...r, statusCode: r.statusCode ?? 'unknown' }));
  if (rows.length === 0) return { channel: fallbackChannel };

  const successful = rows.filter((r) => r.statusCode === undefined || ACCEPTED_CODES.has(String(r.statusCode)));
  if (successful.length === 0) {
    const code = String(rows[0]?.statusCode ?? '');
    // 표에 있는 코드만 템플릿 반려다. 모르는 코드는 어느 쪽으로도 세지 않는다(실제 표는 T4가 채운다)
    if (templateRejectCodes?.has(code)) throw new SmsTransportError('PERMANENT', `solapi-message-failed:${code}`, 200, undefined, undefined, 'template');
    // 잔액 부족은 보내지 않은 것이 확실하고 충전하면 풀린다. 쓸모 기한 안에서 다시 보낸다(notify §10)
    if (SOLAPI_BALANCE_CODES.has(code)) throw new SmsTransportError('RETRYABLE', `solapi-message-failed:${code}`, 200, undefined, undefined, 'balance');
    throw new SmsTransportError('PERMANENT', `solapi-message-failed:${code}`, 200);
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
    if (this.#limiter && !this.#limiter.take()) throw new SmsLocalRateLimited();
    const template = await this.#templateOf(input);
    const templateId = template?.templateId;
    const to = this.#recipientOf(input);
    if (templateId) await this.#assertOwnLinks(templateId);
    const message = this.#messageOf(input, to, templateId);
    const authorization = this.#authorization();
    try {
      const res = await this.o.fetch(this.o.endpoint ?? DEFAULT_ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization,
        },
        body: JSON.stringify({ messages: [message], showMessageList: true } satisfies SolapiBody),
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
      return { ...resultOf(parsed, input, this.o.templateRejectCodes), ...(template?.version ? { templateVersion: template.version } : {}) };
    } catch (e) {
      const err = e instanceof SmsTransportError ? e : new SmsTransportError(noResponseKindOf(e), e instanceof Error ? e.message : 'transport-error');
      const message = redactProviderText(err.message, [this.o.apiSecret, this.o.apiKey]);
      this.o.log?.({ provider: 'solapi', status: err.status, error: message });
      throw new SmsTransportError(err.kind, message, err.status, err.retryAfterMs, err.reason, err.providerReject);
    }
  }

  /** 알림톡이면 쓸 템플릿, 문자면 undefined. 알림톡인데 쓸 템플릿이 없으면 던진다 */
  async #templateOf(input: SmsMessage): Promise<ChosenAlimtalkTemplate | undefined> {
    if (!input.kind || !this.o.alimtalk) return undefined;
    const template = await this.#chooseTemplate(this.o.alimtalk, input.kind, input);
    if (!template) throw new SmsTransportError('PERMANENT', `template-missing: ${input.kind}`, 400, undefined, 'template-missing');
    return template;
  }

  async #chooseTemplate({ chooser, templates }: SolapiAlimtalkOptions, kind: string, input: SmsMessage): Promise<ChosenAlimtalkTemplate | undefined> {
    if (chooser) {
      return chooser.choose({
        kind,
        // 알림톡 문안은 한국어뿐이다(notify §4.12.2 C7)
        locale: input.locale ?? 'ko',
        ...(input.templateVersion ? { codeVersion: input.templateVersion } : {}),
        ...(input.queuedAtMs !== undefined ? { queuedAtMs: input.queuedAtMs } : {}),
      });
    }
    const templateId = solapiTemplateIdOf(templates, kind, input.locale, input.templateVersion);
    return templateId ? { templateId } : undefined;
  }

  #recipientOf(input: SmsMessage): string {
    const to = domesticPhoneOf(input.to);
    if (!to) throw new SmsTransportError('PERMANENT', 'foreign-or-invalid-phone', 400);
    if (this.o.testAllowlist && !this.o.testAllowlist.phones.has(to)) {
      throw new SmsTransportError('PERMANENT', 'test-recipient-not-allowed', 400);
    }
    return to;
  }

  /** 템플릿의 주소가 모두 우리 팬 웹이 아니면 보내지 않는다(ADR-0553) */
  async #assertOwnLinks(templateId: string): Promise<void> {
    if (!this.o.templateLinks) return;
    const ours = await this.o.templateLinks.allOurs(templateId).catch(() => {
      throw new SmsTransportError('RETRYABLE', 'template-link-check-failed');
    });
    if (ours) return;
    this.o.log?.({ level: 'error', kind: 'notify-template-link-foreign', provider: 'solapi', templateId });
    throw new SmsTransportError('PERMANENT', 'template-link-foreign');
  }

  #messageOf(input: SmsMessage, to: string, templateId: string | undefined): SolapiMessage {
    return {
      to,
      from: this.o.senderNumber,
      country: '82',
      ...(templateId && this.o.alimtalk
        ? {
            // text를 넣지 않는다. 문자로 대체되면 Solapi가 템플릿 내용과 버튼 이름·주소를 문자로 옮겨 보낸다
            kakaoOptions: {
              pfId: this.o.alimtalk.pfId,
              templateId,
              variables: solapiVariablesOf(input.templateVariables),
              // F-06-9: 같은 요청에서 문자로 대체한다. 둘 다 보내지 않는다(notify §4.8)
              disableSms: input.allowSmsFallback === false,
            },
          }
        : { text: input.body }),
    };
  }

  /** 요청마다 새 시각·salt로 만든 HMAC 인증 머리 값 */
  #authorization(): string {
    const nowMs = this.o.clock?.() ?? Date.now();
    const date = new Date(nowMs).toISOString();
    const salt = randomBytes(16).toString('hex');
    const signature = createHmac('sha256', this.o.apiSecret).update(`${date}${salt}`, 'utf8').digest('hex');
    return `HMAC-SHA256 apiKey=${this.o.apiKey}, date=${date}, salt=${salt}, signature=${signature}`;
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
