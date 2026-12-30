// 명령 9 멈춤 포트의 설정 저장소 어댑터(ADR-0445 결정 3·5, 계획 docs/review/plans/F-07-16-g3.md §3.2).
// relay 프로세스가 control.settings를 읽어 채운 설정 저장소(@peaket/platform startRelayControlSync)를 붙인다. 정비 실행기는 붙기 전에 깨어날 수 있어
// 붙기 전이나 첫 읽기 전이면 한도까지 기다린다. 넘기면 멈추지 않고(false) 경고 한 줄이다. 첫 읽기가 늦게 끝나면 그 뒤 물음부터 저장소 값대로 답한다.
// 브로커가 없는 local·ci는 attach(null)이고, 그 뒤로는 기다리지 않고 false다.
// 한도 타이머는 전역 setTimeout·clearTimeout으로 건다(시험의 가짜 타이머가 미는 자리). Kafka 모듈(@peaket/platform/stream-worker)은 싣지 않는다.
import type { SettingsStore } from '@peaket/platform';
import { KOPIS_PAUSE_FLAG_KEY, kopisPausedBy } from '../domain/pause.js';
import type { KopisPause, KopisPauseVerdict } from '../domain/ports.js';

/** 첫 읽기 기다림 한도 [가정](ADR-0445 결정 5, 제어 동기화의 넘김 처리 시간과 같은 값) */
export const KOPIS_PAUSE_FIRST_READ_TIMEOUT_MS = 30_000;

/** 쓰는 로그 면(경고 한 줄뿐). 어댑터는 응용 층을 가져오지 않아 모양만 적는다(KopisLogger가 맞는다) */
interface PauseLogger {
  warn(obj: object, msg?: string): void;
}

export interface KopisPauseSource {
  readonly settings: Pick<SettingsStore, 'get'>;
  /** 설정 토픽을 처음 끝까지 읽었거나(또는 Kafka에 닿지 못해 넘김 처리됐거나) 하면 풀린다 */
  readonly firstRead: Promise<void>;
}

export class SettingsKopisPause implements KopisPause {
  readonly #log: PauseLogger;
  readonly #timeoutMs: number;
  /** undefined는 아직 붙지 않음, null은 읽기 없음(브로커 없음) */
  #source: KopisPauseSource | null | undefined;
  #firstReadDone = false;
  /** 기다리는 물음마다 하나. 붙거나 첫 읽기가 끝나면 모두 다시 본다 */
  readonly #waiters = new Set<() => void>();

  constructor(o: { log: PauseLogger; firstReadTimeoutMs?: number }) {
    this.#log = o.log;
    this.#timeoutMs = o.firstReadTimeoutMs ?? KOPIS_PAUSE_FIRST_READ_TIMEOUT_MS;
  }

  /** 설정 읽기를 붙인다. null은 읽기 없음(브로커 없음): 그 뒤 paused()는 기다리지 않고 false */
  attach(source: KopisPauseSource | null): void {
    this.#source = source;
    this.#firstReadDone = false;
    if (source) {
      source.firstRead.then(
        () => {
          if (this.#source !== source) return;
          this.#firstReadDone = true;
          this.#wake();
        },
        // 첫 읽기가 실패로 끝나면 풀리지 않은 것으로 둔다(물음은 한도 뒤 멈추지 않는 쪽으로 간다)
        () => undefined,
      );
    }
    this.#wake();
  }

  async verdict(signal?: AbortSignal): Promise<KopisPauseVerdict> {
    const known = this.#answer();
    if (known !== undefined) return known;
    if (signal?.aborted) return { paused: false };
    return new Promise<KopisPauseVerdict>((resolve) => {
      const finish = (value: KopisPauseVerdict) => {
        clearTimeout(timer);
        this.#waiters.delete(recheck);
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const recheck = () => {
        const answer = this.#answer();
        if (answer !== undefined) finish(answer);
      };
      const onAbort = () => finish({ paused: false });
      const timer = setTimeout(() => {
        this.#log.warn(
          { kind: 'kopis-report-pause-unknown', timeoutMs: this.#timeoutMs },
          '명령 9 설정을 첫 읽기 한도 안에 다 읽지 못해 멈춤 여부를 모른다: 멈추지 않고 공연예술통합전산망 1일 전송을 한다',
        );
        finish({ paused: false });
      }, this.#timeoutMs);
      this.#waiters.add(recheck);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** 멈춤 여부만. 기다림·한도 경고·signal 처리는 verdict() 한 곳에 둔다(위임) */
  async paused(signal?: AbortSignal): Promise<boolean> {
    return (await this.verdict(signal)).paused;
  }

  /** 지금 답할 수 있으면 답, 아직 첫 읽기 전이면 undefined */
  #answer(): KopisPauseVerdict | undefined {
    if (this.#source === null) return { paused: false };
    if (this.#source === undefined || !this.#firstReadDone) return undefined;
    const entry = this.#source.settings.get(KOPIS_PAUSE_FLAG_KEY);
    if (entry === undefined || !kopisPausedBy(entry)) return { paused: false };
    return { paused: true, version: entry.version, commandId: entry.commandId };
  }

  #wake(): void {
    for (const recheck of [...this.#waiters]) recheck();
  }
}
