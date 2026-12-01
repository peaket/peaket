// 홈 구성 모듈의 시작 조립(F-03-5 OPS-410). AppModule이 부른다.
// core 게시자는 PEAKET_CORE_GRPC_URL이 있을 때만 붙인다. 없으면 저장은 되고 게시는 건너뛰며 유스케이스가 warn을 남긴다.
// 판매 승인 확인·홈 캐시 무효화는 그 게시 호출이 core에서 함께 처리한다.
import { GrpcHomeLayoutPublisher } from './adapters/grpc-home-layout-publisher.js';
import type { HomeLayoutPublisher } from './domain/ports.js';

export interface HomeLayoutWiring {
  readonly publisher?: HomeLayoutPublisher;
}

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

/** 넘긴 값이 먼저다. 없으면 환경 값(PEAKET_CORE_GRPC_URL·PEAKET_INTERNAL_TOKEN)으로 게시자를 만든다 */
export function homeLayoutWiringFromEnv(env: Readonly<Record<string, string | undefined>>, given: HomeLayoutWiring = {}): HomeLayoutWiring {
  const coreGrpcUrl = env.PEAKET_CORE_GRPC_URL;
  const publisher =
    given.publisher ??
    (has(coreGrpcUrl)
      ? new GrpcHomeLayoutPublisher({
          address: coreGrpcUrl,
          ...(has(env.PEAKET_INTERNAL_TOKEN) ? { token: env.PEAKET_INTERNAL_TOKEN } : {}),
        })
      : undefined);
  return { ...(publisher ? { publisher } : {}) };
}
