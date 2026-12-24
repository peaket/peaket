// 브라우저 판정 소리·진동 부품(계획 F-05-10 §3 emitFeedback의 실제 포트).
// 소리·진동이 없거나 막혀도 emitFeedback이 예외를 삼키므로 판정 화면은 그대로다.
import type { ScanFeedback } from '../judge/feedback';

const FREQUENCY: Record<ScanFeedback['sound'], number> = {
  pass: 880,
  reject: 220,
  check: 520,
  retry: 440,
};

type AudioContextLike = {
  currentTime: number;
  state?: string;
  destination: unknown;
  resume?(): Promise<void>;
  createOscillator(): { type: string; frequency: { value: number }; connect(n: unknown): void; start(t?: number): void; stop(t?: number): void };
  createGain(): { gain: { value: number }; connect(n: unknown): void };
};

/** 비프 하나의 길이와 두 비프 사이(초). 거부는 두 번 울린다(d5 SCR-034 ③) */
const BEEP_S = 0.12;
const GAP_S = 0.08;
const BEEPS: Record<ScanFeedback['sound'], number> = { pass: 1, reject: 2, check: 1, retry: 1 };

/** 화면 하나가 함께 쓰는 소리 장치. 판정마다 새로 만들고 닫으면 울리기 전에 닫혀 소리가 나지 않는다 */
let shared: AudioContextLike | undefined;

export function browserFeedbackPort(): {
  play(sound: ScanFeedback['sound']): void;
  vibrate(pattern: readonly number[]): void;
} {
  return {
    play(sound) {
      const Ctor =
        (globalThis as unknown as { AudioContext?: new () => AudioContextLike; webkitAudioContext?: new () => AudioContextLike }).AudioContext ??
        (globalThis as unknown as { webkitAudioContext?: new () => AudioContextLike }).webkitAudioContext;
      if (!Ctor) return;
      if (!shared || shared.state === 'closed') shared = new Ctor();
      const ctx = shared;
      const beep = (): void => {
        for (let n = 0; n < BEEPS[sound]; n += 1) {
          const at = ctx.currentTime + n * (BEEP_S + GAP_S);
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = FREQUENCY[sound];
          gain.gain.value = 0.08;
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(at);
          osc.stop(at + BEEP_S);
        }
      };
      // 자동 재생 정책으로 멈춰 있으면 깨운 뒤 울린다. 기다리지 않는다: 깨어나지 않아도 진동과 낭독은 바로 나간다
      if (ctx.state === 'suspended' && ctx.resume) void ctx.resume().then(beep, () => undefined);
      else beep();
    },
    vibrate(pattern) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern as number[]);
    },
  };
}
