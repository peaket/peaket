// 법정 원본 버킷에 S3 Object Lock을 걸지 않는다(docs/infra.md §9 '법정 원본 버킷', ADR-0579 결정 11).
// 잠그면 보존 기한이 지난 파일을 지우지 못한다. 그래서 잠글 수 있는 버킷을 목록으로 정하고, 목록 밖의 잠금은 막는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8').replaceAll('\r\n', '\n');

/** 잠그기로 정한 버킷. 새로 잠그려면 docs/infra.md §9에 까닭을 적고 여기에 더한다 */
const LOCKED = ['infra/modules/runbook-breakglass/main.tf audit', 'infra/stacks/staging/observability.tf access_log_copy'];

/** Object Lock을 켜거나 보존 기간을 거는 자리: '파일 버킷 자원 이름' */
function lockedBuckets(file, hcl) {
  const code = hcl.replace(/^\s*(#|\/\/).*$/gm, '');
  const found = new Set();
  for (const block of code.split(/^(?=resource\s)/m)) {
    const [, type, name] = /^resource\s+"([^"]+)"\s+"([^"]+)"/.exec(block) ?? [];
    if (type === 'aws_s3_bucket' && /^\s*object_lock_enabled\s*=\s*(?!false\b)\S/m.test(block)) found.add(`${file} ${name}`);
    if (type === 'aws_s3_bucket_object_lock_configuration') found.add(`${file} ${/\bbucket\s*=\s*aws_s3_bucket\.([a-z0-9_]+)/.exec(block)?.[1] ?? name}`);
  }
  return [...found];
}

test('ADR-0579 법정 원본 버킷 ① 잠근 버킷은 정해 둔 둘뿐이고 법정 원본 버킷은 그 안에 없다', () => {
  const files = globSync('infra/**/*.tf', { cwd: ROOT, exclude: (f) => String(f?.name ?? f).endsWith('.terraform') }).map((f) => f.replaceAll('\\', '/'));
  assert.ok(files.length > 10);
  assert.deepEqual(files.flatMap((f) => lockedBuckets(f, read(f))).sort(), [...LOCKED].sort());
  assert.ok(!LOCKED.some((b) => /compliance/i.test(b)));
});

test('ADR-0579 법정 원본 버킷 ② 검사는 켜기와 보존 기간 걸기를 모두 잡고, 끈 것과 주석은 잡지 않는다', () => {
  const bucket = (line) => `resource "aws_s3_bucket" "compliance" {\n  bucket = "x"\n  ${line}\n}\n`;
  assert.deepEqual(lockedBuckets('a.tf', bucket('object_lock_enabled = true')), ['a.tf compliance']);
  assert.deepEqual(lockedBuckets('a.tf', bucket('object_lock_enabled = var.lock')), ['a.tf compliance']);
  assert.deepEqual(lockedBuckets('a.tf', bucket('object_lock_enabled = false')), []);
  assert.deepEqual(lockedBuckets('a.tf', bucket('# object_lock_enabled = true')), []);
  assert.deepEqual(lockedBuckets('a.tf', 'resource "aws_s3_bucket_object_lock_configuration" "x" {\n  bucket = aws_s3_bucket.compliance.id\n}\n'), ['a.tf compliance']);
});

test('ADR-0579 법정 원본 버킷 ③ 파일을 넣는 코드도 객체마다 잠그지 않고, 정본이 걸지 않는다고 적는다', () => {
  assert.doesNotMatch(read('services/ops-svc/src/modules/compliance/adapters/s3-compliance-document-blobs.ts'), /ObjectLock/);
  const row = read('docs/infra.md').split('\n').find((l) => l.startsWith('| 법정 원본 버킷'));
  assert.match(row ?? '', /Object Lock은 걸지 않는다/);
});
