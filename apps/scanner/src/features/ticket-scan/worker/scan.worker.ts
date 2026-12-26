// 판정 Worker 진입점: 카메라 프레임 디코딩과 judgeScan을 화면 스레드 밖에서 한다(frontend §5.5, offline-gate §6.4).
// Node 시험은 createScanWorkerHandler를 직접 부르고, 브라우저에서는 self의 message 사건이 같은 처리기를 쓴다.
import { judgeScan, type JudgeOutcome } from '../model/judge.ts';
import { verifyQrSignature } from '../../../shared/lib/qr-v1.ts';
import type { JudgeInput } from '../model/scan-flow.ts';
import type { PackageState } from '../../../entities/event-package/index.ts';
import { createBarcodeDecoder, createDecoderChain, createZxingDecoder, type BarcodeDecoder } from './decoder.ts';
import { parseScanWorkerRequest, type ScanWorkerResponse } from './qr-protocol.ts';

/** 디코더 자체가 없는 경우(정상 'QR 없음'과 구분한다) */
export class NoDecoderError extends Error {
  constructor() {
    super('QR 디코더가 없다');
    this.name = 'NoDecoderError';
  }
}

export interface ScanWorkerHandlerDeps {
  decode(bitmap: unknown): Promise<string | undefined>;
  /** state는 모양 검사를 지난 마지막 prepare의 목록이다 */
  judge(i: JudgeInput, state: PackageState): Promise<unknown>;
  post(message: ScanWorkerResponse): void;
}

export function createScanWorkerHandler(deps: ScanWorkerHandlerDeps): {
  onMessage(event: { data: unknown }): Promise<void>;
} {
  let state: PackageState | undefined;
  return {
    async onMessage(event) {
      const request = parseScanWorkerRequest(event.data);
      if (!request) return;
      if (request.type === 'prepare') {
        state = request.state as PackageState;
        return;
      }
      if (request.type === 'decode') {
        try {
          const raw = await deps.decode(request.bitmap);
          if (raw === undefined) deps.post({ type: 'decode-failed', id: request.id, reason: 'EMPTY' });
          else deps.post({ type: 'decoded', id: request.id, raw });
        } catch (error) {
          deps.post({
            type: 'decode-failed',
            id: request.id,
            reason: error instanceof NoDecoderError ? 'NO_DECODER' : 'DECODE_ERROR',
          });
        }
        return;
      }
      try {
        if (!state) throw new Error('목록이 준비되지 않았다');
        const outcome = await deps.judge({ raw: request.raw, nowMs: request.nowMs, clockOffsetMs: request.clockOffsetMs, ...(request.mode ? { mode: request.mode } : {}) }, state);
        deps.post({ type: 'judged', id: request.id, outcome });
      } catch {
        deps.post({ type: 'worker-error', id: request.id });
      }
    },
  };
}

let decoderPromise: Promise<BarcodeDecoder | undefined> | undefined;
function decoder(): Promise<BarcodeDecoder | undefined> {
  decoderPromise ??= createDecoderChain({
    barcode: () => createBarcodeDecoder(globalThis as unknown as { BarcodeDetector?: new (o: { formats: readonly string[] }) => { detect(s: ImageBitmapSource): Promise<ReadonlyArray<{ rawValue?: string }>> } }),
    zxing: createZxingDecoder,
  });
  return decoderPromise;
}

type WorkerSelf = {
  addEventListener(type: 'message', fn: (event: { data: unknown }) => void): void;
  postMessage(message: ScanWorkerResponse): void;
};

const workerSelf = typeof self !== 'undefined' ? (self as unknown as WorkerSelf) : undefined;
if (workerSelf && typeof workerSelf.addEventListener === 'function') {
  const handler = createScanWorkerHandler({
    decode: async (bitmap) => {
      const d = await decoder();
      if (!d) throw new NoDecoderError();
      return d.decode(bitmap as ImageBitmapSource);
    },
    judge: (i, state) => judgeScan({ ...i, state, verify: verifyQrSignature }),
    post: (m) => workerSelf.postMessage(m),
  });
  workerSelf.addEventListener('message', (event) => void handler.onMessage(event));
}

export type { JudgeOutcome };
