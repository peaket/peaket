// 바깥 값이 아직 없으면 그 기능만 끄고 뜨는 셋(소유자 결정 D25-6). 값이 있는데 모양이 틀리면 전처럼 시작하지 않는다.
// 비밀 값·DB 주소처럼 없으면 안 되는 것은 여기 두지 않는다(main.ts가 시작을 막는다).
import type { DisabledFeature } from '@peaket/platform';
import { hostPort } from './modules/catalog/index.js';

export interface OptionalFeatures {
  /** image-worker ImageService host:port */
  readonly imageGrpc?: string;
  /** seatmap-worker SeatmapImportService host:port */
  readonly seatmapGrpc?: string;
  /** 팬 좌석맵 파일을 두는 폴더 */
  readonly publicFileDir?: string;
  readonly disabled: readonly DisabledFeature[];
}

const FEATURES = {
  PEAKET_IMAGE_GRPC_URL: { feature: 'image-processing', effect: '공연 이미지·후기 사진·홈 배너를 올릴 수 없다' },
  PEAKET_SEATMAP_GRPC_URL: { feature: 'seatmap-import', effect: '좌석맵 파일을 가져올 수 없다' },
  PEAKET_PUBLIC_FILE_DIR: { feature: 'seatmap-publish', effect: '회차가 있는 공연의 좌석맵을 저장할 수 없고, 저장한 좌석맵이 있는 공연에 회차를 더할 수 없다' },
} as const;

export function optionalFeaturesFromEnv(env: Record<string, string | undefined>): OptionalFeatures {
  const disabled: DisabledFeature[] = [];
  const read = (name: keyof typeof FEATURES, check: (v: string) => void): string | undefined => {
    const v = env[name];
    if (v === undefined || v === '') {
      disabled.push({ ...FEATURES[name], missing: name });
      return undefined;
    }
    check(v);
    return v;
  };
  const address = (name: string) => (v: string) => void hostPort(v, name);
  const imageGrpc = read('PEAKET_IMAGE_GRPC_URL', address('PEAKET_IMAGE_GRPC_URL'));
  const seatmapGrpc = read('PEAKET_SEATMAP_GRPC_URL', address('PEAKET_SEATMAP_GRPC_URL'));
  const publicFileDir = read('PEAKET_PUBLIC_FILE_DIR', (v) => {
    if (v.trim() === '') throw new Error('PEAKET_PUBLIC_FILE_DIR은 폴더 경로여야 한다');
  });
  return { ...(imageGrpc ? { imageGrpc } : {}), ...(seatmapGrpc ? { seatmapGrpc } : {}), ...(publicFileDir ? { publicFileDir } : {}), disabled };
}
