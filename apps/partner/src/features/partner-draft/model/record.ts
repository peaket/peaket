// 이 브라우저에 자동 저장한 초안 하나의 모양(ADR-0607 결정 1·2). 공연 등록 입력과 좌석맵을 한 기록에 둔다.
// 등록 입력의 칸은 공연 등록 화면이 정하므로 여기서는 모양을 모르고, 그 화면이 읽을 때 검사한다.
import type { EditorDoc, Trace } from '../../../entities/seatmap/index.ts';

/** 마지막 저장 뒤 이만큼 지난 기록은 지운다(7일 [가정]) */
export const DRAFT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** 좌석맵처럼 큰 내용을 쓰는 주기(10초 [가정]) */
export const AUTOSAVE_MS = 10_000;

export interface SeatmapDraft {
  doc: EditorDoc;
  /** 바탕이 된 서버 배치 판. 배치본이 없으면 0 */
  version: number;
}

/** 초안이 담는 내용. 없는 칸은 아직 쓰지 않은 것이다 */
export interface DraftContent {
  /** 공연 등록 입력 */
  wizard?: unknown;
  seatmap?: SeatmapDraft;
  /** 좌석맵의 밑그림. 그림 파일은 줄 키 TRACE_KEY로 딸려 있다 */
  trace?: Trace;
  /** 보던 단계 */
  step?: number;
  /** 등록 요청의 멱등 키와 그 본문(새로고침 뒤에도 같은 키로 다시 보낸다) */
  requestKey?: { key: string; body: string };
  /** 이미 등록한 공연. 있으면 공연을 다시 만들지 않고 남은 일만 이어서 한다(ADR-0607 결정 8) */
  registered?: Registered;
  /** [임시저장]한 계정 초안과의 이음. 없으면 아직 계정에 저장하지 않았다 */
  account?: AccountLink;
}

export interface AccountLink {
  /** 바탕이 된 서버 초안의 판 */
  version: number;
  /** 서버가 저장한 시각 */
  savedAt: string;
  /** 그 뒤에 내용이나 이미지가 바뀌었다 */
  hasChanges: boolean;
  /** 서버 초안에 담긴 이미지 줄 키 */
  imageKeys: readonly string[];
}

export interface Registered {
  productionId: string;
  eventIds: string[];
  /** 공연에 저장한 것: 좌석맵과 이미지 줄 키. 남은 일을 가르는 데 쓴다 */
  hasSeatmap: boolean;
  imageKeys: string[];
}

export interface DraftRecord extends DraftContent {
  /** `{accountKey}/{draftId}` */
  key: string;
  accountKey: string;
  draftId: string;
  savedAt: number;
}

export const recordKey = (accountKey: string, draftId: string): string => `${accountKey}/${draftId}`;

/** 이미 등록한 공연의 좌석맵을 고치는 초안의 ID. 공연마다 하나다. 계정 초안은 공연 ID를 그대로 쓴다 */
export const productionDraftId = (productionId: string): string => `production:${productionId}`;
export const isNewProductionDraft = (r: Pick<DraftRecord, 'draftId'>): boolean => !r.draftId.startsWith('production:');
