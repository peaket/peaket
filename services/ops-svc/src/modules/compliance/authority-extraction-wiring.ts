// 수사기관 자료 추출 실행 조립(F-03-8-ops, control-tower §9 '자료 추출·제출 승인', 계획 docs/review/plans/F-03-8-ops.md §3.7, 감독 결정 O-8·T-3).
// 설정 → 원천 다섯(자료 주인 gRPC 넷·접속기록 ClickHouse)·모으기 유스케이스·제출 파일 저장소(S3).
// - 원천 주소: PEAKET_IDENTITY_GRPC_URL·PEAKET_PURCHASE_GRPC_ADDR·PEAKET_PAYMENT_GRPC_ADDR·PEAKET_CORE_GRPC_URL,
//   접속기록 PEAKET_ACCESS_LOG_CLICKHOUSE_URL + 비밀 PEAKET_AL_AUTHORITY_READER_PASSWORD(사용자는 상수 al_authority_reader),
//   저장소 PEAKET_COMPLIANCE_BUCKET(+ PEAKET_COMPLIANCE_KMS_KEY_ID·PEAKET_COMPLIANCE_S3_ENDPOINT, 없으면 AES256·기본 끝점).
// - 토큰: identity·purchase·payment는 내부 gRPC 토큰(PEAKET_INTERNAL_GRPC_TOKEN), core는 내부 http 토큰(PEAKET_INTERNAL_TOKEN)(T-3).
// - 하나라도 없으면 local·ci는 missing에 이름을 담아 돌려주고(시작 파일이 경고, 그 항목은 원천 없음으로 실패), 그 밖은 시작 실패다.
//   PEAKET_ENV가 없으면 운영으로 본다(감독 바로잡음 2026-12-05). 오류 글에는 설정 이름만 싣는다.
import { internalGrpcTokenFromEnv, type Clock } from '@peaket/platform';
import { AuthorityExtraction } from './application/authority-extraction.js';
import type { AuthorityExtractionLog, AuthoritySources } from './domain/authority-extract.js';
import type { AuthorityDataCounter, AuthorityExtractor, ComplianceDocumentBlobs } from './domain/ports.js';
import { ClickHouseAuthorityAccessLogs } from './adapters/clickhouse-authority-access-logs.js';
import { GrpcAuthorityCore } from './adapters/grpc-authority-core.js';
import { GrpcAuthorityIdentity } from './adapters/grpc-authority-identity.js';
import { GrpcAuthorityPayment } from './adapters/grpc-authority-payment.js';
import { GrpcAuthorityPurchase } from './adapters/grpc-authority-purchase.js';
import { S3ComplianceDocumentBlobs } from './adapters/s3-compliance-document-blobs.js';

export interface ComplianceExtractionWiring {
  readonly counter: AuthorityDataCounter;
  readonly extractor: AuthorityExtractor;
  /** 제출 파일·법정 원본 저장소. 버킷 설정이 없으면 없다 */
  readonly documentBlobs?: ComplianceDocumentBlobs;
  /** 없는 원천·저장소 설정 이름(local·ci에서만 비지 않을 수 있다) */
  readonly missing: readonly string[];
  /** 자료 원천이 하나라도 배선됐는지. 하나도 없으면 다시 뽑기 정비 작업을 켜지 않는다(F-03-8-ops-retry 계획 §3.2) */
  readonly hasSources: boolean;
  /** gRPC 클라이언트를 닫는다 */
  close(): void;
}

/** 설정이 없어도 시작하는 환경(닫힌 기본값과 경고) */
const LENIENT_ENVS = new Set(['local', 'ci']);

export function complianceExtractionFromEnv(env: NodeJS.ProcessEnv, o: { readonly clock: Clock; readonly log: AuthorityExtractionLog }): ComplianceExtractionWiring {
  const missing: string[] = [];
  const closers: (() => void)[] = [];
  const value = (name: string): string | undefined => {
    const v = env[name];
    if (v === undefined || v === '') {
      missing.push(name);
      return undefined;
    }
    return v;
  };
  const closeAll = (): void => {
    for (const close of closers.splice(0)) close();
  };

  try {
    const grpcToken = internalGrpcTokenFromEnv(env);
    const httpToken = env.PEAKET_INTERNAL_TOKEN || undefined;
    const withToken = (address: string, token: string | undefined) => ({ address, ...(token ? { internalToken: token } : {}) });

    const sources: { -readonly [K in keyof AuthoritySources]: AuthoritySources[K] } = {};
    const identityUrl = value('PEAKET_IDENTITY_GRPC_URL');
    if (identityUrl) {
      const c = new GrpcAuthorityIdentity(withToken(identityUrl, grpcToken));
      closers.push(() => c.close());
      sources.accounts = c;
    }
    const purchaseAddr = value('PEAKET_PURCHASE_GRPC_ADDR');
    if (purchaseAddr) {
      const c = new GrpcAuthorityPurchase(withToken(purchaseAddr, grpcToken));
      closers.push(() => c.close());
      sources.orders = c;
    }
    const paymentAddr = value('PEAKET_PAYMENT_GRPC_ADDR');
    if (paymentAddr) {
      const c = new GrpcAuthorityPayment(withToken(paymentAddr, grpcToken));
      closers.push(() => c.close());
      sources.payments = c;
    }
    const coreAddr = value('PEAKET_CORE_GRPC_URL');
    if (coreAddr) {
      const c = new GrpcAuthorityCore(withToken(coreAddr, httpToken));
      closers.push(() => c.close());
      sources.posts = c;
    }
    const accessLogUrl = value('PEAKET_ACCESS_LOG_CLICKHOUSE_URL');
    const accessLogPassword = value('PEAKET_AL_AUTHORITY_READER_PASSWORD');
    if (accessLogUrl && accessLogPassword) sources.accessLogs = new ClickHouseAuthorityAccessLogs({ baseUrl: accessLogUrl, password: accessLogPassword });

    const bucket = value('PEAKET_COMPLIANCE_BUCKET');
    const kmsKeyId = env.PEAKET_COMPLIANCE_KMS_KEY_ID || undefined;
    const endpoint = env.PEAKET_COMPLIANCE_S3_ENDPOINT || undefined;
    const documentBlobs = bucket ? new S3ComplianceDocumentBlobs({ bucket, ...(kmsKeyId ? { kmsKeyId } : {}), ...(endpoint ? { endpoint } : {}) }) : undefined;

    if (missing.length > 0 && !LENIENT_ENVS.has(env.PEAKET_ENV ?? '')) {
      throw new Error(`수사기관 자료 추출 설정이 없다(local·ci 밖에서는 꼭 필요하다): ${missing.join(', ')}`);
    }

    const extraction = new AuthorityExtraction({ sources, clock: o.clock, log: o.log });
    return { counter: extraction, extractor: extraction, ...(documentBlobs ? { documentBlobs } : {}), missing: [...missing], hasSources: Object.keys(sources).length > 0, close: closeAll };
  } catch (e) {
    closeAll();
    throw e;
  }
}
