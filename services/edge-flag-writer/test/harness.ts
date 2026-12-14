// 함수 하나와 흉내 저장소를 묶은 시험 무대. 한도 값은 여기 두지 않고 시험이 정본(ADR-0456 결정 3·5)의 글자로 적는다.
import { vi } from 'vitest';
import { type CreateHandler, CREDENTIALS, type EdgeWriteResponse, type Handler, loadHandler, type WriterDeps } from './contract.js';
import { FakeKvs } from './fake-kvs.js';

/** 2026-12-14 10:00 KST. 만료 규칙을 보는 시험의 지금 */
export const NOW = Date.UTC(2026, 11, 14, 1, 0, 0);
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export function stubCredentials(): void {
  for (const [k, v] of Object.entries(CREDENTIALS)) vi.stubEnv(k, v);
}

export interface Flag {
  soldOut: boolean;
  version: number;
  expireAtMs: number;
}
export const flag = (version: number, o: Partial<Flag> = {}): Flag => ({ soldOut: true, version, expireAtMs: NOW + DAY, ...o });

export interface World {
  kvs: FakeKvs;
  handler: Handler;
  logs: string[];
  /** 규칙에 맞는 꼴의 요청을 보낸다 */
  put(key: string, value: unknown): Promise<EdgeWriteResponse>;
  close(): Promise<void>;
}

export async function world(o: { scope?: 'sale' | 'mode'; deps?: WriterDeps } = {}): Promise<World> {
  // 구현이 없으면 여기서 시험마다 실패한다
  const createHandler: CreateHandler = await loadHandler();
  const kvs = await FakeKvs.start();
  const logs: string[] = [];
  const handler = createHandler(
    { PEAKET_ENV: 'ci', PEAKET_EDGE_WRITER_SCOPE: o.scope ?? 'sale', PEAKET_EDGE_WRITER_KVS_ARN: kvs.arn, PEAKET_EDGE_WRITER_KVS_ENDPOINT: kvs.url, AWS_REGION: 'ap-northeast-2' },
    { clock: { now: () => NOW }, requestHandler: kvs.requestHandler, log: (l) => void logs.push(l), random: () => 0, ...o.deps },
  );
  return {
    kvs,
    handler,
    logs,
    put: (key, value) => handler({ schema: 1, key, value: typeof value === 'string' ? value : JSON.stringify(value) }),
    close: () => kvs.close(),
  };
}
