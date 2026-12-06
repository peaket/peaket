// F-04-21 결정 기록 계약 시험(계획 docs/review/plans/F-04-21-decisions.md §2·§5.2).
// 정본: docs/api/openapi.yaml의 /v1/ops/decisions·/v1/ops/decisions/{decisionId},
// DecisionRecord·DecisionRecordInput, x-peaket-problem-types, docs/api/guidelines.md §4·§6·§12.
// 계약 원본을 직접 읽으므로 생성물이 없어도 계약 자체가 틀리면 실패한다.
// 기준 트리에는 단건 GET·version·required·minProperties·새 오류 이름이 없어 단언으로 실패한다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';

type Json = Record<string, any>;

const OPENAPI = fileURLToPath(new URL('../../../docs/api/openapi.yaml', import.meta.url));
const doc = parse(readFileSync(OPENAPI, 'utf8')) as Json;
const paths = doc.paths as Json;
const schemas = doc.components.schemas as Json;
const parameters = doc.components.parameters as Json;
const headers = doc.components.headers as Json;
const problemTypes = doc['x-peaket-problem-types'].types as Json;

const listPath = paths['/v1/ops/decisions'] as Json;
const detailPath = paths['/v1/ops/decisions/{decisionId}'] as Json;
const record = schemas.DecisionRecord as Json;
const input = schemas.DecisionRecordInput as Json;

const response = (op: Json, code: string): Json => {
  const r = op?.responses?.[code];
  expect(r, `${code} 응답이 없다`).toBeDefined();
  return r as Json;
};

const resolve = (value: Json | undefined): Json | undefined => {
  if (!value?.$ref) return value;
  const parts = String(value.$ref).replace(/^#\//, '').split('/');
  return parts.reduce<Json | undefined>((o, k) => (o ? (o[k] as Json | undefined) : undefined), doc);
};

const headerOf = (r: Json, name: string): Json | undefined => resolve((r.headers as Json | undefined)?.[name]);

const expectStrongEtag = (r: Json, where: string): void => {
  const h = headerOf(r, 'ETag');
  expect(h, `${where}: ETag 머리가 없다`).toBeDefined();
  const description = String(h?.description ?? '');
  expect(description, `${where}: ETag가 강한 태그가 아니다`).toContain('강한');
};

const expectNoStore = (r: Json, where: string): void => {
  const h = headerOf(r, 'Cache-Control');
  expect(h, `${where}: Cache-Control 머리가 없다`).toBeDefined();
  expect(h?.schema?.enum ?? [], `${where}: Cache-Control이 no-store가 아니다`).toContain('no-store');
};

const hasParam = (op: Json, name: string): Json | undefined =>
  (op.parameters as Json[] | undefined)?.find((p) => {
    const resolved = resolve(p);
    return resolved?.name === name;
  });

describe('F-04-21 결정 기록 계약', () => {
  test('F-04-21 결정 계약은 단건 GET·역할·no-store·강한 ETag를 가진다', () => {
    expect(detailPath?.get, '/v1/ops/decisions/{decisionId} GET이 아직 없다').toBeDefined();
    const get = detailPath.get as Json;
    expect(get.operationId).toBe('getOpsDecision');
    expect(get['x-peaket-roles']).toEqual(expect.arrayContaining(['viewer', 'operator', 'commander']));
    expect(get['x-peaket-roles']).toHaveLength(3);

    const ok = response(get, '200');
    expectStrongEtag(ok, 'GET 200');
    expectNoStore(ok, 'GET 200');
    expect(response(get, '403')).toBeDefined();
    const notFound = response(get, '404');
    expect(String(notFound.description ?? '')).toContain('not-found');

    for (const code of ['400', '403']) expect(response(listPath.get as Json, code), `GET 목록 ${code} 응답이 없다`).toBeDefined();
    const listOk = response(listPath.get as Json, '200');
    expectNoStore(listOk, 'GET 목록 200');
  });

  test('F-04-21 결정 기록 스키마는 version·필수 칸·기대 효과 필수 칸을 가진다', () => {
    expect(record?.properties?.version, 'DecisionRecord.version이 아직 없다').toBeDefined();
    expect(record.properties.version).toMatchObject({ type: 'integer', minimum: 1, readOnly: true });

    const recordRequired = [
      'decisionId',
      'eventId',
      'triggerRule',
      'triggerStage',
      'kind',
      'summary',
      'decision',
      'evidenceStrength',
      'expectedEffect',
      'revertCondition',
      'partnerResponse',
      'status',
      'decidedBy',
      'decidedAt',
      'version',
    ];
    expect(record.required, 'DecisionRecord.required가 아직 없다').toEqual(expect.arrayContaining(recordRequired));
    expect(record.required).toHaveLength(recordRequired.length);
    expect(record.properties.expectedEffect.required).toEqual(expect.arrayContaining(['metric', 'target', 'checkAfterEvents']));

    const inputRequired = [
      'eventId',
      'triggerRule',
      'triggerStage',
      'kind',
      'summary',
      'decision',
      'evidenceStrength',
      'expectedEffect',
      'revertCondition',
    ];
    expect(input.additionalProperties).toBe(false);
    expect(input.required, 'DecisionRecordInput.required가 아직 없다').toEqual(expect.arrayContaining(inputRequired));
    expect(input.required).toHaveLength(inputRequired.length);
    expect(input.required).not.toContain('ref');
    expect(input.properties.expectedEffect.required).toEqual(expect.arrayContaining(['metric', 'target', 'checkAfterEvents']));
    expect(input.properties.expectedEffect.properties.checkAfterEvents).toMatchObject({ type: 'integer', minimum: 1 });
    for (const key of ['triggerRule', 'summary', 'decision', 'revertCondition']) {
      expect(input.properties[key].minLength, `${key}.minLength`).toBe(1);
    }
    expect(input.properties.expectedEffect.properties.metric.minLength).toBe(1);
    expect(input.properties.expectedEffect.properties.target.minLength).toBe(1);
  });

  test('F-04-21 결정 PATCH는 빈 본문을 막고 409·422 오류 이름을 갖는다', () => {
    const patch = detailPath?.patch as Json;
    expect(patch, 'PATCH가 아직 없다').toBeDefined();
    const ifMatch = hasParam(patch, 'If-Match');
    expect(ifMatch, 'PATCH If-Match 매개변수가 없다').toBeDefined();
    expect(parameters.IfMatch.required).toBe(true);

    const body = patch.requestBody.content['application/json'].schema as Json;
    expect(body.additionalProperties).toBe(false);
    expect(body.minProperties, 'PATCH 본문 minProperties가 아직 없다').toBe(1);
    expect(Object.keys(body.properties as Json).sort()).toEqual(['checkResult', 'partnerResponse', 'status']);

    for (const code of ['400', '404', '409', '412', '428']) {
      expect(patch.responses[code], `PATCH ${code} 응답이 없다`).toBeDefined();
    }

    expect(problemTypes['trigger-deferred']).toMatchObject({ status: 409 });
    expect(problemTypes['precondition-required']).toMatchObject({ status: 428 });
    expect(problemTypes['decision-rule-unknown'], 'decision-rule-unknown이 x-peaket-problem-types에 없다').toMatchObject({ status: 422 });
    expect(problemTypes['decision-update-not-applicable'], 'decision-update-not-applicable이 x-peaket-problem-types에 없다').toMatchObject({
      status: 409,
    });
  });

  test('F-04-21 결정 작성·수정 응답은 no-store·ETag·Location을 싣는다', () => {
    const post = listPath?.post as Json;
    expect(post, 'POST가 아직 없다').toBeDefined();
    const created = response(post, '201');
    expectStrongEtag(created, 'POST 201');
    expectNoStore(created, 'POST 201');
    const location = headerOf(created, 'Location');
    expect(location, 'POST 201 Location 머리가 아직 없다').toBeDefined();
    expect(location?.schema?.type).toBe('string');
    for (const code of ['400', '403', '409', '422', '503']) {
      expect(post.responses[code], `POST ${code} 응답이 없다`).toBeDefined();
    }

    const patchOk = response(detailPath.patch as Json, '200');
    expectStrongEtag(patchOk, 'PATCH 200');
    expectNoStore(patchOk, 'PATCH 200');

    const getOk = response(detailPath.get as Json, '200');
    expectStrongEtag(getOk, 'GET 200');
    expectNoStore(getOk, 'GET 200');

    // ETag 부품 자체가 강한 태그임을 설명한다
    expect(String(headers.ETag?.description ?? '')).toContain('강한');
  });
});
