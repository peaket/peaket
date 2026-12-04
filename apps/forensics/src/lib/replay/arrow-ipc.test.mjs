// F-04-17 실제 Arrow IPC 파일 시험(동결 로컬, LCH-220, FX-T21, ASVS v5.0.0-1.1.1·1.5.2).
// 픽스처는 pyarrow 26.0.1로 만든 진짜 Arrow IPC 파일이다(압축 없음·LZ4_FRAME·ZSTD). 압축 몸통은 거절 입력이다(ADR-0426).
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

const PLAIN = 'replay-synthetic.ipc';
const COMPRESSED = [
  ['LZ4_FRAME', 'replay-synthetic-lz4.ipc', CompressionType.LZ4_FRAME],
  ['ZSTD', 'replay-synthetic-zstd.ipc', CompressionType.ZSTD],
];
const read = (name) => new Uint8Array(readFileSync(new URL(name, FIXTURES)));

test('FX-T21 ⑬ [ASVS v5.0.0-1.5.2] 무압축 실제 Arrow IPC 파일은 16열로 옮기고, LZ4_FRAME·ZSTD 몸통 파일은 거절한다', () => {
  const bytes = read(PLAIN);
  assert.equal(ascii(bytes), 'ARROW1', '앞 매직');
  assert.equal(ascii(bytes.slice(-6)), 'ARROW1', '뒤 매직');
  const decoded = decodeArrowIpc(bytes, envelopeOf(bytes));
  assert.equal(decoded.ok, true, decoded.ok ? '' : decoded.reject.message);
  assert.equal(decoded.file.meta.schema, SCHEMA_NAME);
  assert.equal(decoded.file.meta.source, 'SYNTHETIC');
  assert.equal(decoded.file.meta.seed, 'f0417');
  assert.deepEqual(decoded.file.schema.map((c) => `${c.name}:${c.type}`), [
    't_ms:int32', 'kind:uint8', 'seat:uint32', 'section:uint16', 'session:uint32',
    'result:uint8', 'retry:uint8', 'latency_ms:uint16', 'first_hold_ms:uint32',
    'entropy:float32', 'net_type:uint8', 'asn:uint32', 'device_group:uint32',
    'bot_tier:uint8', 'member:uint8', 'post_seat:uint8',
  ]);
  assert.equal(decoded.file.columns.t_ms.length, 6);
  assert.deepEqual([...decoded.file.columns.t_ms], [-600000, -590000, 0, 1000, 1500, 2000]);
  assert.deepEqual([...decoded.file.columns.kind], [7, 1, 2, 4, 2, 5]);
  assert.deepEqual([...decoded.file.columns.seat], [0xffffffff, 0xffffffff, 3, 3, 4, 3]);
  assert.equal(Number.isNaN(decoded.file.columns.entropy[0]), true, 'null 엔트로피는 NaN');

  // 같은 행을 LZ4_FRAME·ZSTD 몸통으로 담은 파일은 열지 않는다(ADR-0426 결정 1). 메시지는 압축 때문임을 알린다
  for (const [label, name] of COMPRESSED) {
    const packed = read(name);
    assert.equal(ascii(packed), 'ARROW1', `${label}: 앞 매직`);
    assert.equal(ascii(packed.slice(-6)), 'ARROW1', `${label}: 뒤 매직`);
    const rejected = decodeArrowIpc(packed, envelopeOf(packed));
    assert.equal(rejected.ok, false, `${label}: 압축 몸통 파일이 열렸다`);
    assert.equal(rejected.reject.ok, false, label);
    assert.equal(rejected.reject.code, 'arrow-ipc', label);
    assert.match(rejected.reject.message, /압축/, `${label}: 거절 문구가 압축 때문임을 알리지 않는다(${rejected.reject.message})`);
    assert.equal('file' in rejected, false, `${label}: 거절인데 해독 결과를 냈다`);
  }
});

test('FX-T21 ⑭ [ASVS v5.0.0-1.5.2·5.2.3] 앱은 압축 코덱을 등록하지 않고, 압축 몸통은 코덱을 부르기 전에 거절한다', () => {
  // arrow-ipc.ts를 가져온 뒤에도 두 코덱 자리는 비어 있다(ADR-0426 결정 2)
  assert.equal(compressionRegistry.get(CompressionType.LZ4_FRAME), null, 'LZ4_FRAME 코덱이 등록돼 있다');
  assert.equal(compressionRegistry.get(CompressionType.ZSTD), null, 'ZSTD 코덱이 등록돼 있다');

  // 코덱 자리에 부른 횟수만 세는 가짜를 넣는다. 압축 표시를 보지 않고 apache-arrow에 맡기는 구현은 이 가짜를 불러 들킨다(계획 §19.6 1)
  const calls = { [CompressionType.LZ4_FRAME]: 0, [CompressionType.ZSTD]: 0 };
  const counting = (type) => ({
    decode: (data) => {
      calls[type] += 1;
      return data;
    },
  });
  try {
    compressionRegistry.set(CompressionType.LZ4_FRAME, counting(CompressionType.LZ4_FRAME));
    compressionRegistry.set(CompressionType.ZSTD, counting(CompressionType.ZSTD));
    for (const [label, name, type] of COMPRESSED) {
      const packed = read(name);
      const decoded = decodeArrowIpc(packed, envelopeOf(packed));
      assert.equal(calls[type], 0, `${label}: 압축 표시를 보기 전에 코덱을 ${calls[type]}번 불렀다`);
      assert.equal(decoded.ok, false, `${label}: 코덱이 있어도 압축 몸통 파일은 거절이다`);
      assert.equal(decoded.reject.code, 'arrow-ipc', label);
      assert.match(decoded.reject.message, /압축/, `${label}: ${decoded.reject.message}`);
    }
    assert.deepEqual(calls, { [CompressionType.LZ4_FRAME]: 0, [CompressionType.ZSTD]: 0 });
  } finally {
    // 넣은 가짜를 지워 다른 시험에 새지 않게 한다(apache-arrow 등록부는 null을 빈 자리로 읽는다)
    compressionRegistry.set(CompressionType.LZ4_FRAME, null);
    compressionRegistry.set(CompressionType.ZSTD, null);
  }
  assert.equal(compressionRegistry.get(CompressionType.LZ4_FRAME), null);
  assert.equal(compressionRegistry.get(CompressionType.ZSTD), null);
});

test('FX-T21 ⑮ 깨진 IPC 바이트는 화면을 열지 않고 arrow-ipc 파일 거절로 닫는다', () => {
  const bytes = new Uint8Array([65, 82, 82, 79, 87, 49, 0, 0, 0, 0, 0, 0]);
  const decoded = decodeArrowIpc(bytes, envelopeOf(bytes));
  assert.equal(decoded.ok, false);
  assert.equal(decoded.reject.code, 'arrow-ipc');
  assert.match(decoded.reject.message, /해독/);
});
