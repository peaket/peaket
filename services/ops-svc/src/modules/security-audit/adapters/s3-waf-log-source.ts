// WAF 로그 S3 어댑터(F-09-6-t1, BOT-140, 시험 S441-06).
// 정본: docs/review/plans/F-09-6-t1.md §1.2 C·§5.3, ADR-0139 결정 8, ADR-0441 결정 1.
// 실제 AWS 호출은 job 진입점이 만든 S3WafLogStore만 한다. 이 파일 위쪽의 S3WafLogSource는 좁은 포트만 받아 시험한다.
import { gunzipSync } from 'node:zlib';
import { GetObjectCommand, ListObjectsV2Command, type S3Client } from '@aws-sdk/client-s3';

export interface WafLogObject {
  readonly key: string;
  readonly lastModifiedMs: number;
}

/** S3 목록·읽기 포트. 가짜 저장소가 이 모양만 흉내 낸다. */
export interface WafLogStore {
  list(prefix: string): Promise<readonly WafLogObject[]>;
  get(key: string): Promise<Uint8Array>;
}

export interface WafLogWindow {
  readonly objects: number;
  readonly lines: string[];
}

export interface S3WafLogSourceOptions {
  readonly store: WafLogStore;
  readonly prefix: string;
}

/** 창 안 오브젝트만 읽어 JSONL 줄로 푼다. gzip은 메모리에서 풀고 깨지면 실패한다. */
export class S3WafLogSource {
  private readonly store: WafLogStore;
  private readonly prefix: string;

  constructor(options: S3WafLogSourceOptions) {
    this.store = options.store;
    this.prefix = options.prefix;
  }

  async readWindow(window: { fromMs: number; toMs: number }): Promise<WafLogWindow> {
    const listed = await this.store.list(this.prefix);
    const objects = listed
      .filter((object) => object.key.startsWith(this.prefix))
      .filter((object) => object.lastModifiedMs >= window.fromMs && object.lastModifiedMs <= window.toMs)
      .sort((a, b) => a.key.localeCompare(b.key));

    const lines: string[] = [];
    for (const object of objects) {
      const body = await this.store.get(object.key);
      const text = object.key.endsWith('.gz')
        ? gunzipSync(Buffer.from(body)).toString('utf8')
        : Buffer.from(body).toString('utf8');
      for (const line of text.split(/\r?\n/)) if (line.trim().length > 0) lines.push(line);
    }
    return { objects: objects.length, lines };
  }
}

export interface S3WafLogStoreOptions {
  readonly client: S3Client;
  readonly bucket: string;
}

/** 실제 S3 목록·읽기. job 진입점만 만든다(AWS 계정이 필요한 T4 경계). */
export class S3WafLogStore implements WafLogStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(options: S3WafLogStoreOptions) {
    this.client = options.client;
    this.bucket = options.bucket;
  }

  async list(prefix: string): Promise<WafLogObject[]> {
    const out: WafLogObject[] = [];
    let continuationToken: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ...(continuationToken === undefined ? {} : { ContinuationToken: continuationToken }),
        }),
      );
      for (const item of page.Contents ?? []) {
        if (!item.Key) continue;
        out.push({ key: item.Key, lastModifiedMs: item.LastModified?.getTime() ?? 0 });
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);
    return out;
  }

  async get(key: string): Promise<Uint8Array> {
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!object.Body) throw new Error(`WAF 로그 객체 본문이 없다: ${key}`);
    return object.Body.transformToByteArray();
  }
}
