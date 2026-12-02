// F-10-2 S3 공개 파생본의 If-None-Match 실제 옵션(계획 docs/review/plans/F-10-2.md §3,
// docs/data.md §1 S3 공개 정적 객체, ASVS v5.0.0-5.3.1·5.4.1, IR-09).
// 주석 낱말이 아니라 PutObject 명령에 IfNoneMatch '*'가 실리는지, 대역이 그 머리를 무시해도
// 저장소가 먼저 있는 키를 확인해 덮어쓰지 않는지 본다. Docker 없이 도는 S3Client 대역 시험이다.
import { HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { describe, expect, test } from 'vitest';
import { S3ImageObjectStore } from '../src/modules/catalog/adapters/image-store-s3.js';

const BUCKET = 'peaket-image';
const ID = '019b0000-0000-7000-8000-000000000010';
const KEY = `production/${ID}/320.webp`;

function notFound(): Error {
  return Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
}

/** If-None-Match를 무시하는 S3 대역. 조건 머리를 보내지 않는 구현이면 둘째 쓰기가 그대로 덮어쓴다. */
function ignoringClient(): { client: Pick<S3Client, 'send'>; objects: Map<string, Uint8Array>; puts: PutObjectCommand[] } {
  const objects = new Map<string, Uint8Array>();
  const puts: PutObjectCommand[] = [];
  const client = {
    async send(command: unknown) {
      if (command instanceof PutObjectCommand) {
        puts.push(command);
        objects.set(command.input.Key!, command.input.Body as Uint8Array);
        return {};
      }
      if (command instanceof HeadObjectCommand) {
        const bytes = objects.get(command.input.Key!);
        if (!bytes) throw notFound();
        return { ContentLength: bytes.length };
      }
      throw new Error(`뜻밖의 S3 명령: ${String((command as { constructor?: { name?: string } }).constructor?.name)}`);
    },
  } as unknown as Pick<S3Client, 'send'>;
  return { client, objects, puts };
}

describe('F-10-2 S3 공개 파생본 덮어쓰기 방지', () => {
  test('F-10-2 공개 위치 쓰기는 If-None-Match: *를 싣고, 대역이 무시해도 있는 키를 덮어쓰지 않는다 [ASVS v5.0.0-5.3.1] [ASVS v5.0.0-5.4.1]', async () => {
    const { client, objects, puts } = ignoringClient();
    const store = new S3ImageObjectStore({ bucket: BUCKET, region: 'ap-northeast-2', client });
    const first = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
    await store.putPublic(KEY, first, 'image/webp');
    expect(puts).toHaveLength(1);
    expect(puts[0]!.input.IfNoneMatch, 'If-None-Match: *가 명령에 없다').toBe('*');
    expect(puts[0]!.input.ContentType).toBe('image/webp');

    const second = new Uint8Array([9, 9, 9]);
    await expect(store.putPublic(KEY, second, 'image/webp')).rejects.toThrow();
    expect(objects.get(KEY), '공개 파생본을 덮어썼다').toEqual(first);
  });
});
