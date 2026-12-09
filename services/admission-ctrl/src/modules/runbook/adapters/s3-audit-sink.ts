// S3 Object Lock 감사 sink(F-02-7-local T1, IR027-01). 실행 묶음의 intent·result를
// runbook/v1/<commandId>/{intent,result}.json에 컴플라이언스 모드·달력 7년으로 쓴다(ADR-0053 결정 11, ADR-0341 결정 5).
// 읽기는 없음(NoSuchKey·404)만 null이고, 그 밖의 오류는 던져 CLI가 6으로 끝나게 한다(fail closed, ASVS 16.5.2).
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { type Clock, systemClock } from '@peaket/platform';
import type { RunbookAuditIntent, RunbookAuditResult, RunbookAuditSink } from '../domain/ports.js';

/** 감사 객체 이름의 앞부분. 날짜 경로를 두지 않는 까닭은 readResult가 명령 ID만 알기 때문이다(계획 §10 1) */
export const RUNBOOK_AUDIT_PREFIX = 'runbook/v1/';
/** 보존 기간 7년은 딱 7년 뒤 같은 날(달력)이다. 7×365일과 다르다(계획 §10 2, ADR-0341 결정 5) */
export const RUNBOOK_AUDIT_RETENTION_YEARS = 7;
/** 묶음 commandId는 UUID 꼴만 받는다. 빗금·`..`이 객체 경로를 바꾸지 않게 한다(계획 §3.1) */
const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function runbookAuditObjectKey(commandId: string, type: 'intent' | 'result'): string {
  return `${RUNBOOK_AUDIT_PREFIX}${commandId}/${type}.json`;
}

export interface S3RunbookAuditSinkOptions {
  readonly bucket: string;
  readonly region?: string;
  /** 흉내 서버(local·ci만, 조립하는 runbookAuditSinkFromEnv가 거른다) */
  readonly endpoint?: string;
  /** 시험이 바꿔 끼우는 클라이언트 */
  readonly client?: Pick<S3Client, 'send'>;
  /** 보존 기한을 재는 시계 */
  readonly clock?: Clock;
}

/** 달력 7년 뒤(UTC). 2024-02-29 + 7년 = 2031-03-01 */
export function runbookAuditRetainUntil(nowMs: number): Date {
  const d = new Date(nowMs);
  d.setUTCFullYear(d.getUTCFullYear() + RUNBOOK_AUDIT_RETENTION_YEARS);
  return d;
}

const assertCommandId = (commandId: string): void => {
  if (!COMMAND_ID.test(commandId)) throw new Error(`감사 객체 이름에 쓸 수 없는 명령 ID다: ${commandId}`);
};

const isMissing = (e: unknown): boolean => {
  const name = (e as { name?: unknown } | null)?.name;
  if (name === 'NoSuchKey' || name === 'NotFound' || name === 'NoSuchBucket') return true;
  const status = (e as { $metadata?: { httpStatusCode?: unknown } } | null)?.$metadata?.httpStatusCode;
  // 없는 버킷(404)도 '이전 결과 없음'으로 본다. 이어진 intent PUT이 실패해 CLI는 6으로 끝난다(fail closed)
  return status === 404;
};

export class S3RunbookAuditSink implements RunbookAuditSink {
  readonly #client: Pick<S3Client, 'send'>;
  readonly #clock: Clock;

  constructor(private readonly o: S3RunbookAuditSinkOptions) {
    if (!o.bucket) throw new Error('런북 감사 버킷 이름이 없다');
    this.#clock = o.clock ?? systemClock;
    this.#client =
      o.client ??
      (() => {
        const client = new S3Client({
          region: o.region ?? process.env.AWS_REGION ?? 'ap-northeast-2',
          retryMode: 'standard',
          maxAttempts: 3,
          ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
          requestHandler: { connectionTimeout: 1_000, requestTimeout: 2_000, throwOnRequestTimeout: true },
        });
        // SDK가 붙이는 명령 이름 표시(x-id)는 객체 이름·보존 판정에 쓰이지 않는다. 중계가 보는 실제 경로에서도 뺀다.
        // 서명(finalizeRequest)보다 앞인 build에서 빼야 SigV4의 정규 요청과 실제 요청이 어긋나지 않는다.
        client.middlewareStack.add(
          (next) => async (a: { request: unknown }) => {
            const request = a.request as { query?: Record<string, unknown> };
            if (request.query) delete request.query['x-id'];
            return next(a as never);
          },
          { step: 'build', priority: 'low', name: 'peaketStripS3XId' },
        );
        return client;
      })();
  }

  async writeIntent(i: RunbookAuditIntent): Promise<void> {
    await this.#put(i.commandId, 'intent', JSON.stringify(i));
  }

  async writeResult(r: RunbookAuditResult): Promise<void> {
    await this.#put(r.commandId, 'result', JSON.stringify(r));
  }

  async readResult(commandId: string): Promise<RunbookAuditResult | null> {
    assertCommandId(commandId);
    let out;
    try {
      out = await this.#client.send(new GetObjectCommand({ Bucket: this.o.bucket, Key: runbookAuditObjectKey(commandId, 'result') }));
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
    const text = (await out.Body?.transformToString('utf8')) ?? '';
    return JSON.parse(text) as RunbookAuditResult;
  }

  async #put(commandId: string, type: 'intent' | 'result', body: string): Promise<void> {
    assertCommandId(commandId);
    await this.#client.send(
      new PutObjectCommand({
        Bucket: this.o.bucket,
        Key: runbookAuditObjectKey(commandId, type),
        Body: body,
        ContentType: 'application/json',
        ChecksumAlgorithm: 'SHA256',
        ObjectLockMode: 'COMPLIANCE',
        ObjectLockRetainUntilDate: runbookAuditRetainUntil(this.#clock.now()),
      }),
    );
  }
}
