// 판정 시간 지표(offline-gate §6.4 '운영 신호', asyncapi RumSample 판 2). 판정에 영향을 주지 않는다: 던지지 않고 기다리게 하지 않는다.
// 표본에는 걸린 시간만 있다. 티켓·기기·계정·회차 값은 싣지 않는다. 메모리에만 모으므로 앱을 끄면 못 보낸 표본은 잃는다.

const RUM_PATH = '/_t/rum';
/** 보내지 못해 남기는 표본 수 [가정]. 넘으면 오래된 것부터 버린다 */
const MAX_PENDING = 500;
/** 수집 경로의 묶음 상한(docs/frontend.md §5.16) */
const MAX_BODY_BYTES = 64 * 1024;

export interface JudgeRumDeps {
  /** 묶음 본문 하나를 보낸다. 받았으면 true */
  post(body: string): Promise<boolean>;
  online(): boolean;
}

interface Sample {
  schemaVersion: 2;
  eventKey: string;
  app: 'scanner';
  route: '/scan';
  marks: { scan_judge_ms: number };
}

/** 표본은 모두 ASCII라 글자 수가 바이트 수다 */
function chunksOf(samples: readonly Sample[]): Sample[][] {
  const chunks: Sample[][] = [];
  let bytes = Number.POSITIVE_INFINITY;
  for (const sample of samples) {
    const size = JSON.stringify(sample).length + 1;
    if (bytes + size > MAX_BODY_BYTES) {
      chunks.push([]);
      bytes = 1; // 여는 대괄호
    }
    chunks.at(-1)!.push(sample);
    bytes += size;
  }
  return chunks;
}

export class JudgeRum {
  readonly #d: JudgeRumDeps;
  #samples: Sample[] = [];
  #flushing: Promise<void> | undefined;

  constructor(d: JudgeRumDeps) {
    this.#d = d;
  }

  get pending(): number {
    return this.#samples.length;
  }

  add(ms: number): void {
    this.#samples.push({ schemaVersion: 2, eventKey: crypto.randomUUID(), app: 'scanner', route: '/scan', marks: { scan_judge_ms: ms } });
    if (this.#samples.length > MAX_PENDING) this.#samples.shift();
  }

  /** 모인 표본을 보낸다. 보내는 중이면 그것을 함께 기다린다 */
  flush(): Promise<void> {
    this.#flushing ??= this.#send().finally(() => {
      this.#flushing = undefined;
    });
    return this.#flushing;
  }

  async #send(): Promise<void> {
    if (!this.#d.online()) return;
    for (const chunk of chunksOf(this.#samples)) {
      const received = await this.#d.post(JSON.stringify(chunk)).catch(() => false);
      if (!received) return;
      const sent = new Set(chunk);
      this.#samples = this.#samples.filter((s) => !sent.has(s));
    }
  }
}

export const judgeRum = new JudgeRum({
  post: async (body) => {
    const res = await fetch(RUM_PATH, { method: 'POST', body, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'content-type': 'application/json' } });
    return res.ok;
  },
  online: () => navigator.onLine,
});
