// F-06-11 SCR-073 Solapi v2 알림톡 템플릿 등록·검수 요청·상태 조회 어댑터(ADR-0391 결정 5, notify §4.12.3·§18).
// 실제 호출은 자격 증명이 있을 때만 조립하고(없으면 가짜·닫힌 대역), 시험은 지역 HTTP 서버를 가리킨다.
// 운영 주소는 https://api.solapi.com으로 고정한다(PEAKET_SOLAPI_BASE_URL은 local·ci·demo에서만 읽는다).
// 본문 원문은 로그에 남기지 않고 contentSha256만 쓴다.
import { createHmac, randomBytes } from 'node:crypto';
import {
  commentsTextOf,
  SolapiTemplateTransportError,
  templateProviderStatusOf,
  type SolapiTemplateRecord,
  type SolapiTemplateTransport as SolapiTemplateTransportPort,
  type SubmitTemplateInput,
  type TemplateProviderStatus,
} from '../domain/template-submission.js';
import { isOwnLink, linksIn } from '../domain/notice-links.js';
import { redactProviderText } from './redact.js';

export interface SolapiTemplateResult {
  status: number;
  headers?: Record<string, string>;
  text(): Promise<string>;
}
export interface SolapiTemplateFetch {
  (url: string, init: { method: 'GET' | 'POST' | 'PUT'; headers: Record<string, string>; body?: string }): Promise<SolapiTemplateResult>;
}

export interface SolapiTemplateTransportOptions {
  readonly apiKey: string;
  readonly apiSecret: string;
  /** 설정한 카카오 채널 ID. 요청의 channelId와 다르면 등록을 거절한다(장부·설정 어긋남을 빨리 찾는다) */
  readonly channelId?: string;
  /** local·ci·demo 시험용. 운영에서는 무시한다 */
  readonly baseUrl?: string;
  /** 팬 웹 출처(PEAKET_PUBLIC_ORIGIN). 템플릿의 주소는 모두 이 출처여야 한다 */
  readonly publicOrigin?: string;
  readonly fetch: SolapiTemplateFetch;
  readonly clock?: () => number;
  readonly log?: (line: Record<string, unknown>) => void;
}

/** 운영 기본 주소. 경로는 요청마다 붙인다 */
export const SOLAPI_TEMPLATE_DEFAULT_BASE_URL = 'https://api.solapi.com';

const baseOf = (o: SolapiTemplateTransportOptions): string => (o.baseUrl ?? SOLAPI_TEMPLATE_DEFAULT_BASE_URL).replace(/\/+$/, '');

const recordOf = (row: unknown): SolapiTemplateRecord | undefined => {
  if (row === null || typeof row !== 'object') return undefined;
  const r = row as Record<string, unknown>;
  const id = typeof r.templateId === 'string' ? r.templateId.trim() : '';
  if (id === '') return undefined;
  const created = typeof r.dateCreated === 'string' ? Date.parse(r.dateCreated) : Number.NaN;
  const deleted = r.isDeleted === true;
  const dormant = r.dormant === true || r.isDormant === true;
  const status: TemplateProviderStatus = deleted ? 'DELETED' : dormant ? 'SUSPENDED' : templateProviderStatusOf(r.status);
  return {
    templateId: id,
    name: typeof r.name === 'string' ? r.name : '',
    channelId: typeof r.channelId === 'string' ? r.channelId : null,
    content: typeof r.content === 'string' ? r.content : '',
    categoryCode: typeof r.categoryCode === 'string' ? r.categoryCode : null,
    status,
    comments: commentsTextOf(r.comments),
    createdAtMs: Number.isFinite(created) ? created : null,
    links: [...linksIn(typeof r.content === 'string' ? r.content : ''), ...buttonLinksOf(r.buttons)],
  };
};

/** 응답 버튼의 주소(웹·앱 링크 네 칸) */
function buttonLinksOf(buttons: unknown): string[] {
  if (!Array.isArray(buttons)) return [];
  return buttons.flatMap((b: unknown) => {
    const o = (b ?? {}) as Record<string, unknown>;
    return [o.linkMo, o.linkPc, o.linkAnd, o.linkIos].filter((v): v is string => typeof v === 'string' && v !== '');
  });
}

const failureKindOf = (status: number): 'UNAVAILABLE' | 'RETRYABLE' | 'UNKNOWN' | 'PERMANENT' => {
  if (status === 400 || status === 409) return 'PERMANENT';
  if (status === 401 || status === 403 || status === 404) return 'UNAVAILABLE';
  if (status === 429 || status >= 500) return 'RETRYABLE';
  return 'UNKNOWN';
};

/** Solapi 오류 본문에서 사람이 읽을 글만 꺼낸다. 비밀·머리는 지운다 */
const errorMessageOf = (raw: string, o: SolapiTemplateTransportOptions): string => {
  let message = raw.trim();
  try {
    const parsed = JSON.parse(raw) as { errorMessage?: unknown; message?: unknown };
    const found = typeof parsed.errorMessage === 'string' ? parsed.errorMessage : typeof parsed.message === 'string' ? parsed.message : '';
    if (found !== '') message = found;
  } catch {
    // JSON이 아니면 본문 앞부분만 쓴다
  }
  return redactProviderText(message.slice(0, 500), [o.apiSecret, o.apiKey]);
};

/** 본문을 읽고 2xx가 아니면 실패로 바꾼다. 404는 부르는 쪽이 정한다(get은 DELETED) */
async function readJson(res: SolapiTemplateResult, o: SolapiTemplateTransportOptions, what: string): Promise<Record<string, unknown>> {
  const raw = await res.text();
  if (res.status < 200 || res.status >= 300) {
    throw new SolapiTemplateTransportError(failureKindOf(res.status), res.status, `${what}: ${errorMessageOf(raw, o)}`);
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed !== null && typeof parsed === 'object') return parsed as Record<string, unknown>;
  } catch {
    // 아래에서 UNKNOWN으로 닫는다
  }
  throw new SolapiTemplateTransportError('UNKNOWN', res.status, `${what}: invalid-json`);
}

export class SolapiTemplateHttpTransport implements SolapiTemplateTransportPort {
  constructor(private readonly o: SolapiTemplateTransportOptions) {
    if (o.apiKey.trim() === '' || o.apiSecret.trim() === '') throw new Error('Solapi 템플릿 API 자격 증명이 비었습니다');
  }

  async register(input: SubmitTemplateInput): Promise<SolapiTemplateRecord> {
    if (this.o.channelId !== undefined && this.o.channelId !== input.channelId) {
      throw new SolapiTemplateTransportError('PERMANENT', null, 'register: channel-mismatch');
    }
    // 승인 뒤에는 고칠 수 없어 우리 팬 웹 주소가 아니면 등록하지 않는다(ADR-0553). 흉내 서버(baseUrl)가 아닌 실제 제공자에만 건다.
    // 대개 설정(PEAKET_PUBLIC_ORIGIN)이 빠졌거나 두 서비스가 어긋난 것이라 장부를 반려로 바꾸지 않고 503으로 닫는다
    const links = [...linksIn(input.content), ...input.buttons.flatMap((b) => [b.linkMo, ...(b.linkPc === '' ? [] : [b.linkPc])])];
    if (this.o.baseUrl === undefined && !links.every((link) => isOwnLink(link, this.o.publicOrigin))) {
      throw new SolapiTemplateTransportError('UNAVAILABLE', null, 'register: link-not-ours');
    }
    const body: Record<string, unknown> = {
      channelId: input.channelId,
      name: input.templateCode,
      content: input.content,
      categoryCode: input.categoryCode,
      messageType: input.messageType,
      emphasizeType: input.emphasizeType,
      securityFlag: input.securityFlag,
    };
    if (input.buttons.length > 0) {
      body.buttons = input.buttons.map((b) => ({ buttonType: b.type, buttonName: b.name, linkMo: b.linkMo, linkPc: b.linkPc }));
    }
    const row = await this.#request('POST', '/kakao/v2/templates', body, 'register');
    const record = recordOf(row);
    if (!record) throw new SolapiTemplateTransportError('UNKNOWN', 200, 'register: templateId 없음');
    return record;
  }

  async inspect(templateId: string, comment?: string): Promise<SolapiTemplateRecord> {
    const row = await this.#request('PUT', `/kakao/v2/templates/${encodeURIComponent(templateId)}/inspection`, comment === undefined ? {} : { comment }, 'inspect');
    const record = recordOf(row);
    if (!record) throw new SolapiTemplateTransportError('UNKNOWN', 200, 'inspect: templateId 없음');
    return record;
  }

  async get(templateId: string): Promise<SolapiTemplateRecord> {
    let res: SolapiTemplateResult;
    try {
      res = await this.#fetch('GET', `/kakao/v2/templates/${encodeURIComponent(templateId)}`, undefined);
    } catch (e) {
      throw this.#networkError('get', e);
    }
    if (res.status === 404) {
      // 지운 판은 GET이 404다. 부르는 쪽이 DELETED로 옮긴다
      return { templateId, name: '', channelId: null, content: '', categoryCode: null, status: 'DELETED', comments: null, createdAtMs: null };
    }
    const raw = await res.text();
    if (res.status < 200 || res.status >= 300) throw new SolapiTemplateTransportError(failureKindOf(res.status), res.status, `get: ${errorMessageOf(raw, this.o)}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new SolapiTemplateTransportError('UNKNOWN', res.status, 'get: invalid-json');
    }
    const record = recordOf(parsed);
    if (!record) throw new SolapiTemplateTransportError('UNKNOWN', res.status, 'get: templateId 없음');
    return record;
  }

  async findByName(channelId: string, name: string): Promise<readonly SolapiTemplateRecord[]> {
    const query = new URLSearchParams({ channelId, name, limit: '20' });
    const row = await this.#request('GET', `/kakao/v2/templates/?${query.toString()}`, undefined, 'list');
    const list = Array.isArray(row.templateList) ? row.templateList : [];
    return list.flatMap((item) => {
      const record = recordOf(item);
      return record ? [record] : [];
    });
  }

  async #request(method: 'GET' | 'POST' | 'PUT', path: string, body: Record<string, unknown> | undefined, what: string): Promise<Record<string, unknown>> {
    let res: SolapiTemplateResult;
    try {
      res = await this.#fetch(method, path, body === undefined ? undefined : JSON.stringify(body));
    } catch (e) {
      throw this.#networkError(what, e);
    }
    return readJson(res, this.o, what);
  }

  async #fetch(method: 'GET' | 'POST' | 'PUT', path: string, body: string | undefined): Promise<SolapiTemplateResult> {
    const nowMs = this.o.clock?.() ?? Date.now();
    const date = new Date(nowMs).toISOString();
    const salt = randomBytes(16).toString('hex');
    const signature = createHmac('sha256', this.o.apiSecret).update(`${date}${salt}`, 'utf8').digest('hex');
    const headers: Record<string, string> = {
      authorization: `HMAC-SHA256 apiKey=${this.o.apiKey}, date=${date}, salt=${salt}, signature=${signature}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    };
    return this.o.fetch(`${baseOf(this.o)}${path}`, { method, headers, ...(body === undefined ? {} : { body }) });
  }

  #networkError(what: string, e: unknown): SolapiTemplateTransportError {
    const message = redactProviderText(e instanceof Error ? e.message : 'transport-error', [this.o.apiSecret, this.o.apiKey]);
    return new SolapiTemplateTransportError('UNKNOWN', null, `${what}: ${message}`);
  }
}

/** 자격 증명이 없을 때 local·ci·demo에서 쓰는 흉내. 실제 제공자에 아무것도 보내지 않는다 */
export class FakeSolapiTemplateTransport implements SolapiTemplateTransportPort {
  readonly #records = new Map<string, SolapiTemplateRecord>();

  async register(input: SubmitTemplateInput): Promise<SolapiTemplateRecord> {
    const templateId = `FAKE-${input.templateCode}`;
    const record: SolapiTemplateRecord = {
      templateId,
      name: input.templateCode,
      channelId: input.channelId,
      content: input.content,
      categoryCode: input.categoryCode,
      status: 'PENDING',
      comments: null,
      createdAtMs: Date.now(),
    };
    this.#records.set(templateId, record);
    return record;
  }

  async inspect(templateId: string): Promise<SolapiTemplateRecord> {
    const current = this.#records.get(templateId);
    if (!current) return { templateId, name: '', channelId: null, content: '', categoryCode: null, status: 'INSPECTING', comments: null, createdAtMs: null };
    const next: SolapiTemplateRecord = { ...current, status: 'INSPECTING' };
    this.#records.set(templateId, next);
    return next;
  }

  async get(templateId: string): Promise<SolapiTemplateRecord> {
    return this.#records.get(templateId) ?? { templateId, name: '', channelId: null, content: '', categoryCode: null, status: 'DELETED', comments: null, createdAtMs: null };
  }

  async findByName(channelId: string, name: string): Promise<readonly SolapiTemplateRecord[]> {
    return [...this.#records.values()].filter((r) => r.name === name && (r.channelId === null || r.channelId === channelId));
  }
}

/** 설정이 없거나 운영에서 자격 증명이 빠졌을 때. ops-svc에 503으로 닫는다(가짜로 심사 결과를 만들지 않는다) */
export class UnavailableSolapiTemplateTransport implements SolapiTemplateTransportPort {
  async register(): Promise<SolapiTemplateRecord> {
    throw new SolapiTemplateTransportError('UNAVAILABLE', null, 'solapi-template-not-configured');
  }

  async inspect(): Promise<SolapiTemplateRecord> {
    throw new SolapiTemplateTransportError('UNAVAILABLE', null, 'solapi-template-not-configured');
  }

  async get(): Promise<SolapiTemplateRecord> {
    throw new SolapiTemplateTransportError('UNAVAILABLE', null, 'solapi-template-not-configured');
  }

  async findByName(): Promise<readonly SolapiTemplateRecord[]> {
    throw new SolapiTemplateTransportError('UNAVAILABLE', null, 'solapi-template-not-configured');
  }
}
