// 꺼진 기능의 어댑터 셋(소유자 결정 D25-6). off 표시를 보고 유스케이스가 파일을 읽거나 저장하기 전에 409 feature-off로 답한다.
// 표시를 보지 않고 부르는 길이 남아도 늘 실패한다(조용히 통과시키지 않는다).
import { type ImageProcessing, ImageProcessingUnavailable, type SeatmapParser, SeatmapWorkerUnavailable } from '../domain/media-ports.js';
import type { PublicFileStore } from '../domain/seatmap-ports.js';

/** 새 이미지는 받지 않는다. 옛 파생본 지우기는 image-worker 없이 되므로 그대로 맡긴다 */
export const offImageProcessing = (enqueueCleanup: NonNullable<ImageProcessing['enqueueCleanup']>): ImageProcessing => ({
  off: true,
  process: () => Promise.reject(new ImageProcessingUnavailable('off')),
  enqueueCleanup,
});

export const offSeatmapParser: SeatmapParser = {
  off: true,
  parse: () => Promise.reject(new SeatmapWorkerUnavailable('OFF')),
};

export const offPublicFileStore: PublicFileStore = {
  off: true,
  put: () => Promise.reject(new Error('팬 좌석맵 파일을 둘 곳이 없다')),
  get: () => Promise.resolve(undefined),
  delete: () => Promise.resolve(),
};
