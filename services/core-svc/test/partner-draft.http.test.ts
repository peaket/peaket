// 받는 층: 내 계정의 임시저장(openapi listPartnerDrafts·getPartnerDraft·putPartnerDraft·deletePartnerDraft, ADR-0607). 사례는 통합 시험과 함께 쓴다.
import 'reflect-metadata';
import { createService } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, MemoryImageObjectStore } from '../src/modules/catalog/index.js';
import { bodyOf, draftCalls, draftCases, type DraftDriver, processingInto } from './partner-draft-contract.js';
import { FakeIdentity, logSinkUnit, testMedia } from './support.js';

let d: DraftDriver;
const log = logSinkUnit();

beforeAll(async () => {
  const identity = new FakeIdentity();
  const repo = new MemoryCatalogRepository();
  const objects = new MemoryImageObjectStore();
  const svc = await createService({ name: 'core-svc', module: AppModule.register({ memory: true, catalog: repo, media: testMedia({ store: objects, processing: processingInto(objects) }) }), env: { PEAKET_ENV: 'ci' }, adminAuthz: identity, logDestination: log.stream });
  const production = async (promoterId: string) => {
    const id = randomUUID();
    repo.productions.set(id, { id, promoterId, placeId: null, title: '겨울 콘서트', genre: '콘서트', saleReview: 'DRAFT', saleApprovedAt: null });
    return id;
  };
  d = { svc, identity, objects, seller: async () => randomUUID(), production };
});
afterAll(async () => {
  await d?.svc.close();
});

describe('ADR-0607 임시저장(메모리)', () => {
  test.each(draftCases)('$name', ({ run }) => run(d));

  test('PD-35 기록에는 초안 ID와 판만 남고 파트너가 적은 글은 남지 않는다 [ASVS v5.0.0-16.2.5]', async () => {
    const me = d.identity.partner(await d.seller());
    const id = randomUUID();
    await draftCalls(d).put(me, id, 0, bodyOf({ title: '비밀로 준비하는 공연' }));
    expect(log.lines().find((l) => l.event === 'partner_draft_saved' && l.draftId === id)).toMatchObject({ version: 1, hasSeatmap: true });
    expect(log.text()).not.toContain('비밀로 준비하는');
  });
});
