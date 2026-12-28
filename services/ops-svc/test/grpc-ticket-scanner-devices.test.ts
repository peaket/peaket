// ticket-svc ScannerDeviceService gRPC 오류 사상(BAT-450). HTTP 시험의 가짜 포트가 지나가는 길을 따로 본다.
import * as grpc from '@grpc/grpc-js';
import { describe, expect, test } from 'vitest';
import { deviceOf, mappedErrorOf } from '../src/modules/scanner-devices/adapters/grpc-ticket-scanner-devices.js';
import { ScannerDeviceDependencyUnavailable, ScannerDeviceInactive, ScannerDeviceInputRejected, ScannerDeviceKeyInUse, ScannerDeviceNotFound } from '../src/modules/scanner-devices/index.js';

const err = (code: grpc.status, details = ''): grpc.ServiceError => ({ code, details, metadata: new grpc.Metadata() }) as grpc.ServiceError;

test('SCR-053 등록 시각과 기기 키 등록 여부를 옮기고, 이 칸을 모르는 ticket-svc의 답이면 비운다', () => {
  const raw = { device_id: 'd1', name: '동문-03', promoter_id: 'p1', status: 'SCANNER_DEVICE_STATUS_ACTIVE', credential_type: 'SCANNER_CREDENTIAL_TYPE_DEVICE_KEY' };
  const base = { deviceId: 'd1', name: '동문-03', promoterId: 'p1', status: 'ACTIVE', credentialType: 'DEVICE_KEY' };
  expect(deviceOf({ ...raw, enrolled_at: { seconds: 1_792_041_600, nanos: 0 }, has_credential: false })).toEqual({ ...base, enrolledAt: new Date(1_792_041_600_000).toISOString(), hasCredential: false });
  expect(deviceOf(raw)).toEqual(base);
});

describe('ScannerDeviceService gRPC 오류 사상 [BAT-450]', () => {
  test('NOT_FOUND·FAILED_PRECONDITION·ALREADY_EXISTS·INVALID_ARGUMENT를 각각의 오류로 옮긴다', () => {
    expect(mappedErrorOf(err(grpc.status.NOT_FOUND))).toBeInstanceOf(ScannerDeviceNotFound);
    expect(mappedErrorOf(err(grpc.status.FAILED_PRECONDITION))).toBeInstanceOf(ScannerDeviceInactive);
    expect(mappedErrorOf(err(grpc.status.ALREADY_EXISTS))).toBeInstanceOf(ScannerDeviceKeyInUse);
    expect(mappedErrorOf(err(grpc.status.INVALID_ARGUMENT, 'NAME'))).toBeInstanceOf(ScannerDeviceInputRejected);
  });

  test('그 밖의 상태·연결 실패는 503 의존성 오류로 닫는다', () => {
    expect(mappedErrorOf(err(grpc.status.INTERNAL))).toBeInstanceOf(ScannerDeviceDependencyUnavailable);
    expect(mappedErrorOf(err(grpc.status.UNAVAILABLE))).toBeInstanceOf(ScannerDeviceDependencyUnavailable);
  });
});
