// 판정 소리·진동의 브라우저 부품(d5 SCR-034 ③ '한 번 비프·두 번 비프', O-T14).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserFeedbackPort } from '../src/features/ticket-scan/model/feedback-io.ts';

class FakeAudio {
  static made: FakeAudio[] = [];
  static initial = 'running';
  state = FakeAudio.initial;
  currentTime = 5;
  destination = {};
  beeps: Array<{ at: number; until: number; hz: number }> = [];
  closed = false;
  wake: () => void = () => undefined;
  constructor() {
    FakeAudio.made.push(this);
  }
  resume(): Promise<void> {
    return new Promise((done) => {
      this.wake = () => {
        this.state = 'running';
        done();
      };
    });
  }
  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
  createOscillator() {
    const beep = { at: 0, until: 0, hz: 0 };
    const frequency = { value: 0 };
    return {
      type: '',
      frequency,
      connect: () => undefined,
      start: (t = 0) => {
        beep.at = t;
        beep.hz = frequency.value;
      },
      stop: (t = 0) => {
        beep.until = t;
        this.beeps.push(beep);
      },
    };
  }
  createGain() {
    return { gain: { value: 0 }, connect: () => undefined };
  }
}

test('O-T14 통과는 한 번, 거부는 두 번 울리고, 울리는 동안 소리 장치를 닫지 않으며 판정마다 새로 만들지 않는다', async () => {
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudio;
  // 자동 재생 정책으로 멈춘 장치: play는 기다리지 않고 끝나고, 깨어난 뒤 울린다
  FakeAudio.initial = 'suspended';
  assert.equal(browserFeedbackPort().play('pass'), undefined);
  const ctx = FakeAudio.made[0]!;
  assert.equal(ctx.beeps.length, 0);
  ctx.wake();
  await new Promise((r) => setImmediate(r));
  assert.equal(ctx.beeps.length, 1);
  assert.ok(ctx.beeps[0]!.until > ctx.beeps[0]!.at);

  browserFeedbackPort().play('reject');
  const [first, second] = ctx.beeps.slice(1);
  assert.equal(ctx.beeps.length, 3);
  assert.ok(second!.at > first!.until, '두 비프가 이어 붙어 하나로 들린다');
  assert.notEqual(first!.hz, ctx.beeps[0]!.hz);
  assert.equal(FakeAudio.made.length, 1);
  assert.equal(ctx.closed, false);
});
