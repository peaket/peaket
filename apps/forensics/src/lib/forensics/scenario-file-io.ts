// F-04-17 남은 몫(LCH-220): 시험·시연 빌드의 [이 시나리오 내려받기]·[파일 불러오기]가 쓰는 순수 모듈.
// 정본: docs/features/forensic-replay.md §2.1 '시험·시연 빌드의 파일 단추'·§2.2 '파일 거절'·§3.2·§4.2·§5.3. 계획 docs/review/plans/F-04-17.md §16.5.
// 운영 진입점(operating.html)은 이 파일을 가져오지 않는다(FX-T17 ①). 화면(App.tsx)은 단추를 누를 때 동적 import로만 받는다(첫 화면 JS에 apache-arrow를 넣지 않는다).
// DOM·node: 모듈을 쓰지 않아 Node 시험이 그대로 읽는다. 받은 바이트는 함수 안에서만 쓰고 재생 세션에 담지 않는다(ASVS 14.3).
import { MAX_FILE_BYTES, validateBeforeRead, validateFile, type RejectCode } from './events.ts';
import { encodeScenarioFile } from './replay-file.ts';
import { defaultParams, generateScenario, validateParams, type PresetId } from './scenario.ts';
import { decodeArrowIpc } from '../replay/arrow-ipc.ts';
import { prepareReplay, type ReplaySession } from '../replay/session.ts';
import { replayEnvelopeOf, replayFileIssue } from '../replay-export.ts';

/**
 * 머리의 시나리오 칩이 보이는 프리셋(계획 §16.2 2). 보드(board-d·t valsD·valsT)가 칩 글을 고르는 상태 이름과 같다.
 * 그 밖의 상태(재생·일시정지·시나리오 고르기 등)는 인기 콘서트 칩을 보인다.
 */
const PRESET_OF_STATE = new Map<string, PresetId>([
  ['스포츠 플레이오프 오픈', 'sports'],
  ['사람 흉내 봇 · 후보 고름', 'mimic'],
]);

export function boardPreset(state: string): PresetId {
  return PRESET_OF_STATE.get(state) ?? 'concert';
}

/** 정본 §5.3: peaket-forensics-<프리셋>-<시드>.arrow. 시드의 영문·숫자·하이픈 밖 글자는 하이픈으로 바꾼다(ASVS 5.4.2) */
const NOT_NAME_SAFE = /[^A-Za-z0-9-]/g;

export function scenarioFileName(preset: PresetId, seed: string): string {
  return `peaket-forensics-${preset}-${seed.replace(NOT_NAME_SAFE, '-')}.arrow`;
}

export type ScenarioDownload = { ok: true; name: string; bytes: Uint8Array } | { ok: false; message: string };

/**
 * 프리셋·시드로 시나리오를 만들어 내려받을 파일 바이트와 이름을 낸다. 시드가 생성기가 받는 꼴이 아니면 만들지 않고 생성기 문구를 그대로 돌려준다.
 * 시계·난수를 쓰지 않아 같은 입력이면 같은 바이트다(FX-T1).
 */
export function scenarioDownload(preset: PresetId, seed: string): ScenarioDownload {
  const params = defaultParams(preset, seed);
  const check = validateParams(params);
  if (!check.ok) return { ok: false, message: check.message };
  return { ok: true, name: scenarioFileName(preset, seed), bytes: encodeScenarioFile(generateScenario(params)) };
}

/** 브라우저 File의 바깥 모양. 크기·이름은 바이트를 읽기 전에 본다 */
export interface PickedFile {
  readonly name: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FileLoad = { ok: true; session: ReplaySession } | { ok: false; code: RejectCode; reason: string };

/** 파일 거절의 이유 한 줄 = 그 파일이 걸린 §4.2 규칙 문구 + "아무것도 그리지 않았습니다"(정본 §2.2) */
export function rejectReason(message: string): string {
  return `${message}. 아무것도 그리지 않았습니다`;
}

function rejected(code: RejectCode, message: string): FileLoad {
  return { ok: false, code, reason: rejectReason(message) };
}

/**
 * 고른 파일 하나를 정본 §4.2 차례로 검증해 재생 세션을 낸다. 하나라도 걸리면 그 자리에서 거절한다.
 * 시험·시연 빌드에는 연 길이 없어 합성 원천(SYNTHETIC)만 받고, 세션의 연 길은 null이다.
 */
export async function loadScenarioFile(file: PickedFile): Promise<FileLoad> {
  // ① 확장자·크기는 바이트를 읽기 전에(ASVS 5.2.1)
  const beforeRead = validateBeforeRead(file.name, file.size);
  if (!beforeRead.ok) return rejected(beforeRead.code, beforeRead.message);

  // ② 한 번만 읽는다
  const bytes = new Uint8Array(await file.arrayBuffer());

  // ③ 실제로 읽은 바이트의 짧음·매직·크기. 크기만 'size'이고 나머지는 'magic'이다
  const envelope = replayEnvelopeOf(bytes);
  const envelopeIssue = replayFileIssue(envelope);
  if (envelopeIssue !== undefined) return rejected(envelope.byteLength > MAX_FILE_BYTES ? 'size' : 'magic', envelopeIssue);

  // ④ Arrow 해독(압축 몸통 처리는 arrow-ipc.ts 그대로, OPEN[59])
  const decoded = decodeArrowIpc(bytes, envelope);
  if (!decoded.ok) return rejected(decoded.reject.code, decoded.reject.message);

  // ⑤ 스키마·원천·칸 규칙. 연 길 대조는 합성만(정본 §4.2 마지막 행)
  const { meta, schema, columns } = decoded.file;
  const accepted = validateFile({
    meta,
    schema,
    columns,
    envelope: { fileName: file.name, byteLength: envelope.byteLength, magicHead: envelope.head, magicTail: envelope.tail },
    openedSource: 'SYNTHETIC',
  });
  if (!accepted.ok) return rejected(accepted.code, accepted.message);

  // ⑥ 재생 세션(버린 사건을 뺀 열의 복사본·체크포인트만 담는다)
  return { ok: true, session: prepareReplay(decoded.file, accepted, null) };
}
