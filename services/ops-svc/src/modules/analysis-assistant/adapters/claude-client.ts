// Claude Messages API(조회 SQL 작성, ADR-0669 결정 7·10). 요청 모양은 2026-12-31에 공식 문서로 확인했다:
// https://platform.claude.com/docs/en/build-with-claude/structured-outputs/raw-json-schema, /schema-rules, 오류 표.
// - Opus 5.6은 생각을 끌 수 없고 부를 도구를 지정하면 400이다. 답 자체를 JSON 스키마에 맞추는 output_config.format을 쓴다.
// - temperature는 어느 모델도 받지 않는다(API 판 2026-10-21). effort는 요청마다 적는다.
// - 공식 SDK 대신 저장소의 외부 호출 클라이언트로 부른다(ADR-0716). 저절로 다시 부르지 않고, 거절되면 다른 모델이 잇는 fallbacks도 켜지 않는다.
import type { AiClient, AiFailure, AiReply, AiRequest } from '../domain/ports.js';
import type { TokenUse } from '../domain/spend.js';
import { callProvider, countOf, failed, jsonOf, listOf, objectOf, providerClient, type AiProviderOptions, type JsonObject } from './ai-http.js';

export const CLAUDE_URL = 'https://api.anthropic.com';
export const CLAUDE_MODEL = 'claude-opus-5-6';
export const CLAUDE_API_VERSION = '2026-10-21';
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];
/** 생각까지 합친 길이 */
const MAX_TOKENS = 8_000;
/** 429 가운데 기다려도 풀리지 않는 것: 등급의 한 달 한도 */
const SPEND_LIMIT = 'enforced_spend_limit_reached';

/** 400은 콘솔에서 건 사용 한도이거나 우리가 보낸 모양이 틀린 것이다. 둘 다 다시 불러도 같고 사람이 고친다 */
function failureOf(status: number, body: JsonObject): AiFailure {
  const { error_code: code } = objectOf(objectOf(body.error).details);
  if (status === 429) return code === SPEND_LIMIT ? 'ACCOUNT' : 'BUSY';
  return status >= 500 ? 'BUSY' : 'ACCOUNT';
}

function tokensOf(body: JsonObject): TokenUse {
  const usage = objectOf(body.usage);
  return { input: countOf(usage.input_tokens), cachedInput: countOf(usage.cache_read_input_tokens), cacheWrite: countOf(usage.cache_creation_input_tokens), output: countOf(usage.output_tokens) };
}

/** stop_reason이 end_turn일 때만 답을 읽는다. 그 밖에는 잘렸거나 형식에 맞지 않는 글이 온다 */
function read(body: JsonObject, format: string): AiReply {
  const tokens = tokensOf(body);
  if (body.stop_reason === 'refusal') return failed('REFUSED', tokens);
  if (body.stop_reason !== 'end_turn') return failed('UNUSABLE', tokens);
  const text = listOf(body.content).findLast((block) => block.type === 'text')?.text;
  const value = typeof text === 'string' ? jsonOf(text) : undefined;
  return value === undefined ? failed('UNUSABLE', tokens) : { ok: true, format, value, tokens };
}

export class ClaudeClient implements AiClient {
  readonly model: string;
  readonly #client;

  constructor(private readonly o: AiProviderOptions & { readonly effort: Effort }) {
    this.model = o.model;
    this.#client = providerClient('anthropic', o);
  }

  ask(request: AiRequest): Promise<AiReply> {
    const [format] = request.formats;
    if (!format || request.formats.length !== 1) throw new TypeError('Claude에는 답의 모양을 하나만 준다');
    return callProvider(request, {
      client: this.#client,
      path: '/v1/messages',
      headers: { 'x-api-key': this.o.apiKey, 'anthropic-version': CLAUDE_API_VERSION },
      body: {
        model: this.model,
        max_tokens: MAX_TOKENS,
        // 앞부분의 끝에 캐시 표시를 단다. 5분 안에 다시 부르면 싼 값으로 읽는다
        system: [{ type: 'text', text: request.rules, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: request.message }],
        output_config: { effort: this.o.effort, format: { type: 'json_schema', schema: format.schema } },
      },
      failureOf,
      read: (body) => read(body, format.name),
    });
  }
}
