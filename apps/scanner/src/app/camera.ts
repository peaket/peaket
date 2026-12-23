// 카메라 실패 가르기(d5 §8.3 상태 표). 권한 거부는 사람이 허용하면 되고, 나머지는 기기 고장으로 본다.
export type CameraFailure = 'denied' | 'broken';

export function cameraFailureOf(error: unknown): CameraFailure {
  return (error as { name?: unknown } | undefined)?.name === 'NotAllowedError' ? 'denied' : 'broken';
}
