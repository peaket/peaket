// 도메인 층: 공연 그림을 비공개 자리로 옮길지의 판정과, 관제가 한 장을 내리고 되돌리는 일의 포트(ADR-0582 결정 5·6, D25-17·18).
import type { SaleReview } from './production.js';
import type { ImageKind } from './production-image.js';

/** 내린 근거: 법 위반 신고·기관 요청, 저작권·초상권 같은 권리 침해, 운영 기준 위반 */
export const IMAGE_TAKEDOWN_BASES = ['LEGAL_REPORT', 'RIGHTS', 'POLICY'] as const;
export type ImageTakedownBasis = (typeof IMAGE_TAKEDOWN_BASES)[number];

/** PRIVATE이면 파일이 비공개 자리(hidden/production/…)에 있다 */
export type ImageLocation = 'PUBLIC' | 'PRIVATE';

export interface ImageTakedownRecord {
  readonly takedownId: string;
  readonly imageId: string;
  readonly basis: ImageTakedownBasis;
  readonly reason: string;
  readonly takenDownAt: Date;
  readonly takenDownBy: string;
  readonly restoredAt: Date | null;
  readonly restoredBy: string | null;
  readonly restoreReason: string | null;
}

export interface ModeratedImage {
  readonly imageId: string;
  readonly kind: ImageKind;
  readonly alt: string;
  readonly order: number;
  readonly takenDownAt: Date | null;
  readonly location: ImageLocation;
  /** 원본의 폭. 폭을 적기 전에 올린 그림은 null */
  readonly width: number | null;
}

export interface ModeratedProduction {
  readonly productionId: string;
  readonly title: string;
  readonly images: readonly ModeratedImage[];
  /** 지금 있는 그림의 조치 기록. 새것부터 */
  readonly takedowns: readonly ImageTakedownRecord[];
}

/** 공연 행을 잠그고 읽은 그림 하나 */
export interface LockedImage {
  readonly imageId: string;
  readonly productionId: string;
  readonly kind: ImageKind;
  readonly promoterId: string;
  readonly productionTitle: string;
  /** 가장 최근 조치. 내린 적이 없으면 null */
  readonly lastTakedown: Pick<ImageTakedownRecord, 'takedownId' | 'basis' | 'restoredAt'> | null;
}

export interface FoundProduction {
  readonly productionId: string;
  readonly title: string;
  readonly promoterName: string;
  readonly saleReview: SaleReview;
  readonly takenDownCount: number;
}

export interface ProductionImageModerationStore<Tx> {
  /** id를 주면 그 공연·회차·그림이 든 공연, title을 주면 띄어쓰기를 뺀 이름에 그 글이 든 공연을 최근에 만든 차례로 준다 */
  search(q: { id: string } | { title: string }, limit: number): Promise<FoundProduction[]>;
  /** 비공개 자리의 그림이면 열람을 기록하고 true. 없는 그림이거나 공개 중이면 기록하지 않고 false */
  recordView(q: { viewId: string; imageId: string; by: string; at: Date }): Promise<boolean>;
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  find(productionId: string): Promise<ModeratedProduction | undefined>;
  /** 그림이 든 공연 행을 잠근다. 없는 그림이면 undefined */
  lock(tx: Tx, imageId: string): Promise<LockedImage | undefined>;
  takeDown(tx: Tx, q: { takedownId: string; image: LockedImage; basis: ImageTakedownBasis; reason: string; by: string; at: Date }): Promise<void>;
  restore(tx: Tx, q: { takedownId: string; imageId: string; reason: string; by: string; at: Date }): Promise<void>;
  /** 파트너 알림함에 넣는다. 새로 넣은 알림은 transaction이 커밋된 뒤에 센다 */
  notifyPartner(tx: Tx, q: { image: LockedImage; takedownId: string; basis: ImageTakedownBasis; reason: string; restored: boolean; at: Date }): Promise<void>;
}
export const PRODUCTION_IMAGE_MODERATION_STORE = Symbol('PRODUCTION_IMAGE_MODERATION_STORE');

/**
 * 파일이 있어야 할 자리와 다른 곳에 있는 그림을 찾고 옮긴다.
 * 비공개여야 하는 그림은 관제가 내린 그림과, 법적 요청(LEGAL_REQUEST)으로 판매를 중지한 공연의 그림이다
 */
export interface ProductionImagePlacement {
  misplaced(q: { productionId?: string; limit: number }): Promise<string[]>;
  /** 그림 행을 잠그고 아직 어긋나 있으면 move를 부른 뒤 자리를 적는다. 옮겼으면 true */
  move(imageId: string, move: (to: ImageLocation) => Promise<void>): Promise<boolean>;
}
export const PRODUCTION_IMAGE_PLACEMENT = Symbol('PRODUCTION_IMAGE_PLACEMENT');
