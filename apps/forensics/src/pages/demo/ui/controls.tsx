// 재생·정지·속도·시나리오 고르기의 작은 클라이언트 동작(design.md 결정 8: 실제 재생 Worker는 붙이지 않는다).
// 재생·정지와 시나리오 목록은 보드 상태(?state=)를 바꾸고, 배속은 눌림 표시만 바꾼다.
// 머리의 [파일 불러오기]·[이 시나리오 내려받기]와 시드 칸은 App이 잇는다(정본 §2.1 '시험·시연 빌드의 파일 단추', F-04-17).
import { createContext, createRef, useContext, type RefObject } from 'react';

export type Speed = '×1' | '×10' | '×60';

/** 시드 칸의 처음 값(디자인 캔버스 보드 SCR-069의 시드) */
export const BOARD_SEED = '20261021';

/** 만드는 중(내려받기)·읽는 중(불러오기). 그동안 두 파일 단추를 누를 수 없다 */
export type FileBusy = 'download' | 'load' | null;

export interface ReplayControls {
  play(): void;
  pause(): void;
  speed: Speed;
  setSpeed(s: Speed): void;
  /** 시나리오 목록 열기·닫기 */
  togglePick(): void;
  /** 다시 만들기 → '만드는 중' */
  regenerate(): void;
  /** [파일 불러오기]: 숨긴 파일 입력의 고르기 창을 연다 */
  openFile(): void;
  /** [이 시나리오 내려받기]: 머리의 프리셋·시드로 파일을 만들어 내려받는다 */
  downloadScenario(): void;
  busy: FileBusy;
  /** 시드 칸의 지금 글(내려받기 입력) */
  seed: string;
  setSeed(seed: string): void;
  /** 내려받기를 눌렀는데 시드가 생성기가 받는 꼴이 아니었다 */
  seedInvalid: boolean;
  /** 시드가 틀리면 초점을 옮길 시드 칸 */
  seedRef: RefObject<HTMLInputElement | null>;
}

const noop = () => {};
const Ctx = createContext<ReplayControls>({
  play: noop,
  pause: noop,
  speed: '×1',
  setSpeed: noop,
  togglePick: noop,
  regenerate: noop,
  openFile: noop,
  downloadScenario: noop,
  busy: null,
  seed: BOARD_SEED,
  setSeed: noop,
  seedInvalid: false,
  seedRef: createRef<HTMLInputElement>(),
});

export const ReplayProvider = Ctx.Provider;

export function useReplay(): ReplayControls {
  return useContext(Ctx);
}
