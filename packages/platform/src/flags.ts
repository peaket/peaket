// 릴리스 플래그 파일 모드 감싸개(docs/devops.md §5.4, ADR-0386 결정 5, BAS-060, F-09-2).
// - flagd 파일 모드 정의(JSON)를 프로세스 안에서 읽는다. 네트워크를 부르지 않는다.
// - 정의가 깨지거나 공급자 평가가 실패하면 코드 기본값(꺼짐)으로 동작한다.
// - 플래그마다 소유자·만료일·기본 꺼짐이 있어야 한다(검사기는 tools/ci/release-flags.mjs).
import { readFile } from 'node:fs/promises';

export interface FlagDefinition {
  state: 'ENABLED' | 'DISABLED';
  variants: { on: boolean; off: boolean };
  defaultVariant: 'off';
  metadata: { owner: string; expiresAt: string };
  targeting?: unknown;
}

export interface FlagDefinitions {
  flags: Record<string, FlagDefinition>;
}

export type FlagErrorCode = 'FLAG_METADATA_REQUIRED' | 'FLAG_DEFAULT_NOT_OFF' | 'FLAG_VARIANTS_INVALID';

export class FlagError extends Error {
  readonly code: FlagErrorCode;

  constructor(code: FlagErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'FlagError';
    this.code = code;
  }
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

/**
 * 파일 모드 정의(JSON)를 읽어 검사한다. flags가 없으면 빈 정의다.
 * 소유자·만료일이 없거나, 기본이 off가 아니거나, variants 모양이 틀리면 FlagError를 던진다(createReleaseFlags는 이를 잡아 모두 꺼짐으로 뜬다).
 */
export function parseFlagDefinitions(json: unknown): FlagDefinitions {
  const root = asRecord(json);
  const flags = asRecord(root?.flags);
  if (!flags) return { flags: {} };
  const parsed: Record<string, FlagDefinition> = {};
  for (const [name, raw] of Object.entries(flags)) {
    const flag = asRecord(raw);
    if (!flag) throw new FlagError('FLAG_VARIANTS_INVALID', `${name} 정의가 객체가 아니다`);
    const metadata = asRecord(flag.metadata);
    const owner = typeof metadata?.owner === 'string' ? metadata.owner.trim() : '';
    const expiresAt = typeof metadata?.expiresAt === 'string' ? metadata.expiresAt.trim() : '';
    if (!owner || !expiresAt) throw new FlagError('FLAG_METADATA_REQUIRED', `${name}에 metadata.owner·metadata.expiresAt이 필요하다`);
    if (flag.defaultVariant !== 'off') throw new FlagError('FLAG_DEFAULT_NOT_OFF', `${name}의 defaultVariant는 off여야 한다`);
    const variants = asRecord(flag.variants);
    if (variants?.on !== true || variants?.off !== false) {
      throw new FlagError('FLAG_VARIANTS_INVALID', `${name}의 variants는 {on:true, off:false}여야 한다`);
    }
    parsed[name] = {
      state: flag.state === 'DISABLED' ? 'DISABLED' : 'ENABLED',
      variants: { on: true, off: false },
      defaultVariant: 'off',
      metadata: { owner, expiresAt },
      targeting: flag.targeting,
    };
  }
  return { flags: parsed };
}

export interface ReleaseFlagsContext {
  targetingKey?: string;
  account?: string;
}

/**
 * OpenFeature Provider와 같은 모양의 작은 계약(docs/devops.md §5.4, ADR-0386 결정 5, F-09-2 계획 §3.2).
 * v1은 SDK를 들이지 않고 이 모양만 고정한다. 공급자가 던지면 꺼짐이고, 호출해도 네트워크를 부르지 않는다.
 */
export interface ReleaseFlagsProvider {
  resolveBooleanEvaluation(
    flagKey: string,
    defaultValue: boolean,
    context: ReleaseFlagsContext,
  ): { value: boolean; reason?: string };
}

export interface ReleaseFlags {
  /** 플래그 하나를 읽는다. 정의에 없거나 읽기·평가가 실패하면 false(꺼짐)다 */
  getBoolean(name: string, defaultValue?: boolean, context?: ReleaseFlagsContext): boolean;
  close(): Promise<void>;
}

export interface CreateReleaseFlagsOptions {
  configPath: string;
  now?: () => Date;
  provider?: ReleaseFlagsProvider;
  fetch?: typeof fetch;
  log?: (line: string) => void;
}

/**
 * 파일 모드 targeting의 `if`를 읽는다. flagd 꼴 `[조건, 참일 때, 거짓일 때]`이고 조건은
 * `{"===":[{"var":"account"}, "<계정>"]}` 하나만 참이 될 수 있다. 다른 변수의 `===`는 거짓으로 보아
 * '거짓일 때' 값을 쓰고, `if`·`===` 꼴이 아니면 off다.
 */
const chooseVariant = (flag: FlagDefinition, context?: { account?: string }): 'on' | 'off' => {
  if (flag.state === 'DISABLED') return 'off';
  const targeting = asRecord(flag.targeting);
  const rules = Array.isArray(targeting?.if) ? targeting.if : undefined;
  if (!rules || rules.length < 3) return 'off';
  const condition = asRecord(rules[0]);
  const equals = Array.isArray(condition?.['===']) ? condition['==='] : undefined;
  if (!equals || equals.length !== 2) return 'off';
  const left = asRecord(equals[0]);
  const right = equals[1];
  if (left?.var === 'account' && typeof right === 'string' && context?.account === right) {
    return rules[1] === 'on' ? 'on' : 'off';
  }
  return rules[2] === 'on' ? 'on' : 'off';
};

export async function createReleaseFlags(options: CreateReleaseFlagsOptions): Promise<ReleaseFlags> {
  let definitions: FlagDefinitions = { flags: {} };
  try {
    definitions = parseFlagDefinitions(JSON.parse(await readFile(options.configPath, 'utf8')));
  } catch (error) {
    options.log?.(`릴리스 플래그 정의를 읽지 못해 모두 꺼짐으로 동작한다: ${error instanceof Error ? error.name : 'unknown'}`);
  }
  return {
    getBoolean(name, defaultValue = false, context) {
      try {
        const flag = definitions.flags[name];
        if (!flag) return false;
        // 공급자가 있으면 그 값이 파일 targeting보다 앞선다. 던지면 바깥 catch가 꺼짐(false)으로 답한다.
        const provider = options.provider;
        if (provider) return provider.resolveBooleanEvaluation(name, defaultValue, context ?? {}).value === true;
        const variant = chooseVariant(flag, context);
        return variant === 'on' ? flag.variants.on : flag.variants.off;
      } catch {
        return false;
      }
    },
    async close() {
      // 파일 모드 공급자는 닫을 자원이 없다.
    },
  };
}
