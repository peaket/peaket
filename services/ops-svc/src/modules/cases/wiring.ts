// CS 문의 연결의 시작 조립(F-06-5). AppModule이 부른다. 같은 클라이언트가 답변(AddInquiryReply)과 문의 기록 읽기(GetInquiryRecord, SCR-045)를 맡는다.
// core-svc SupportCaseService의 주소는 PEAKET_CORE_GRPC_URL(host:port)이고, 없으면 답변 경로가 503 support-unavailable이다.
// staging·prod는 주소가 없으면 변수 이름을 말하며 던진다(운영에서 문의 답변이 조용히 꺼지지 않게). local·ci·demo는 비어 있어도 된다.
import { GrpcSupportCases } from './adapters/grpc-support-cases.js';
import type { SupportCaseReplyPort } from './domain/support-case.js';

const REQUIRED_IN = new Set(['staging', 'prod', 'production']);
const value = (env: Readonly<Record<string, string | undefined>>, name: string): string | undefined => {
  const v = env[name]?.trim();
  return v ? v : undefined;
};

/** 넘긴 값이 먼저다. 없으면 환경 값(PEAKET_CORE_GRPC_URL·PEAKET_INTERNAL_GRPC_TOKEN)으로 클라이언트를 만든다 */
export function supportCaseWiringFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  given: SupportCaseReplyPort | undefined = undefined,
): SupportCaseReplyPort | undefined {
  if (given) return given;
  const peaketEnv = value(env, 'PEAKET_ENV') ?? 'local';
  const url = value(env, 'PEAKET_CORE_GRPC_URL');
  if (REQUIRED_IN.has(peaketEnv) && !url) {
    throw new Error(`PEAKET_CORE_GRPC_URL이 없다(${peaketEnv}에서 ops-svc가 문의 답변을 core-svc로 보내야 시작한다, host:port)`);
  }
  if (!url) return undefined;
  const token = value(env, 'PEAKET_INTERNAL_GRPC_TOKEN');
  return new GrpcSupportCases({ address: url, envName: 'PEAKET_CORE_GRPC_URL', ...(token ? { token } : {}) });
}
