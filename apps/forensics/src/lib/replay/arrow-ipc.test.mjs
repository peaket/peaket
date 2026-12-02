// F-04-17 실제 Arrow IPC 파일 시험(동결 로컬, LCH-220, FX-T21, ASVS v5.0.0-1.1.1·1.5.2).
// 픽스처는 pyarrow 26.0.1로 만든 진짜 Arrow IPC 파일이다(압축 없음·LZ4_FRAME·ZSTD).
// 정본: docs/features/forensic-replay.md §4.2·§8 FX-T21.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CompressionType, compressionRegistry } from 'apache-arrow';
import { decodeArrowIpc } from './arrow-ipc.ts';
import { SCHEMA_NAME } from '../forensics/events.ts';

const FIXTURES = new URL('./fixtures/', import.meta.url);
const ascii = (bytes) => String.fromCharCode(...bytes.slice(0, 6));

function envelopeOf(bytes) {
  return { byteLength: bytes.byteLength, head: ascii(bytes), tail: ascii(bytes.slice(-6)) };
}

const files = [
  ['무압축', 'replay-synthetic.ipc'],
  ['LZ4_FRAME', 'replay-synthetic-lz4.ipc'],
  ['ZSTD', 'replay-synthetic-zstd.ipc'],
];

test('FX-T21 ⑬ [ASVS v5.0.0-1.5.2] 실제 Arrow IPC 파일을 LZ4_FRAME·ZSTD 몸통까지 읽어 16열로 옮긴다', () => {
  for (const [label, name] of files) {
    const bytes = new Uint8Array(readFileSync(new URL(name, FIXTURES)));
    assert.equal(ascii(bytes), 'ARROW1', `${label}: 앞 매직`);
    assert.equal(ascii(bytes.slice(-6)), 'ARROW1', `${label}: 뒤 매직`);
    const decoded = decodeArrowIpc(bytes, envelopeOf(bytes));
    assert.equal(decoded.ok, true, `${label}: ${decoded.ok ? '' : decoded.reject.message}`);
    assert.equal(decoded.file.meta.schema, SCHEMA_NAME, label);
    assert.equal(decoded.file.meta.source, 'SYNTHETIC', label);
    assert.equal(decoded.file.meta.seed, 'f0417', label);
    assert.deepEqual(decoded.file.schema.map((c) => `${c.name}:${c.type}`), [
      't_ms:int32', 'kind:uint8', 'seat:uint32', 'section:uint16', 'session:uint32',
      'result:uint8', 'retry:uint8', 'latency_ms:uint16', 'first_hold_ms:uint32',
      'entropy:float32', 'net_type:uint8', 'asn:uint32', 'device_group:uint32',
      'bot_tier:uint8', 'member:uint8', 'post_seat:uint8',
    ], label);
    assert.equal(decoded.file.columns.t_ms.length, 6, label);
    assert.deepEqual([...decoded.file.columns.t_ms], [-600000, -590000, 0, 1000, 1500, 2000], label);
    assert.deepEqual([...decoded.file.columns.kind], [7, 1, 2, 4, 2, 5], label);
    assert.deepEqual([...decoded.file.columns.seat], [0xffffffff, 0xffffffff, 3, 3, 4, 3], label);
    assert.equal(Number.isNaN(decoded.file.columns.entropy[0]), true, `${label}: null 엔트로피는 NaN`);
  }
});

test('FX-T21 ⑭ [ASVS v5.0.0-1.5.2] LZ4_FRAME·ZSTD 코덱을 등록해 두었고, 압축 파일은 무압축 파일과 바이트가 다르다', () => {
  assert.ok(compressionRegistry.get(CompressionType.LZ4_FRAME));
  assert.ok(compressionRegistry.get(CompressionType.ZSTD));
  const raw = new Uint8Array(readFileSync(new URL('replay-synthetic.ipc', FIXTURES)));
  const lz4 = new Uint8Array(readFileSync(new URL('replay-synthetic-lz4.ipc', FIXTURES)));
  const zstd = new Uint8Array(readFileSync(new URL('replay-synthetic-zstd.ipc', FIXTURES)));
  assert.notDeepEqual([...lz4], [...raw]);
  assert.notDeepEqual([...zstd], [...raw]);
});

test('FX-T21 ⑮ 깨진 IPC 바이트는 화면을 열지 않고 arrow-ipc 파일 거절로 닫는다', () => {
  const bytes = new Uint8Array([65, 82, 82, 79, 87, 49, 0, 0, 0, 0, 0, 0]);
  const decoded = decodeArrowIpc(bytes, envelopeOf(bytes));
  assert.equal(decoded.ok, false);
  assert.equal(decoded.reject.code, 'arrow-ipc');
  assert.match(decoded.reject.message, /해독/);
});
