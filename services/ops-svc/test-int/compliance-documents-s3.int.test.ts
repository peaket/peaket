// 법정 원본의 악성 코드 검사와 파일 지우기를 흉내 S3(moto 5.2.5)와 로컬 모의 검사기로 끝까지 본다(ADR-0579, C-T56, ASVS v5.0.0-5.4.3).
// 모의 검사기(tools/local/mock-malware-scanner.mjs)는 운영의 관리형 검사와 같은 태그를 객체에 붙인다. 실제 관리형 검사는 비용이 들어 켜지 않았고 여기서 보지 않는다.
import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { CreateBucketCommand, ListObjectVersionsCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3';
import { fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { ComplianceDocumentScanJob } from '../src/jobs/compliance-document-scan.js';
import { ComplianceDocuments, complianceScannerFromEnv, MemoryComplianceNoticeStore, MemoryComplianceRecords, S3ComplianceDocumentBlobs } from '../src/modules/compliance/index.js';

const BUCKET = 'peaket-compliance-it';
const REGION = 'ap-northeast-2';
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();
const SCANNER = join(import.meta.dirname, '..', '..', '..', 'tools', 'local', 'mock-malware-scanner.mjs');
const mockScan = () => JSON.parse(execFileSync(process.execPath, [SCANNER, '--endpoint', endpoint, '--bucket', BUCKET, '--once'], { encoding: 'utf8', timeout: 60_000 }));
const NAME = process.env.PEAKET_TEST_CONTAINER_PREFIX ? ['--name', `${process.env.PEAKET_TEST_CONTAINER_PREFIX}moto-${randomUUID().slice(0, 8)}`] : [];

let moto = '';
let endpoint = '';
let s3: S3Client;

beforeAll(async () => {
  moto = docker(['run', '-d', '--rm', ...NAME, '-p', '127.0.0.1::5000', 'motoserver/moto:5.2.5']);
  const mapped = docker(['port', moto, '5000/tcp']).split('\n')[0]!;
  endpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  // moto가 요청을 받을 때까지(beforeAll에서는 expect.poll을 쓸 수 없다)
  const deadline = Date.now() + 60_000;
  while (!(await fetch(endpoint).then((r) => r.ok, () => false))) {
    if (Date.now() > deadline) throw new Error('moto가 뜨지 않았다');
    await new Promise((r) => setTimeout(r, 300));
  }
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  vi.stubEnv('AWS_REGION', REGION);
  s3 = new S3Client({ endpoint, region: REGION, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  await s3.send(new CreateBucketCommand({ Bucket: BUCKET, CreateBucketConfiguration: { LocationConstraint: REGION } }));
}, 180_000);
afterAll(() => {
  vi.unstubAllEnvs();
  s3?.destroy();
  if (moto) docker(['rm', '-f', '-v', moto]);
});

const pdf = (body: string) => Buffer.from(`%PDF-1.7\n${body}`);

describe('법정 원본 저장소와 검사 태그(moto)', () => {
  test('C-T56 ① ⑥ [ASVS v5.0.0-5.4.3] 태그가 붙기 전에는 검사 대기이고, 정비 작업이 태그를 읽어 정상은 내려받기를 열고 악성은 막고 SEV2를 한 건 연다', async () => {
    const records = new MemoryComplianceRecords();
    const alerts: { eventKey: string; severity: string }[] = [];
    const audits: string[] = [];
    const clock = fakeClock({ now: Date.parse('2026-12-25T03:00:00.000Z') });
    const scanner = complianceScannerFromEnv({ PEAKET_COMPLIANCE_SCANNER: 's3-tag', PEAKET_COMPLIANCE_BUCKET: BUCKET, PEAKET_COMPLIANCE_S3_ENDPOINT: endpoint })!;
    const documents = new ComplianceDocuments({
      records,
      notices: new MemoryComplianceNoticeStore(),
      blobs: new S3ComplianceDocumentBlobs({ bucket: BUCKET, endpoint }),
      scanner,
      audit: { record: async () => undefined, event: async (e: { action: string }) => void audits.push(e.action) } as never,
      clock,
      alerts: { handle: async (a: { eventKey: string; severity: string }) => void alerts.push(a), resolve: async () => undefined } as never,
    });
    const actor = { accountId: randomUUID(), role: 'operator' };
    const requestId = randomUUID();
    vi.spyOn(records, 'findDataRequest').mockResolvedValue({ requestId } as never);
    const put = async (body: string) => ((await documents.upload('DATA_REQUEST', requestId, { kind: 'OFFICIAL_LETTER', fileName: '공문.pdf', bytes: pdf(body) }, actor)) as { documentId: string }).documentId;
    const good = await put('정상 공문');
    const bad = await put(EICAR);
    const job = new ComplianceDocumentScanJob(documents, { warn: () => undefined } as never);

    await job.runOnce();
    expect([(await records.findDocument(good))!.scanStatus, (await records.findDocument(bad))!.scanStatus]).toEqual(['PENDING', 'PENDING']);
    await expect(documents.download(good, actor, { sourceIp: '203.0.113.9' })).rejects.toMatchObject({ status: 409 });

    expect(mockScan()).toMatchObject({ tagged: 2 });
    await job.runOnce();
    await job.runOnce();
    expect([(await records.findDocument(good))!.scanStatus, (await records.findDocument(bad))!.scanStatus]).toEqual(['CLEAN', 'THREAT']);
    expect(Buffer.from((await documents.download(good, actor, { sourceIp: '203.0.113.9' })).bytes)).toEqual(pdf('정상 공문'));
    await expect(documents.download(bad, actor, { sourceIp: '203.0.113.9' })).rejects.toMatchObject({ status: 409 });
    expect(alerts.map((a) => [a.severity, a.eventKey])).toEqual([['SEV2', bad]]);
    expect(audits.filter((a) => a === 'DOCUMENT_SCANNED')).toHaveLength(2);
  });

  test('FILE ⑤ [ASVS v5.0.0-14.2.7] 판을 남기는 버킷에서도 그 파일의 판을 모두 지우고, 앞부분이 같은 다른 파일은 남기며, 다시 불러도 성공이다', async () => {
    const bucket = 'peaket-compliance-versioned-it';
    await s3.send(new CreateBucketCommand({ Bucket: bucket, CreateBucketConfiguration: { LocationConstraint: REGION } }));
    await s3.send(new PutBucketVersioningCommand({ Bucket: bucket, VersioningConfiguration: { Status: 'Enabled' } }));
    const blobs = new S3ComplianceDocumentBlobs({ bucket, endpoint });
    const key = `compliance/data-requests/${randomUUID()}/a`;
    await blobs.put(key, Buffer.from('1'));
    await blobs.put(key, Buffer.from('2'));
    await blobs.put(`${key}b`, Buffer.from('남는 것'));
    await blobs.dispose(key);
    await blobs.dispose(key);
    const rest = await s3.send(new ListObjectVersionsCommand({ Bucket: bucket }));
    expect([...(rest.Versions ?? []), ...(rest.DeleteMarkers ?? [])].map((v) => v.Key)).toEqual([`${key}b`]);
  });
});
