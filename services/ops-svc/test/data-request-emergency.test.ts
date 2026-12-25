// 허가서 없이 온 긴급 통신사실확인 요청(FR-034, POL-025, ADR-0549, control-tower §9 P1·P2). 원천은 외부 서비스라 가짜이고 상태 전이·저장소는 진짜다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { ComplianceDocuments } from '../src/modules/compliance/application/compliance-documents.js';
import { DataRequests } from '../src/modules/compliance/application/data-requests.js';
import { AuditCompliance } from '../src/modules/compliance/index.js';
import { actor, HOUR, iso, reauth, stage, T1, type Stage } from './data-request-retry-support.js';

const checks = { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false };
const emergency = { basis: 'LIFE_THREAT', letterChecked: true, identityChecked: true } as const;

const requestsOf = (s: Stage, emergencyOpen?: boolean) =>
  new DataRequests({
    records: s.records,
    audit: new AuditCompliance(s.chain),
    clock: s.clock,
    reauth,
    dataCounter: { countRows: async () => ({ ACCESS_LOGS: 1 }) },
    extractor: { extract: async () => ({ bytes: new TextEncoder().encode('at,ip\n'), mediaType: 'text/csv' }) } as never,
    blobs: s.blobs,
    ...(emergencyOpen === undefined ? {} : { emergencyOpen }),
  });
const input = (s: Stage, over: Record<string, unknown> = {}) => ({
  requester: 'POLICE' as const,
  agencyName: '서울경찰청',
  kind: 'CDR' as const,
  receivedAt: iso(s.clock.now() - HOUR),
  dueAt: iso(s.clock.now() + 48 * HOUR),
  legalBasis: '통신비밀보호법 제13조 제4항',
  purpose: '실종자 수색',
  subjects: [{ kind: 'ACCOUNT_ID' as const, value: T1 }],
  dataItems: ['ACCESS_LOGS' as const],
  checklist: checks,
  emergency,
  ...over,
});
const status = (code: number) => ({ status: code });

describe('ADR-0549 긴급 통신사실확인 요청', () => {
  test('C-T17 ⓔ 기본은 닫혀 있어 확인을 모두 마친 긴급 요청도 422이고 행이 남지 않는다', async () => {
    const s = stage();
    await expect(requestsOf(s).create(input(s), actor('operator'), randomUUID())).rejects.toMatchObject(status(422));
    await expect(requestsOf(s, false).create(input(s), actor('operator'), randomUUID())).rejects.toMatchObject(status(422));
    expect((await s.records.listDataRequests({ sort: 'LATEST', limit: 10 })).items).toEqual([]);
  });

  test('C-T17 ⓕ 열려 있어도 표지·신분 확인이 빠졌거나 통신사실확인자료가 아니거나 허가서가 이미 있으면 받지 않는다', async () => {
    const s = stage();
    const open = requestsOf(s, true);
    for (const over of [
      { emergency: { ...emergency, letterChecked: false } },
      { emergency: { ...emergency, identityChecked: false } },
      { kind: 'SUBSCRIBER' },
      { requester: 'AGENCY' },
      { checklist: { ...checks, courtWarrantAttached: true } },
      { emergency: undefined },
    ])
      await expect(open.create(input(s, over) as never, actor('operator'), randomUUID()), JSON.stringify(over)).rejects.toMatchObject(status(422));
  });

  test('C-T17 ⓖ 요청자가 아닌 commander가 승인해야 내고, 설정을 도로 닫으면 승인도 막힌다', async () => {
    const s = stage();
    const open = requestsOf(s, true);
    const operator = actor('operator');
    const { requestId } = await open.create(input(s, { emergency: { ...emergency, basis: 'OTHER' } }) as never, operator, randomUUID());
    await open.requestExtraction(requestId, { dataItems: ['ACCESS_LOGS'], reason: '마지막 접속 확인' }, operator, operator.accountId);
    const commander = actor('commander');
    await expect(open.approve(requestId, { ...operator, role: 'commander' }, operator.accountId)).rejects.toMatchObject(status(403));
    await expect(requestsOf(s, false).approve(requestId, commander, commander.accountId)).rejects.toMatchObject(status(409));
    expect(await open.approve(requestId, commander, commander.accountId)).toMatchObject({ emergency: { basis: 'OTHER', warrantReceived: false } });
  });

  test('C-T17 ⓘ 승인하거나 뽑은 뒤 설정을 닫으면 다시 뽑기·추출 요청·제출이 모두 막히고 상태가 그대로다', async () => {
    const s = stage();
    const open = requestsOf(s, true);
    const closed = requestsOf(s, false);
    const operator = actor('operator');
    const make = async (over: Record<string, unknown>) => {
      const { requestId } = await open.create(input(s) as never, operator, randomUUID());
      const r = (await s.records.findDataRequest(requestId))!;
      expect(await s.records.saveDataRequest({ ...r, ...over, updatedAtMs: s.clock.now() - 24 * HOUR, version: r.version + 1 }, r.version)).toBe(true);
      return requestId;
    };
    const statusOf = async (id: string) => (await s.records.findDataRequest(id))!.status;
    const received = await make({});
    await expect(closed.requestExtraction(received, { dataItems: ['ACCESS_LOGS'], reason: '마지막 접속 확인' }, operator, operator.accountId)).rejects.toMatchObject(status(409));

    const extraction = { dataItems: ['ACCESS_LOGS'], reason: '확인', requestedAtMs: s.clock.now(), requestedBy: operator.accountId, requesterRole: 'operator', approvalExpiresAtMs: s.clock.now() + HOUR };
    const approved = await make({ status: 'APPROVED', extraction });
    expect(await closed.retryExtractions()).toEqual({ picked: 0, extracted: 0, failed: 0 });
    expect(await statusOf(approved)).toBe('APPROVED');

    const sha = 'ab'.repeat(32);
    const extracted = await make({ status: 'EXTRACTED', extraction, submissionSha256: new Uint8Array(Buffer.from(sha, 'hex')) });
    const submission = { recipient: '서울경찰청', channel: '직접 전달', submittedAt: iso(s.clock.now()), fileSha256: sha };
    await expect(closed.submit(extracted, submission as never, operator)).rejects.toMatchObject(status(409));
    expect(await statusOf(extracted)).toBe('EXTRACTED');
    // 이미 만든 제출 파일도 설정을 닫으면 내려받지 못한다
    const documentId = randomUUID();
    await s.blobs.put('emergency-file', new TextEncoder().encode('at,ip\n'));
    await s.records.insertDocument({
      documentId, ownerKind: 'DATA_REQUEST', ownerId: extracted, kind: 'SUBMISSION_FILE', mediaType: 'text/csv', sizeBytes: 6,
      sha256: sha, scanStatus: 'CLEAN', originalName: 'data.csv', objectKey: 'emergency-file', uploadedBy: operator.accountId, uploadedAtMs: s.clock.now(),
    } as never);
    const documents = (emergencyOpen: boolean) => new ComplianceDocuments({ records: s.records, blobs: s.blobs, audit: new AuditCompliance(s.chain), clock: s.clock, emergencyOpen } as never);
    await expect(documents(false).download(documentId, operator as never, { sourceIp: '203.0.113.1' })).rejects.toMatchObject(status(409));
    expect((await documents(true).download(documentId, operator as never, { sourceIp: '203.0.113.1' })).bytes).toHaveLength(6);
    expect(await open.submit(extracted, submission as never, operator)).toMatchObject({ status: 'SUBMITTED' });
  });

  test('C-T17 ⓗ 폐기 요구는 낸 긴급 요청에 한 번만 적고, 허가서 원본이 올라온 건에는 적지 않는다', async () => {
    const s = stage();
    const open = requestsOf(s, true);
    const operator = actor('operator');
    const demand = { demandedAt: iso(s.clock.now()), note: '사이버수사과에 전자우편으로 요구' };
    const submitted = async () => {
      const { requestId } = await open.create(input(s) as never, operator, randomUUID());
      const r = (await s.records.findDataRequest(requestId))!;
      expect(await s.records.saveDataRequest({ ...r, status: 'SUBMITTED', version: r.version + 1 }, r.version)).toBe(true);
      return requestId;
    };
    const received = (await open.create(input(s) as never, operator, randomUUID())).requestId;
    await expect(open.demandDisposal(received, demand, operator)).rejects.toMatchObject(status(409));

    const id = await submitted();
    expect(await open.demandDisposal(id, demand, operator)).toMatchObject({ emergency: { disposalDemandedAt: demand.demandedAt, disposalNote: demand.note } });
    await expect(open.demandDisposal(id, demand, operator)).rejects.toMatchObject(status(409));

    const withWarrant = await submitted();
    await s.records.insertDocument({
      documentId: randomUUID(), ownerKind: 'DATA_REQUEST', ownerId: withWarrant, kind: 'COURT_WARRANT', mediaType: 'application/pdf', sizeBytes: 1,
      sha256: 'a'.repeat(64), scanStatus: 'CLEAN', originalName: 'warrant.pdf', objectKey: 'k', uploadedBy: operator.accountId, uploadedAtMs: s.clock.now(),
    } as never);
    await expect(open.demandDisposal(withWarrant, demand, operator)).rejects.toMatchObject(status(409));
  });
});
