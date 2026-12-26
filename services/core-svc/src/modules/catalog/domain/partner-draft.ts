// 파트너가 [임시저장]한 초안(ADR-0607 결정 3·4). 계정과 판매자가 둘 다 같은 사람만 보고 고친다.
// 내용은 미완성 값이라 뜻을 보지 않고 받은 그대로 두었다가 돌려준다. 팬 화면·검색·판매 승인·관제는 읽지 않는다.

import { type ImageKind, derivativeNames, LONG_SIDE_MAX } from './production-image.js';

/** 계정마다 둘 수 있는 초안 수 [가정] */
export const DRAFTS_PER_ACCOUNT = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 마지막 저장 뒤 이만큼 지나면 정비 일이 지운다(90일 [가정]) */
export const DRAFT_RETENTION_MS = 90 * DAY_MS;

export interface DraftOwner {
  accountId: string;
  /** 판매자(테넌트) */
  promoterId: string;
}

/** 목록과 저장 응답에 싣는 칸 */
export interface PartnerDraftHead {
  draftId: string;
  title: string;
  step: number;
  productionId: string | null;
  hasSeatmap: boolean;
  version: number;
  updatedAt: Date;
}

export interface PartnerDraftValue {
  title: string;
  step: number;
  productionId: string | null;
  hasSeatmap: boolean;
  content: Record<string, unknown>;
  /** 내용에 남은 이미지 줄 키. 여기 없는 이미지는 초안에서 뺀다 */
  imageKeys: string[];
}

/** 초안마다 담을 수 있는 이미지 수(포스터 1장, 상세 10장, 좌석맵 밑그림 1장) */
export const DRAFT_IMAGES_MAX = 12;
/** 밑그림의 이미지 줄 키(ADR-0608 결정 2) */
export const TRACE_IMAGE_KEY = 'trace';
export type DraftImageKind = ImageKind | 'TRACE';
/** 담다가 끊긴 이미지를 정비 일이 지우기까지 기다리는 시간 [가정]. 처리 한도(90초)보다 훨씬 길다 */
export const DRAFT_IMAGE_PENDING_MS = DAY_MS;

export interface PartnerDraftImage {
  id: string;
  imageKey: string;
  kind: DraftImageKind;
  width: number;
  height: number;
}

export const draftImageKey = (imageId: string, name: string) => `hidden/draft/${imageId}/${name}`;
/** 이미지 하나가 가질 수 있는 파일 전부. 작은 원본은 일부만 있다 */
export const draftImageFiles = (imageId: string): string[] => derivativeNames(LONG_SIDE_MAX).map((name) => draftImageKey(imageId, name));

export type DraftWrite = { kind: 'saved'; head: PartnerDraftHead; images: PartnerDraftImage[] } | { kind: 'stale' } | { kind: 'not-found' } | { kind: 'limit' };

export const PARTNER_DRAFT_STORE = Symbol('PARTNER_DRAFT_STORE');

export interface PartnerDraftStore {
  list(owner: DraftOwner): Promise<PartnerDraftHead[]>;
  read(owner: DraftOwner, draftId: string): Promise<{ head: PartnerDraftHead; content: Record<string, unknown>; images: PartnerDraftImage[] } | undefined>;
  /** base는 읽은 판이고 0이면 새로 만든다 */
  write(owner: DraftOwner, draftId: string, base: number, value: PartnerDraftValue, now: Date): Promise<DraftWrite>;
  remove(owner: DraftOwner, draftId: string): Promise<boolean>;
  /** 파일을 두기 전에 행부터 넣는다. 초안이 없으면 'not-found', 이미 가득 찼으면 'limit' */
  reserveImage(owner: DraftOwner, draftId: string, image: PartnerDraftImage, now: Date): Promise<'ok' | 'not-found' | 'limit'>;
  /** 파일을 다 두었다. 같은 줄의 앞 이미지는 뺀다. 그사이 초안이 지워졌으면 false */
  storeImage(owner: DraftOwner, draftId: string, imageId: string, now: Date): Promise<boolean>;
  image(owner: DraftOwner, draftId: string, imageKey: string): Promise<PartnerDraftImage | undefined>;
  /** 초안에서 빠져 파일을 지울 이미지. 파일을 지운 뒤 forgetImage를 부른다 */
  discardedImages(owner: DraftOwner, draftId: string): Promise<string[]>;
  forgetImage(owner: DraftOwner, imageId: string): Promise<void>;
}

/** 정비 일이 쓰는 저장소(모든 판매자) */
export interface PartnerDraftImageLeftovers {
  /** 초안에서 빠졌거나, 초안이 지워졌거나, 담다가 끊긴 이미지 */
  leftovers(pendingBefore: Date, after: string | undefined, limit: number): Promise<string[]>;
  forget(imageId: string): Promise<void>;
}
