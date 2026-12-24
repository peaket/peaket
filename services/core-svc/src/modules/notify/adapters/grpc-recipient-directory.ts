// BAT-455 identity-svc RecipientQueryService.BatchGetRecipients 클라이언트(docs/api/proto/peaket/identity/v1/identity.proto).
// 대량 발송 조각의 받는 사람을 500명까지 묻는다. 이 묶음은 낱건이라 한 명씩 부르지만 같은 계약을 쓴다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { hostPort } from '../../catalog/index.js';
import type { AdConsentDirectory, Recipient, RecipientDirectory } from '../domain/fan-notify-ports.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
// 발송 한 조각이 받는 사람 조회에 매달리지 않게 500ms에서 끊는다. 이 조회가 늦으면 알림 전체가 늦어진다.
const DEADLINE_MS = 500;
/** 수신 거부 쓰기의 데드라인 [가정]. 사람이 한 번 누르는 요청이라 묶음 조회보다 길게 기다린다 */
const AD_WITHDRAW_DEADLINE_MS = 1_000;
// proto의 enum 글자를 도메인 상태로 옮긴다. 표에 없는 값은 NOT_FOUND로 본다(모르는 상태로 보내지 않는다).
const STATUS: Record<string, Recipient['status']> = {
  RECIPIENT_STATUS_ACTIVE: 'ACTIVE',
  RECIPIENT_STATUS_WITHDRAWAL_PENDING: 'WITHDRAWAL_PENDING',
  RECIPIENT_STATUS_MERGED: 'MERGED',
  RECIPIENT_STATUS_DELETED: 'DELETED',
  RECIPIENT_STATUS_NOT_FOUND: 'NOT_FOUND',
};

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

export class GrpcRecipientDirectory implements RecipientDirectory {
  readonly #client: grpc.Client & { BatchGetRecipients: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { readonly internalToken?: string } = {}) {
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, unknown> } } }).peaket.identity.v1;
    const { host, port } = hostPort(address, 'PEAKET_IDENTITY_GRPC_URL');
    this.#client = createGrpcClient(pkg.RecipientQueryService as grpc.ServiceClientConstructor, {
      host,
      port,
      profile,
      dependency: 'identity-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'core-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & {
      BatchGetRecipients: Unary;
    };
  }

  // 요청한 순서 그대로 결과를 돌려준다(발송 조각이 받는 사람과 내용을 짝지어야 하므로).
  // identity가 돌려주지 않은 계정은 NOT_FOUND로 채운다. 한 명이 빠져도 나머지 발송은 계속한다.
  async getMany(accountIds: readonly string[], includeEmail: boolean, includePhone = false): Promise<Recipient[]> {
    if (accountIds.length === 0) return [];
    if (accountIds.length > 500) throw new Error('받는 사람 묶음은 500명까지입니다');
    const v = await new Promise<Record<string, unknown>>((resolve, reject) => {
      this.#client.BatchGetRecipients({ account_ids: accountIds, include_email: includeEmail, include_phone: includePhone }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, res) =>
        e ? reject(new Error(`identity 받는 사람 조회 실패: ${grpc.status[e.code] ?? String(e.code)}`)) : resolve(res ?? {}),
      );
    });
    const rows = Array.isArray(v.recipients) ? (v.recipients as Record<string, unknown>[]) : [];
    return accountIds.map((accountId) => {
      const r = rows.find((x) => x.account_id === accountId);
      if (!r) return { accountId, status: 'NOT_FOUND', verified: false, locale: 'ko', ...(includeEmail ? { email: null } : {}), ...(includePhone ? { phone: null } : {}) };
      return {
        accountId,
        status: STATUS[String(r.status)] ?? 'NOT_FOUND',
        verified: r.verified === true,
        locale: typeof r.locale === 'string' && r.locale ? r.locale : 'ko',
        adConsent: r.ad_consent === true,
        ...(includeEmail ? { email: typeof r.email === 'string' && r.email ? r.email : null } : {}),
        ...(includePhone ? { phone: typeof r.phone === 'string' && r.phone ? r.phone : null } : {}),
      };
    });
  }

  close(): void {
    this.#client.close();
  }
}

/** 광고 수신 거부를 identity의 동의 기록에 반영한다. 실패하면 던진다(처리하지 못한 거부를 처리했다고 답하지 않는다) */
export class GrpcAdConsentDirectory implements AdConsentDirectory {
  readonly #client: grpc.Client & { WithdrawAdConsent: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { readonly internalToken?: string } = {}) {
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, unknown> } } }).peaket.identity.v1;
    const { host, port } = hostPort(address, 'PEAKET_IDENTITY_GRPC_URL');
    this.#client = createGrpcClient(pkg.AdConsentService as grpc.ServiceClientConstructor, {
      host,
      port,
      profile,
      dependency: 'identity-svc',
      timeoutCapMs: AD_WITHDRAW_DEADLINE_MS,
      caller: 'core-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & { WithdrawAdConsent: Unary };
  }

  async withdraw(accountId: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#client.WithdrawAdConsent({ account_id: accountId }, new grpc.Metadata(), { deadline: Date.now() + AD_WITHDRAW_DEADLINE_MS }, (e) =>
        e ? reject(new Error(`identity 광고 수신 거부 실패: ${grpc.status[e.code] ?? String(e.code)}`)) : resolve(),
      );
    });
  }

  close(): void {
    this.#client.close();
  }
}

// identity 주소를 설정하지 않은 배선에서 쓰는 빈 구현. 모두 NOT_FOUND라 실제 발송은 일어나지 않는다.
export const unavailableRecipients: RecipientDirectory = {
  getMany: async (ids, _includeEmail, includePhone) =>
    ids.map((accountId) => ({ accountId, status: 'NOT_FOUND', verified: false, locale: 'ko', email: null, ...(includePhone ? { phone: null } : {}) })),
};
