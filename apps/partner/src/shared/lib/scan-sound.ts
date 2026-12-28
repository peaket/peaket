// 스캔 결과의 소리. 포장대에서는 화면을 보지 않고 이어 찍으므로 됐는지 잘못됐는지를 소리로 가른다: 됐으면 높은 소리 한 번, 잘못이면 낮은 소리 두 번.
// 소리를 낼 수 없는 브라우저에서도 화면의 글은 그대로 나온다.

export type ScanSound = 'done' | 'wrong';

const FREQUENCY_HZ: Record<ScanSound, number> = { done: 880, wrong: 220 };
const BEEPS: Record<ScanSound, number> = { done: 1, wrong: 2 };
const BEEP_S = 0.12;
const GAP_S = 0.08;
const VOLUME = 0.1;

/** 소리마다 새로 만들면 울리기 전에 닫히거나 브라우저의 개수 제한에 걸린다 */
let shared: AudioContext | undefined;

export function playScanSound(sound: ScanSound): void {
  if (typeof AudioContext === 'undefined') return;
  shared ??= new AudioContext();
  const context = shared;
  if (context.state === 'suspended') void context.resume().then(() => beep(context, sound), () => undefined);
  else beep(context, sound);
}

function beep(context: AudioContext, sound: ScanSound): void {
  for (let n = 0; n < BEEPS[sound]; n += 1) {
    const startsAt = context.currentTime + n * (BEEP_S + GAP_S);
    const tone = new OscillatorNode(context, { frequency: FREQUENCY_HZ[sound] });
    tone.connect(new GainNode(context, { gain: VOLUME })).connect(context.destination);
    tone.start(startsAt);
    tone.stop(startsAt + BEEP_S);
  }
}
