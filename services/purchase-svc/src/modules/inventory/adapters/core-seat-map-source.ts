// 좌석맵 판의 출처(ADR-0610 결정 1·9). 운영은 core-svc가 승인된 판만 주는 내부 경로이고, local·ci·demo는 회차의 판 파일이 있으면 그 파일을 먼저 쓴다.
import { AsyncLocalStorage } from 'node:async_hooks';
import { type Clock, createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { KEY_PART } from '../domain/hold.js';
import { FileSeatMapSource, type SeatMapSource } from './layout-seat-map.js';

/** 판이 바뀌었는지 묻는 호출의 상한 [가정] */
const VERSION_TIMEOUT_MS = 1_000;
/** 문서 하나를 받는 호출의 상한 [가정](5만 석이면 core-svc가 만드는 시간까지 든다) */
const DOCUMENT_TIMEOUT_MS = 10_000;

export interface CoreSeatMapSourceOptions {
  client: Pick<ExternalHttpClient, 'request'>;
  internalToken?: string;
}

export class CoreSeatMapSource implements SeatMapSource {
  readonly #headers: Record<string, string>;
  /**
   * 부른 요청의 맥락 밖에서 돈다. 맥락 안이면 그 요청의 남은 시간이 호출 상한이 돼, 큰 판은 몇 번을 물어도 끝까지 받지 못한다.
   * 여러 요청이 같은 읽기를 나눠 쓰므로 한 요청의 시한에 묶을 것도 아니다
   */
  readonly #outsideRequest = AsyncLocalStorage.snapshot();

  constructor(private readonly o: CoreSeatMapSourceOptions) {
    this.#headers = o.internalToken ? { 'x-peaket-internal-token': o.internalToken } : {};
  }

  /** `판:회차 행의 판`. 승인된 판이 없으면 undefined */
  async stamp(eventId: string): Promise<string | undefined> {
    const v = (await this.#get('/internal/v1/events/{eventId}/seat-layout/version', eventId, VERSION_TIMEOUT_MS)) as { layoutVersion?: unknown; rev?: unknown } | undefined;
    return v && `${String(v.layoutVersion)}:${String(v.rev)}`;
  }

  load(eventId: string): Promise<unknown | undefined> {
    return this.#get('/internal/v1/events/{eventId}/seat-layout', eventId, DOCUMENT_TIMEOUT_MS);
  }

  #get(path: '/internal/v1/events/{eventId}/seat-layout' | '/internal/v1/events/{eventId}/seat-layout/version', eventId: string, timeoutCapMs: number): Promise<unknown | undefined> {
    if (!KEY_PART.test(eventId)) return Promise.resolve(undefined);
    return this.#outsideRequest(async () => {
      const res = await this.o.client.request({ method: 'GET', path, params: { eventId }, headers: this.#headers, timeoutCapMs });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`core-svc 좌석맵 읽기 ${res.status}`);
      return (await res.json()) as unknown;
    });
  }
}

/** 회차의 판 파일이 있으면 파일, 없으면 서버. 출처가 바뀌면 표시도 달라지게 앞 글자를 붙인다 */
export class FileFirstSeatMapSource implements SeatMapSource {
  constructor(
    private readonly file: FileSeatMapSource,
    private readonly server: SeatMapSource,
  ) {}

  async stamp(eventId: string): Promise<string | undefined> {
    const file = await this.file.stamp(eventId);
    if (file !== undefined) return `file:${file}`;
    const server = await this.server.stamp?.(eventId);
    return server === undefined ? undefined : `server:${server}`;
  }

  async load(eventId: string): Promise<unknown | undefined> {
    return (await this.file.load(eventId)) ?? this.server.load(eventId);
  }
}

/** 판 파일을 받는 환경. 그 밖에서는 승인을 거치지 않은 파일이 팔리지 않게 폴더가 있으면 시작하지 않는다 */
const FILE_ENVS: ReadonlySet<string | undefined> = new Set(['local', 'ci', 'demo']);

/**
 * 환경 값으로 출처를 고른다. files는 판 파일 폴더(있을 때만, 다시 만들기 반복의 회차 목록에 합친다).
 * @throws Error 출처가 하나도 없거나, 파일을 받지 않는 환경에 폴더가 있음
 */
export function seatMapSourceFromEnv(env: Readonly<Record<string, string | undefined>>, clock: Clock): { source: SeatMapSource; files?: FileSeatMapSource } {
  const dir = env.PEAKET_SEATMAP_DIR;
  const coreUrl = env.PEAKET_CORE_HTTP_URL;
  if (dir && !FILE_ENVS.has(env.PEAKET_ENV)) throw new Error('PEAKET_SEATMAP_DIR는 local·ci·demo에서만 쓴다(운영 좌석맵은 판매 승인된 판만 core-svc에서 읽는다, ADR-0610)');
  const core = coreUrl
    ? new CoreSeatMapSource({
        client: createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: DOCUMENT_TIMEOUT_MS, clock }),
        ...(env.PEAKET_INTERNAL_TOKEN ? { internalToken: env.PEAKET_INTERNAL_TOKEN } : {}),
      })
    : undefined;
  const files = dir ? new FileSeatMapSource(dir) : undefined;
  const source = files && core ? new FileFirstSeatMapSource(files, core) : (files ?? core);
  if (!source) throw new Error('좌석맵 판의 출처가 없다(PEAKET_CORE_HTTP_URL, local·ci·demo는 PEAKET_SEATMAP_DIR도 된다)');
  return { source, ...(files ? { files } : {}) };
}
