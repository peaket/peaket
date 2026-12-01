// 홈 구성 모듈의 시작 조립(F-03-5 OPS-410). AppModule이 부른다.
// core 게시자는 PEAKET_CORE_GRPC_URL이 있을 때만 붙인다. 없으면 저장은 되고 게시는 건너뛰며 유스케이스가 warn을 남긴다.
// 배너 올리기는 gRPC 주소와 core 내부 HTTP 주소(PEAKET_CORE_HTTP_URL, 올리기 주소를 풀 때)가 둘 다 있을 때만 붙인다.
// 판매 승인 확인·홈 캐시 무효화는 그 게시 호출이 core에서 함께 처리한다.
import { GrpcHomeBannerImages } from './adapters/grpc-home-banner-images.js';
import { GrpcHomeLayoutPublisher } from './adapters/grpc-home-layout-publisher.js';
import type { HomeBannerImageUploader, HomeLayoutPublisher } from './domain/ports.js';

export interface HomeLayoutWiring {
  readonly publisher?: HomeLayoutPublisher;
  readonly bannerImages?: HomeBannerImageUploader;
}

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

/** 넘긴 값이 먼저다. 없으면 환경 값(PEAKET_CORE_GRPC_URL·PEAKET_CORE_HTTP_URL·PEAKET_INTERNAL_TOKEN)으로 만든다 */
export function homeLayoutWiringFromEnv(env: Readonly<Record<string, string | undefined>>, given: HomeLayoutWiring = {}): HomeLayoutWiring {
  const coreGrpcUrl = env.PEAKET_CORE_GRPC_URL;
  const coreHttpUrl = env.PEAKET_CORE_HTTP_URL;
  const token = has(env.PEAKET_INTERNAL_TOKEN) ? env.PEAKET_INTERNAL_TOKEN : undefined;
  const publisher =
    given.publisher ??
    (has(coreGrpcUrl)
      ? new GrpcHomeLayoutPublisher({
          address: coreGrpcUrl,
          ...(token ? { token } : {}),
        })
      : undefined);
  const bannerImages =
    given.bannerImages ??
    (has(coreGrpcUrl) && has(coreHttpUrl)
      ? new GrpcHomeBannerImages({
          address: coreGrpcUrl,
          coreHttpUrl,
          ...(token ? { token } : {}),
        })
      : undefined);
  return { ...(publisher ? { publisher } : {}), ...(bannerImages ? { bannerImages } : {}) };
}
