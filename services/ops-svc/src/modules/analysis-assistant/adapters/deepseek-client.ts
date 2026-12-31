// DeepSeek 채팅 API(지표 고르기와 답변 모양, ADR-0669 결정 7·10). 요청 모양은 2026-12-31에 공식 문서로 확인했다:
// https://api-docs.deepseek.com/guides/tool_calls (strict는 시험판 주소 /beta), /api/create-chat-completion, /guides/thinking_mode.
// 생각 모드는 기본으로 켜져 있고, 켜진 채 tool_choice를 지정하면 400이라 끈다. user_id는 보내지 않는다.
import type { AiClient, AiFailure, AiReply, AiRequest } from '../domain/ports.js';
import type { TokenUse } from '../domain/spend.js';
import { callProvider, countOf, failed, jsonOf, listOf, objectOf, providerClient, type AiProviderOptions, type JsonObject } from './ai-http.js';

export const DEEPSEEK_URL = 'https://api.deepseek.com/beta';
export const DEEPSEEK_MODEL = 'deepseek-flash';
const MAX_TOKENS = 2_000;

/** 401 키, 402 잔액. 400과 422는 우리가 보낸 모양이 틀린 것이라 다시 불러도 같지만, 사람이 고칠 일이라 함께 알린다 */
const failureOf = (status: number): AiFailure => (status === 429 || status >= 500 ? 'BUSY' : 'ACCOUNT');

function tokensOf(body: JsonObject): TokenUse {
  const usage = objectOf(body.usage);
  const cachedInput = countOf(usage.prompt_cache_hit_tokens);
  return { input: Math.max(0, countOf(usage.prompt_tokens) - cachedInput), cachedInput, cacheWrite: 0, output: countOf(usage.completion_tokens) };
}

function read(body: JsonObject): AiReply {
  const tokens = tokensOf(body);
  const [choice] = listOf(body.choices);
  if (choice?.finish_reason === 'content_filter') return failed('REFUSED', tokens);
  if (choice?.finish_reason === 'insufficient_system_resource') return failed('BUSY', tokens);
  if (choice?.finish_reason === 'length') return failed('UNUSABLE', tokens);
  const [call] = listOf(objectOf(choice?.message).tool_calls);
  const { name, arguments: written } = objectOf(call?.function);
  const value = typeof written === 'string' ? jsonOf(written) : undefined;
  return typeof name === 'string' && value !== undefined ? { ok: true, format: name, value, tokens } : failed('UNUSABLE', tokens);
}

export class DeepSeekClient implements AiClient {
  readonly model: string;
  readonly #client;

  constructor(private readonly o: AiProviderOptions) {
    this.model = o.model;
    this.#client = providerClient('deepseek', o);
  }

  ask(request: AiRequest): Promise<AiReply> {
    const [only] = request.formats;
    return callProvider(request, {
      client: this.#client,
      path: '/chat/completions',
      headers: { authorization: `Bearer ${this.o.apiKey}` },
      body: {
        model: this.model,
        messages: [
          { role: 'system', content: request.rules },
          { role: 'user', content: request.message },
        ],
        tools: request.formats.map(({ name, description, schema }) => ({ type: 'function', function: { name, description, strict: true, parameters: schema } })),
        tool_choice: request.formats.length === 1 ? { type: 'function', function: { name: only!.name } } : 'required',
        thinking: { type: 'disabled' },
        temperature: 0,
        max_tokens: MAX_TOKENS,
        stream: false,
      },
      failureOf,
      read,
    });
  }
}
