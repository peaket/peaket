// 동결 달력 설정 읽기(F-02-3). 값이 없거나 꼴이 틀리면 ConfigError로 시작 전에 멈춘다.
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export const DEFAULT_SCHEDULE_KEY = 'ops-calendar/upcoming-onsales.json';

/** 배포 환경 이름(docs/devops.md §5.1). docker·CronJob 매니페스트의 PEAKET_ENV와 같은 값이다 */
export const ENVIRONMENTS = ['local', 'ci', 'demo', 'staging', 'prod'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** PEAKET_ENV를 배포 환경 이름으로 읽는다. 없으면 undefined, 아는 값이 아니면 ConfigError다 */
export function parseEnvName(env: NodeJS.ProcessEnv): Environment | undefined {
  const value = env.PEAKET_ENV;
  if (value === undefined || value === '') return undefined;
  if (!(ENVIRONMENTS as readonly string[]).includes(value)) {
    throw new ConfigError(`PEAKET_ENV는 ${ENVIRONMENTS.join('·')} 가운데 하나여야 합니다: ${value}`);
  }
  return value as Environment;
}

/** 운영 달력에는 28일 예산 잠금이 꼭 있어야 한다. 원천 주소를 빠뜨린 채 도는 것을 시작할 때 막는다 */
export const needsBudgetLock = (envName: Environment | undefined): boolean => envName === 'prod';

/** `--now <ISO>`를 ms로 읽는다. 인자가 없으면 지금 시각, 값이 깨졌으면 null이다(부르는 쪽이 사용법을 알리고 끝낸다) */
export function parseNowArg(argv: readonly string[]): number | null {
  const i = argv.indexOf('--now');
  if (i < 0) return Date.now();
  const text = argv[i + 1];
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

/** 환경 값이 없거나 빈 글자면 ConfigError로 시작 전에 멈춘다(빈 값으로 도는 것보다 낫다) */
export function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new ConfigError(`${name}가 없습니다`);
  return v;
}
