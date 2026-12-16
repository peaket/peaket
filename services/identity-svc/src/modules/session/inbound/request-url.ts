// DPoP 증명의 htu와 견줄 절대 주소(offline-gate §6.1). 게이트웨이 공개 출처(PEAKET_PUBLIC_ORIGIN)가 있으면
// forwarded 머리를 보지 않는다(C2-09). 없으면 개발·시험처럼 forwarded→Host로 내려간다.
import { publicOriginFromEnv, requestUrlOf as platformRequestUrlOf } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';

/** DPoP 증명의 htu(요청이 향한 절대 주소)와 견줄 값을 만든다. 공개 출처가 있으면 그 값이 기준이다 */
export function requestUrlOf(request: FastifyRequest): string {
  return platformRequestUrlOf(request, publicOriginFromEnv());
}
