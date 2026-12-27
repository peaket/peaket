// core-svc AppealRecordService gRPC(ops-svc → core-svc, ADR-0625). 소명 글을 주고 결정을 받는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import type { GrpcServiceBinding } from '@peaket/platform';
import type { AppealRecords } from '../application/appeal-records.js';
import type { AppealDecision } from '../domain/ports.js';
import { failure, msOf, opsOnlyHandler, stampOf, UUID, type OpsOnlyOptions } from './ops-only.grpc.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const IDS_MAX = 200;
const NOTE_MAX = 1_000;
/** 빈 글은 따로 판단하지 않고 끝난 소명이다. 모르는 이름은 undefined라 거절한다 */
const RESULTS: Readonly<Record<string, AppealDecision['result']>> = { '': null, LIFTED: 'LIFTED', KEPT: 'KEPT', ACCEPTED: 'ACCEPTED', REJECTED: 'REJECTED' };

export interface AppealRecordGrpcOptions extends OpsOnlyOptions {
  readonly records: Pick<AppealRecords, 'texts' | 'recordResult'>;
}

export function appealRecordService(o: AppealRecordGrpcOptions): GrpcServiceBinding {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { AppealRecordService: grpc.ServiceClientConstructor } } } }).peaket.core.v1;
  const handlers: grpc.UntypedServiceImplementation = {
    GetAppealTexts: opsOnlyHandler(o, 'GetAppealTexts', async (r) => {
      const ids = Array.isArray(r.appeal_ids) ? r.appeal_ids.map(String) : [];
      if (ids.length > IDS_MAX || !ids.every((id) => UUID.test(id))) throw failure(grpc.status.INVALID_ARGUMENT, `appeal_ids는 UUID ${IDS_MAX}개까지입니다`);
      return { appeals: (await o.records.texts(ids)).map((a) => ({ appeal_id: a.appealId, body: a.body, submitted_at: stampOf(a.submittedAtMs) })) };
    }),
    RecordAppealResult: opsOnlyHandler(o, 'RecordAppealResult', async (r) => {
      const appealId = String(r.appeal_id ?? '');
      const result = RESULTS[String(r.result ?? '')];
      const note = String(r.note ?? '');
      const decidedAtMs = msOf(r.decided_at);
      if (!UUID.test(appealId) || result === undefined || [...note].length > NOTE_MAX || decidedAtMs === null) throw failure(grpc.status.INVALID_ARGUMENT, '소명 결정의 값이 올바르지 않습니다');
      if (!(await o.records.recordResult({ appealId, result, note: note || null, decidedAtMs }))) throw failure(grpc.status.NOT_FOUND, '소명을 찾을 수 없습니다');
      return {};
    }),
  };
  return { definition: pkg.AppealRecordService.service, handlers };
}
