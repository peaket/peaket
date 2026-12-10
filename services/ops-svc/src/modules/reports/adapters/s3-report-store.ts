// 관제 공연 리포트 저장소: 리포트 버킷(peaket-analytics-reports, docs/data.md 저장소 목록)의 reports/{eventId}/{stage}.md·.json.
// 정본: docs/features/analytics.md §8.2 '생성 작업' [가정](.md 먼저·같은 이름의 .json 나중, JSON이 있어야 판이 있다),
// docs/security/asvs/analytics.md 5.3.2(키는 서버가 만든 값만: 회차 UUID, 단계 R0~R3). 로컬·CI는 흉내 S3(moto) 주소를 받는다.
// - JSON 객체는 계약 EventReport 그대로다. 저장 판의 generatedAtMs는 그 generatedAt에서 되읽는다.
// - 없는 객체(NoSuchKey·404)는 '판 없음'(null)이고, 그 밖의 버킷 오류는 던진다(응용이 503으로 바꾼다).
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { ReportStore } from '../domain/ports.js';
import { REPORT_STAGES, type ReportView, type StoredReport } from '../domain/report.js';

export interface S3ReportStoreOptions {
  readonly bucket: string;
  readonly client: Pick<S3Client, 'send'>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isNotFound = (e: unknown): boolean => {
  const x = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return x?.name === 'NoSuchKey' || x?.name === 'NotFound' || x?.$metadata?.httpStatusCode === 404;
};

/** 서버가 만든 값만 키에 쓴다. 회차는 소문자 UUID, 단계는 R0~R3. 그 밖은 요청을 보내기 전에 던진다 */
function keyBase(eventId: string, stage: string): string {
  if (!UUID.test(eventId)) throw new RangeError('리포트 키의 회차 ID가 UUID가 아니다');
  if (!(REPORT_STAGES as readonly string[]).includes(stage)) throw new RangeError('리포트 키의 단계가 R0~R3이 아니다');
  return `reports/${eventId}/${stage}`;
}

export class S3ReportStore implements ReportStore {
  readonly #bucket: string;
  readonly #client: Pick<S3Client, 'send'>;

  constructor(o: S3ReportStoreOptions) {
    if (!o.bucket) throw new Error('리포트 버킷 이름이 없다');
    this.#bucket = o.bucket;
    this.#client = o.client;
  }

  async get(eventId: string, stage: string): Promise<StoredReport | null> {
    const base = keyBase(eventId, stage);
    const json = await this.#read(`${base}.json`);
    if (json === null) return null;
    const markdown = await this.#read(`${base}.md`);
    if (markdown === null) return null;
    const report = JSON.parse(json) as ReportView;
    const generatedAtMs = Date.parse(report.generatedAt ?? '');
    if (!Number.isFinite(generatedAtMs)) throw new Error('저장된 리포트 JSON의 generatedAt 모양이 다르다');
    return { eventId, stage, generatedAtMs, report, markdown };
  }

  /** Markdown을 먼저, 같은 이름의 JSON을 나중에 쓴다. JSON이 판이 있다는 표시다 */
  async put(stored: StoredReport): Promise<void> {
    const base = keyBase(stored.eventId, stored.stage);
    await this.#write(`${base}.md`, stored.markdown, 'text/markdown; charset=utf-8');
    await this.#write(`${base}.json`, JSON.stringify(stored.report), 'application/json');
  }

  async #read(key: string): Promise<string | null> {
    try {
      const out = await this.#client.send(new GetObjectCommand({ Bucket: this.#bucket, Key: key }));
      return out.Body ? await out.Body.transformToString('utf-8') : null;
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  async #write(key: string, body: string, contentType: string): Promise<void> {
    const bytes = Buffer.from(body, 'utf8');
    await this.#client.send(new PutObjectCommand({ Bucket: this.#bucket, Key: key, Body: bytes, ContentLength: bytes.byteLength, ContentType: contentType }));
  }
}
