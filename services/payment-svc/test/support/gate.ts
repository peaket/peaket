// 겹침 시험의 문(FIX-payout-cancel-race J-T46, 계획 §5.1). 한쪽이 문에 닿은 것을 보고 다른 쪽을 진행시킨 뒤 문을 연다(기다림 시간으로 겹치게 하지 않는다).
// 열리지 않은 문은 시험 제한 시간에 걸려 실패한다.
const latch = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

export class Gate {
  readonly #arrived = latch();
  readonly #opened = latch();

  /** 지나가려는 쪽이 부른다: 닿았다고 알리고 열릴 때까지 기다린다 */
  async pass(): Promise<void> {
    this.#arrived.resolve();
    await this.#opened.promise;
  }

  /** 지나가려는 쪽이 닿을 때까지 기다린다. 닿지 않고 끝나 버리면(ended) 바로 실패한다 */
  async reached(ended?: Promise<unknown>): Promise<void> {
    const early = ended?.then((r) => {
      throw new Error(`문에 닿지 않고 끝났다: ${JSON.stringify(r, (_k, v: unknown) => (v instanceof Error ? `${v.name}: ${v.message}` : v))}`);
    });
    await (early ? Promise.race([this.#arrived.promise, early]) : this.#arrived.promise);
  }

  open(): void {
    this.#opened.resolve();
  }
}

type AsyncMethod = (...args: never[]) => Promise<unknown>;
type MethodsOf<T> = { [K in keyof T]: T[K] extends AsyncMethod ? K : never }[keyof T];

/**
 * 저장소 같은 객체의 메서드 하나를 다음 한 번만 감싼다(그 뒤는 원래대로). around가 원래 부르기를 받아 앞뒤에 문을 두거나 던진다.
 * 업무 로직을 바꾸지 않고 멈추는 자리만 만든다.
 */
export function aroundNext<T extends object, K extends MethodsOf<T>>(target: T, name: K, around: (call: () => Promise<unknown>) => Promise<unknown>): void {
  const real = target[name] as AsyncMethod;
  Object.defineProperty(target, name, {
    configurable: true,
    writable: true,
    value: (...args: never[]) => {
      Reflect.deleteProperty(target, name);
      return around(() => real.apply(target, args));
    },
  });
}

/** 그 메서드의 다음 부르기를 실제로 하기 바로 앞에서 세운다 */
export function pauseBefore<T extends object, K extends MethodsOf<T>>(target: T, name: K): Gate {
  const gate = new Gate();
  aroundNext(target, name, async (call) => {
    await gate.pass();
    return call();
  });
  return gate;
}
