// F-06-11 SCR-073: 알림 템플릿 제공자 제출·상태 확인의 순수 타입(ADR-0391 결정 5, notify §4.12.3).
// 장부(notification_template)는 ops-svc가 쥐고, core-svc notify는 Solapi 키·HMAC·제공자 필드 옮기기만 맡는다.
// 본문 원문은 로그·이벤트에 남기지 않고 content_sha256만 남긴다.

/** 제공자 상태. Solapi 원값에 삭제·휴면을 더한다(notify §4.12.3) */
export const TEMPLATE_PROVIDER_STATUSES = ['PENDING', 'INSPECTING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DELETED', 'UNKNOWN'] as const;
export type TemplateProviderStatus = (typeof TEMPLATE_PROVIDER_STATUSES)[number];

/** ops-svc가 넘기는 판 버튼 스냅숏 */
export interface TemplateButtonInput {
  readonly type: string;
  readonly name: string;
  readonly linkMo: string;
  readonly linkPc: string;
}

export interface SubmitTemplateInput {
  /** ops-svc 감사 기록·멱등 키. 같은 값으로 다시 오면 등록을 되풀이하지 않는다 */
  readonly requestId: string;
  /** 제공자 name(장부의 판 키) */
  readonly templateCode: string;
  readonly channelId: string;
  readonly content: string;
  readonly categoryCode: string;
  readonly messageType: string;
  readonly emphasizeType: string;
  readonly securityFlag: boolean;
  readonly buttons: readonly TemplateButtonInput[];
  readonly contentSha256: string;
  /** 있으면 등록을 건너뛰고 검수 요청만 다시 한다 */
  readonly providerTemplateId?: string;
}

export interface SubmitTemplateResult {
  /** 결과를 모르면 null */
  readonly providerTemplateId: string | null;
  readonly providerStatus: TemplateProviderStatus;
  /** 반려 사유 자유 글. 승인·심사 중이면 null */
  readonly comments: string | null;
  readonly inspectionRequested: boolean;
}

export interface TemplateStatusInput {
  readonly requestId: string;
  /** 비면 이름·본문으로 목록을 찾아 입양한다 */
  readonly providerTemplateId?: string;
  readonly templateCode: string;
  readonly channelId: string;
  readonly content: string;
  readonly contentSha256: string;
}

export interface TemplateStatusResult {
  readonly providerTemplateId: string | null;
  readonly providerStatus: TemplateProviderStatus;
  readonly comments: string | null;
}

/** 제공자 한 판의 원값. 목록 입양에 본문·카테고리·생성 시각이 필요하다 */
export interface SolapiTemplateRecord {
  readonly templateId: string;
  readonly name: string;
  readonly channelId: string | null;
  readonly content: string;
  readonly categoryCode: string | null;
  readonly status: TemplateProviderStatus;
  readonly comments: string | null;
  readonly createdAtMs: number | null;
  /** 본문과 버튼에 든 주소. 문자로 바뀌면 발송사가 문자에 붙인다(ADR-0553) */
  readonly links?: readonly string[];
}

/** Solapi v2 템플릿 API. 실제 호출은 자격 증명이 있을 때만 조립하고, 시험은 지역 HTTP 서버를 쓴다 */
export interface SolapiTemplateTransport {
  /** POST /kakao/v2/templates. 실패는 SolapiTemplateTransportError로 바꾼다 */
  register(input: SubmitTemplateInput): Promise<SolapiTemplateRecord>;
  /** PUT /kakao/v2/templates/{templateId}/inspection */
  inspect(templateId: string, comment?: string): Promise<SolapiTemplateRecord>;
  /** GET /kakao/v2/templates/{templateId}. 404면 DELETED인 기록을 돌려준다 */
  get(templateId: string): Promise<SolapiTemplateRecord>;
  /** GET /kakao/v2/templates/?channelId&name. 같은 이름이 여럿일 수 있어 부르는 쪽이 본문으로 가른다 */
  findByName(channelId: string, name: string): Promise<readonly SolapiTemplateRecord[]>;
}

export type SolapiTemplateFailureKind =
  /** 설정 없음·401·403처럼 다시 불러도 안 되는 상태. ops-svc에 503으로 알린다 */
  | 'UNAVAILABLE'
  /** 429·5xx. 결과를 모르니 UNKNOWN으로 답한다 */
  | 'RETRYABLE'
  /** 네트워크·시간 초과·읽지 못한 응답. 결과를 모른다 */
  | 'UNKNOWN'
  /** 400·409처럼 제공자가 요청을 거절했다 */
  | 'PERMANENT';

export class SolapiTemplateTransportError extends Error {
  constructor(
    readonly kind: SolapiTemplateFailureKind,
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'SolapiTemplateTransportError';
  }
}

/** core-svc가 제공자를 쓸 수 없다(설정 없음·인증 실패). gRPC UNAVAILABLE로 옮긴다 */
export class TemplateProviderUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('알림 템플릿 제공자에 닿지 못했습니다', cause === undefined ? undefined : { cause });
    this.name = 'TemplateProviderUnavailableError';
  }
}

/** 제공자 응답의 자유 글 comments를 하나의 글로 합친다. 모양이 달라도 읽을 수 있는 것만 쓴다 */
export function commentsTextOf(raw: unknown, max = 1_000): string | null {
  const pieces: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === 'string') {
      const text = value.trim();
      if (text !== '') pieces.push(text);
      return;
    }
    if (value !== null && typeof value === 'object') {
      const content = (value as { content?: unknown }).content;
      if (typeof content === 'string') add(content);
    }
  };
  if (Array.isArray(raw)) for (const row of raw) add(row);
  else add(raw);
  if (pieces.length === 0) return null;
  return pieces.join('\n').slice(0, max);
}

/** 심사자에게 보일 변수 예시. 받는 사람에게는 가지 않는다. 새 변수를 쓰는 판을 더할 때 함께 더한다 */
const VARIABLE_EXAMPLES: Readonly<Record<string, string>> = { 공연명: '겨울 콘서트', 회차일시: '2026-12-24 19:30' };

/** 검수 요청에 붙일 의견. 카카오는 변수마다 예시 글이 없으면 고치라고 돌려준다(심사 가이드, notify §18). 본문에 변수가 없으면 undefined */
export function inspectionCommentOf(content: string): string | undefined {
  const names = [...new Set([...content.matchAll(/#\{([^{}]+)\}/g)].map((m) => m[1]!))];
  const examples = names.flatMap((name) => (VARIABLE_EXAMPLES[name] ? [`#{${name}} = ${VARIABLE_EXAMPLES[name]}`] : []));
  if (examples.length === 0) return undefined;
  return `예매한 고객에게 거래 내용을 알리는 정보성 메시지입니다. 변수 예시: ${examples.join(', ')}`;
}

/** 알려진 상태 글을 우리 상태로 옮긴다. 모르는 값은 UNKNOWN이다 */
export function templateProviderStatusOf(raw: unknown): TemplateProviderStatus {
  if (typeof raw !== 'string') return 'UNKNOWN';
  const value = raw.trim().toUpperCase();
  return (TEMPLATE_PROVIDER_STATUSES as readonly string[]).includes(value) ? (value as TemplateProviderStatus) : 'UNKNOWN';
}
