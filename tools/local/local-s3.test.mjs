// 로컬 파일 저장소 대역(local-s3.mjs)을 ops-svc가 쓰는 실제 저장소 어댑터로 부른다. 실행: node --test tools/local/local-s3.test.mjs (ops-svc 빌드 뒤)
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startLocalS3 } from './local-s3.mjs';

const S3 = createRequire(new URL('../../services/ops-svc/package.json', import.meta.url))('@aws-sdk/client-s3');
const EICAR = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join('');

async function stage(t) {
  const root = mkdtempSync(join(tmpdir(), 'peaket-local-s3-'));
  const open = () => startLocalS3({ root, scanBuckets: ['scanned'], env: { PEAKET_ENV: 'local' } });
  const s3 = await open();
  t.after(async () => {
    await s3.close();
    rmSync(root, { recursive: true, force: true });
  });
  const clientOf = (url) => new S3.S3Client({ region: 'ap-northeast-2', endpoint: url, forcePathStyle: true, credentials: { accessKeyId: 'local', secretAccessKey: 'local' }, requestChecksumCalculation: 'WHEN_REQUIRED' });
  return { root, open, url: s3.url, clientOf, client: clientOf(s3.url) };
}
const bytesOf = async (out) => Buffer.from(await out.Body.transformToByteArray());

test('C-T62 로컬 파일 저장소 ① 넣은 파일을 그대로 읽고, 저장소를 다시 켜도 남는다', async (t) => {
  const s = await stage(t);
  const body = Buffer.from([0, 1, 2, 250, 251]);
  await s.client.send(new S3.PutObjectCommand({ Bucket: 'plain', Key: '원본/../a b.pdf', Body: body, ContentType: 'application/pdf', ServerSideEncryption: 'AES256' }));
  const again = await s.open();
  t.after(() => again.close());
  const out = await s.clientOf(again.url).send(new S3.GetObjectCommand({ Bucket: 'plain', Key: '원본/../a b.pdf' }));
  assert.deepEqual(await bytesOf(out), body);
  assert.equal(out.ContentType, 'application/pdf');
  assert.equal(existsSync(join(s.root, 'a b.pdf')), false);
});

test('C-T62 로컬 파일 저장소 ② 검사하는 버킷만 검사 결과 태그가 붙고, 시험용 악성 파일은 위협이다', async (t) => {
  const { client } = await stage(t);
  const tag = async (Bucket, Key, Body) => {
    await client.send(new S3.PutObjectCommand({ Bucket, Key, Body: Buffer.from(Body) }));
    return (await client.send(new S3.GetObjectTaggingCommand({ Bucket, Key }))).TagSet;
  };
  assert.deepEqual(await tag('scanned', 'ok', 'hello'), [{ Key: 'GuardDutyMalwareScanStatus', Value: 'NO_THREATS_FOUND' }]);
  assert.deepEqual(await tag('scanned', 'bad', EICAR), [{ Key: 'GuardDutyMalwareScanStatus', Value: 'THREATS_FOUND' }]);
  assert.deepEqual(await tag('plain', 'ok', 'hello') ?? [], []);
});

test('FX-T20 로컬 파일 저장소 ③ 없을 때만 넣기와 법적 보존을 지킨다', async (t) => {
  const { client } = await stage(t);
  const once = (Body) => client.send(new S3.PutObjectCommand({ Bucket: 'evidence', Key: 'case/1', Body: Buffer.from(Body), ObjectLockLegalHoldStatus: 'ON', ChecksumAlgorithm: 'SHA256', IfNoneMatch: '*' }));
  await once('first');
  await assert.rejects(once('second'), { name: 'PreconditionFailed' });
  const { Versions } = await client.send(new S3.ListObjectVersionsCommand({ Bucket: 'evidence', Prefix: 'case/' }));
  assert.equal(Versions.length, 1);
  const version = { Bucket: 'evidence', Key: 'case/1', VersionId: Versions[0].VersionId };
  await assert.rejects(client.send(new S3.DeleteObjectCommand(version)), { name: 'AccessDenied' });
  await client.send(new S3.PutObjectLegalHoldCommand({ ...version, LegalHold: { Status: 'OFF' } }));
  await client.send(new S3.DeleteObjectCommand(version));
  await assert.rejects(client.send(new S3.GetObjectCommand({ Bucket: 'evidence', Key: 'case/1' })), { name: 'NoSuchKey' });
});

test('C-T62 로컬 파일 저장소 ④ 로컬이 아니면 뜨지 않는다', async () => {
  await assert.rejects(startLocalS3({ root: tmpdir(), env: { PEAKET_ENV: 'prod' } }), /local·ci/);
});
