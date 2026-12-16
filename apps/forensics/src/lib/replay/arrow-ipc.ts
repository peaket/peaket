// F-04-17 Arrow IPC 파일 읽기. 정본: docs/features/forensic-replay.md §4.2·§8 FX-T21, ADR-0426.
// 먼저 모든 레코드 배치·사전 배치 머리의 몸통 압축 표시를 보고, 하나라도 압축이면 풀기 전에 arrow-ipc 파일 거절로 닫는다.
// 압축 코덱은 등록하지 않는다(ADR-0426 결정 2). 그다음 apache-arrow의 tableFromIPC를 정확히 한 번 부르고,
// 표를 ArrowTableLike 포트로 옮겨 decodeReplayTable에 넘긴다. 라이브러리가 읽지 못하면 arrow-ipc 파일 거절이다.
import { Dictionary, MessageReader, tableFromIPC } from 'apache-arrow';
import type { ReplayEnvelope } from '../replay-export.ts';
import { decodeReplayTable, type ArrowTableLike, type DecodedReplay } from './arrow.ts';

const DECODE_FAILED = 'Arrow 파일을 해독하지 못했습니다';
const COMPRESSED_BODY = '압축한 Arrow 파일은 받지 않습니다';

// 파일 형식은 앞 매직 'ARROW1' + 채움 2바이트, 이어 스트림 메시지, 끝에 꼬리(footer)·꼬리 길이(int32)·매직 'ARROW1'이다.
// apache-arrow처럼 앞 매직이 있으면 파일 형식으로, 없으면 스트림 형식으로 본다.
const MAGIC = [0x41, 0x52, 0x52, 0x4f, 0x57, 0x31];
// 앞 매직 6바이트 + 채움 2바이트
const FILE_HEAD = 8;
// 꼬리 길이 int32 4바이트 + 끝 매직 6바이트
const FILE_TAIL = 10;

function hasFileMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= MAGIC.length && MAGIC.every((b, i) => bytes[i] === b);
}

// 메시지들이 놓인 구간. 파일 형식이면 앞 매직 뒤부터 꼬리 앞까지다. 꼬리 길이가 맞지 않으면 던진다(해독 실패).
function messageRegion(bytes: Uint8Array): Uint8Array {
  if (!hasFileMagic(bytes)) return bytes;
  if (bytes.byteLength < FILE_HEAD + FILE_TAIL) throw new Error('파일이 너무 짧다');
  const tailAt = bytes.byteLength - FILE_TAIL;
  const footerLength = new DataView(bytes.buffer, bytes.byteOffset + tailAt, 4).getInt32(0, true);
  const footerAt = tailAt - footerLength;
  if (footerLength < 0 || footerAt < FILE_HEAD) throw new Error('꼬리 길이가 맞지 않는다');
  return bytes.subarray(FILE_HEAD, footerAt);
}

// 모든 레코드 배치와 사전 배치의 머리를 읽어 몸통 압축 표시가 하나라도 있는지 본다. 몸통은 풀지 않고 건너뛴다.
// apache-arrow의 Message.compression은 decode한 메시지에서 비어 있으므로 머리(header())에서 읽는다.
function hasCompressedBody(bytes: Uint8Array): boolean {
  const reader = new MessageReader(messageRegion(bytes));
  for (const message of reader) {
    if (message.isRecordBatch()) {
      if (message.header().compression != null) return true;
    } else if (message.isDictionaryBatch()) {
      if (message.header().data.compression != null) return true;
    }
    reader.readMessageBody(message.bodyLength);
  }
  return false;
}

/**
 * Arrow IPC 바이트를 사건 표로 해독한다. 압축 몸통은 풀기 전에 거절하고, 라이브러리 오류도 같은 코드로 닫는다.
 * 열 값의 규칙 검사(스키마·메타·원천)는 decodeReplayTable과 validateFile이 이어서 맡는다.
 */
export function decodeArrowIpc(bytes: Uint8Array, envelope: ReplayEnvelope): DecodedReplay {
  let table: ReturnType<typeof tableFromIPC>;
  try {
    if (hasCompressedBody(bytes)) {
      return { ok: false, reject: { ok: false, code: 'arrow-ipc', message: COMPRESSED_BODY } };
    }
    table = tableFromIPC(bytes);
  } catch (err) {
    void err;
    return { ok: false, reject: { ok: false, code: 'arrow-ipc', message: DECODE_FAILED } };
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
