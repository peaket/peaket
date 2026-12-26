// 따라 그릴 밑그림의 자리(ADR-0608 결정 2). 문서(EditorDoc)와 따로 두어 저장 본문·팬 파일·내보내기에 실리지 않는다.
import type { Pt } from './editor-doc.ts';

/** 초안의 파일 가운데 밑그림의 줄 키(서버 초안도 같다) */
export const TRACE_KEY = 'trace';

export interface Trace {
  /** 왼쪽 위 모서리(cm). 회전은 이 점을 축으로 한다 */
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  /** 0(안 보임)~1 */
  opacity: number;
  isHidden: boolean;
}

const START_OPACITY = 0.5;

/** 처음 까는 자리: 그림의 비율 그대로 캔버스 안에 가장 크게, 가운데 */
export function placeTrace(image: { width: number; height: number }, canvas: { width: number; height: number }): Trace {
  const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return { x: (canvas.width - width) / 2, y: (canvas.height - height) / 2, width, height, rotation: 0, opacity: START_OPACITY, isHidden: false };
}

/** 그림 위의 두 점이 실제로 distanceCm만큼 떨어지게 키우거나 줄인다. 첫 점은 제자리다. 두 점이 같거나 거리가 0 이하면 undefined */
export function calibrateTrace(trace: Trace, [from, to]: readonly [Pt, Pt], distanceCm: number): Trace | undefined {
  const drawn = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (drawn === 0 || !(distanceCm > 0)) return undefined;
  const scale = distanceCm / drawn;
  return { ...trace, x: from[0] + (trace.x - from[0]) * scale, y: from[1] + (trace.y - from[1]) * scale, width: trace.width * scale, height: trace.height * scale };
}
