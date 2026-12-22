// 진짜 서비스 로거(createPlatformLogger)가 쓴 줄을 메모리에 모은다. 가림 규칙까지 지난 실제 로그 줄을 본다(로거를 손으로 흉내 내지 않는다).
import { type Clock, createPlatformLogger, type PlatformLogger } from '@peaket/platform';

export interface LoggedLine {
  level: string;
  msg: string;
  /** 바탕 칸(service·env·version·pod·ts)을 뺀 나머지. 부른 쪽이 실은 칸 전부다 */
  fields: Record<string, unknown>;
}

export function logSink(clock: Clock): { logger: PlatformLogger; lines(): LoggedLine[]; text(): string } {
  const raw: string[] = [];
  const logger = createPlatformLogger({ service: 'purchase-svc', env: 'ci', version: 'test', pod: 'pod-test', clock, level: 'debug', destination: { write: (s: string) => void raw.push(s) } });
  return {
    logger,
    lines: () =>
      raw.map((s) => {
        const { service: _s, env: _e, version: _v, pod: _p, ts: _t, level, msg, ...fields } = JSON.parse(s) as Record<string, unknown>;
        return { level: String(level), msg: String(msg), fields };
      }),
    text: () => raw.join(''),
  };
}
