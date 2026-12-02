// F-04-17 Arrow IPC 파일 읽기. 정본: docs/features/forensic-replay.md §4.2·§8 FX-T21.
// apache-arrow의 tableFromIPC를 정확히 한 번 부르고, 표를 ArrowTableLike 포트로 옮겨 decodeReplayTable에 넘긴다.
// 실제 IPC(LZ4_FRAME·ZSTD 몸통)를 읽도록 코덱을 여기서 한 번 등록한다. 라이브러리가 풀지 못하면 arrow-ipc 파일 거절이다.
import {
  CompressionType,
  Dictionary,
  compressionRegistry,
  tableFromIPC,
} from 'apache-arrow';
import { decompress as zstdDecompress } from 'fzstd';
import { compress as lz4Compress, decompress as lz4Decompress } from 'lz4js';
import type { ReplayEnvelope } from '../replay-export.ts';
import { decodeReplayTable, type ArrowTableLike, type DecodedReplay } from './arrow.ts';

// apache-arrow는 압축 코덱을 스스로 풀지 않고 등록된 것만 쓴다. LZ4는 쓰기(봉투 생산)도,
// ZSTD는 읽기만 지원한다. 쓰기 쪽은 pyarrow·ClickHouse가 만든 파일을 읽는 것이 이 화면의 몫이므로 충분하다.
compressionRegistry.set(CompressionType.LZ4_FRAME, {
  encode: (data: Uint8Array) => lz4Compress(data),
  decode: (data: Uint8Array) => lz4Decompress(data),
});
compressionRegistry.set(CompressionType.ZSTD, {
  decode: (data: Uint8Array) => zstdDecompress(data),
});


export function decodeArrowIpc(bytes: Uint8Array, envelope: ReplayEnvelope): DecodedReplay {
  let table: ReturnType<typeof tableFromIPC>;
  try {
    table = tableFromIPC(bytes);
  } catch (err) {
    void err;
    return { ok: false, reject: { ok: false, code: 'arrow-ipc', message: 'Arrow 파일을 해독하지 못했습니다' } };
  }

  const like: ArrowTableLike = {
    numRows: table.numRows,
    schema: {
      fields: table.schema.fields.map((field) => ({
        name: field.name,
        type: String(field.type),
        ...(field.type instanceof Dictionary ? { dictionary: true } : {}),
      })),
      metadata: table.schema.metadata,
    },
    getChild: (name) => table.getChild(name),
  };
  return decodeReplayTable(like, envelope);
}
