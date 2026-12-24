// F-06-11 SCR-073 알림 템플릿 제공자 유스케이스(ADR-0391 결정 5, notify §4.12.3).
// 등록 → 검수 요청을 나눠 보내고, 등록만 되고 검수 요청이 실패하면 PENDING으로 둔다(등록을 다시 하지 않는다).
// 10초 [가정] 안에 답이 없으면 UNKNOWN으로 두고, 같은 이름·본문으로 목록을 조회해 찾은 판을 입양한다.
// 같은 request_id는 10분 [가정] 동안 같은 결과를 돌려준다(gRPC 투명 재시도가 등록을 두 번 하지 않게).
// 본문 원문·개인정보는 로그에 남기지 않고 contentSha256·판 키·상태만 남긴다.
import {
  inspectionCommentOf,
  SolapiTemplateTransportError,
  TemplateProviderUnavailableError,
  type SolapiTemplateRecord,
  type SolapiTemplateTransport,
  type SubmitTemplateInput,
  type SubmitTemplateResult,
  type TemplateStatusInput,
  type TemplateStatusResult,
} from '../domain/template-submission.js';

/** 같은 request_id 결과를 기억하는 시간 [가정] */
export const TEMPLATE_IDEMPOTENCY_TTL_MS = 10 * 60 * 1_000;
const IDEMPOTENCY_MAX = 1_000;

export interface NotificationTemplateSubmissionsDeps {
  readonly transport: SolapiTemplateTransport;
  /** 시험은 고정 시계를 넣는다 */
  readonly clock?: { now(): number };
  readonly log?: (line: Record<string, unknown>) => void;
  readonly idempotencyTtlMs?: number;
}

export class NotificationTemplateSubmissions {
  readonly #recent = new Map<string, { at: number; result: SubmitTemplateResult }>();
  readonly #ttlMs: number;

  constructor(private readonly o: NotificationTemplateSubmissionsDeps) {
    this.#ttlMs = o.idempotencyTtlMs ?? TEMPLATE_IDEMPOTENCY_TTL_MS;
  }

  async submit(input: SubmitTemplateInput): Promise<SubmitTemplateResult> {
    const now = this.#now();
    if (input.requestId !== '') {
      const cached = this.#recent.get(input.requestId);
      if (cached && now - cached.at < this.#ttlMs) {
        this.#log({ stage: 'replay', requestId: input.requestId, templateCode: input.templateCode, providerStatus: cached.result.providerStatus });
        return cached.result;
      }
    }
    const result = await this.#submit(input);
    if (input.requestId !== '') this.#remember(input.requestId, result, now);
    return result;
  }

  async status(input: TemplateStatusInput): Promise<TemplateStatusResult> {
    const known = input.providerTemplateId?.trim() ?? '';
    if (known !== '') {
      const record = await this.o.transport.get(known);
      return this.#statusOf(record);
    }
    const adopted = await this.#findAdoptable({ templateCode: input.templateCode, channelId: input.channelId, content: input.content, categoryCode: null });
    if (!adopted) {
      this.#log({ stage: 'status', requestId: input.requestId, templateCode: input.templateCode, providerStatus: 'UNKNOWN', reason: 'not-found' });
      return { providerTemplateId: null, providerStatus: 'UNKNOWN', comments: null };
    }
    this.#log({ stage: 'adopt', requestId: input.requestId, templateCode: input.templateCode, providerTemplateId: adopted.templateId });
    return this.#statusOf(adopted);
  }

  async #submit(input: SubmitTemplateInput): Promise<SubmitTemplateResult> {
    const known = input.providerTemplateId?.trim() ?? '';
    if (known !== '') {
      // 이미 등록된 판이다. 등록을 다시 하지 않고 검수 요청만 다시 한다
      const result = await this.#inspect(known, input);
      this.#log({ stage: 'inspect-retry', requestId: input.requestId, templateCode: input.templateCode, providerTemplateId: known, providerStatus: result.providerStatus });
      return result;
    }

    let registered: SolapiTemplateRecord;
    try {
      registered = await this.o.transport.register(input);
    } catch (e) {
      return this.#registrationFailure(input, e);
    }

    this.#log({ stage: 'register', requestId: input.requestId, templateCode: input.templateCode, providerTemplateId: registered.templateId, providerStatus: registered.status, contentSha256: input.contentSha256 });
    if (registered.status === 'PENDING' || registered.status === 'UNKNOWN') {
      return this.#inspect(registered.templateId, input);
    }
    return { providerTemplateId: registered.templateId, providerStatus: registered.status, comments: registered.comments, inspectionRequested: false };
  }

  /** 검수 요청. 실패해도 등록은 됐으므로 PENDING과 ID를 남기고 다음 호출에 다시 보낸다 */
  async #inspect(templateId: string, input: SubmitTemplateInput): Promise<SubmitTemplateResult> {
    try {
      const inspected = await this.o.transport.inspect(templateId, inspectionCommentOf(input.content));
      this.#log({ stage: 'inspect', requestId: input.requestId, templateCode: input.templateCode, providerTemplateId: templateId, providerStatus: inspected.status });
      return { providerTemplateId: templateId, providerStatus: inspected.status, comments: inspected.comments, inspectionRequested: true };
    } catch (e) {
      const current = await this.#safeGet(templateId);
      const kind = e instanceof SolapiTemplateTransportError ? e.kind : 'UNKNOWN';
      this.#log({ stage: 'inspect-failed', requestId: input.requestId, templateCode: input.templateCode, providerTemplateId: templateId, failure: kind, providerStatus: current?.status ?? 'PENDING' });
      return {
        providerTemplateId: templateId,
        providerStatus: current?.status ?? 'PENDING',
        comments: current?.comments ?? null,
        inspectionRequested: false,
      };
    }
  }

  async #registrationFailure(input: SubmitTemplateInput, e: unknown): Promise<SubmitTemplateResult> {
    const err = e instanceof SolapiTemplateTransportError ? e : new SolapiTemplateTransportError('UNKNOWN', null, e instanceof Error ? e.message : 'transport-error');
    if (err.kind === 'UNAVAILABLE') {
      this.#log({ stage: 'register-unavailable', requestId: input.requestId, templateCode: input.templateCode, failure: err.kind });
      throw new TemplateProviderUnavailableError(err);
    }
    if (err.kind === 'RETRYABLE' || err.kind === 'UNKNOWN') {
      this.#log({ stage: 'register-unknown', requestId: input.requestId, templateCode: input.templateCode, failure: err.kind });
      return { providerTemplateId: null, providerStatus: 'UNKNOWN', comments: null, inspectionRequested: false };
    }
    // 400·409: 같은 이름·본문의 판이 이미 있으면 입양한다(제공자는 name 중복을 허용한다)
    const adopted = await this.#adoptQuietly({ templateCode: input.templateCode, channelId: input.channelId, content: input.content, categoryCode: input.categoryCode });
    if (adopted) {
      this.#log({ stage: 'adopt', requestId: input.requestId, templateCode: input.templateCode, providerTemplateId: adopted.templateId, failure: err.kind });
      return this.#inspect(adopted.templateId, input);
    }
    this.#log({ stage: 'register-rejected', requestId: input.requestId, templateCode: input.templateCode, failure: err.kind, status: err.status });
    return { providerTemplateId: null, providerStatus: 'REJECTED', comments: err.message, inspectionRequested: false };
  }

  async #statusOf(record: SolapiTemplateRecord): Promise<TemplateStatusResult> {
    if (record.status !== 'PENDING') {
      return { providerTemplateId: record.templateId, providerStatus: record.status, comments: record.comments };
    }
    // 등록만 되고 검수 요청 전(PENDING)이면 검수 요청만 다시 보낸다
    try {
      const inspected = await this.o.transport.inspect(record.templateId, inspectionCommentOf(record.content));
      return { providerTemplateId: record.templateId, providerStatus: inspected.status, comments: inspected.comments };
    } catch {
      return { providerTemplateId: record.templateId, providerStatus: 'PENDING', comments: record.comments };
    }
  }

  async #findAdoptable(o: { templateCode: string; channelId: string; content: string; categoryCode: string | null }): Promise<SolapiTemplateRecord | undefined> {
    const rows = await this.o.transport.findByName(o.channelId, o.templateCode);
    const content = normalizeBody(o.content);
    const matches = rows.filter(
      (r) =>
        normalizeBody(r.content) === content &&
        (r.channelId === null || r.channelId === o.channelId) &&
        (o.categoryCode === null || o.categoryCode === '' || r.categoryCode === null || r.categoryCode === o.categoryCode),
    );
    matches.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
    return matches[0];
  }

  async #adoptQuietly(o: { templateCode: string; channelId: string; content: string; categoryCode: string | null }): Promise<SolapiTemplateRecord | undefined> {
    try {
      return await this.#findAdoptable(o);
    } catch {
      return undefined;
    }
  }

  async #safeGet(templateId: string): Promise<SolapiTemplateRecord | undefined> {
    try {
      return await this.o.transport.get(templateId);
    } catch {
      return undefined;
    }
  }

  #remember(requestId: string, result: SubmitTemplateResult, now: number): void {
    if (this.#recent.size >= IDEMPOTENCY_MAX) {
      const oldest = this.#recent.keys().next().value;
      if (oldest !== undefined) this.#recent.delete(oldest);
    }
    this.#recent.set(requestId, { at: now, result });
  }

  #now(): number {
    return this.o.clock?.now() ?? Date.now();
  }

  #log(line: Record<string, unknown>): void {
    const write = this.o.log ?? ((value: Record<string, unknown>) => console.log(JSON.stringify({ level: 'info', ...value })));
    write({ kind: 'notify-template-provider', ...line });
  }
}

/** 제공자가 돌려준 본문과 우리 스냅숏을 견줄 때 줄바꿈·끝 공백만 맞춘다 */
function normalizeBody(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim();
}
