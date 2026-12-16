// 관제 아티스트·공연장 저장소 포트(LCH-080 잔여). core_ops가 읽고 만든다.
// 승인 연결 검사도 이 포트로 아티스트 존재·공연장 사용 가능을 본다(판매 승인 I-03).
import type { OpsArtistView, OpsPlaceView } from './ops-catalog.js';

export interface OpsCatalogStore {
  /** 모든 아티스트(이름·다른 이름). 찾기·중복 검사는 유스케이스가 한다 */
  allArtists(): Promise<OpsArtistView[]>;
  /** 모든 공연장(닫힌 곳 포함, 상태를 실어 보낸다) */
  allPlaces(): Promise<OpsPlaceView[]>;
  createArtist(input: { id: string; name: string; actorId: string }): Promise<void>;
  createPlace(input: { id: string; name: string; address: string; region: string; actorId: string }): Promise<void>;
  /** 존재하는 아티스트 ID만 돌려준다(요청 순서는 유스케이스가 지킨다) */
  existingArtistIds(ids: readonly string[]): Promise<string[]>;
  /** 지금 승인에 쓸 수 있는 공연장인지(있고 ACTIVE) */
  placeUsable(placeId: string): Promise<boolean>;
  /** 다른 이름 배치(전체 교체). `aliases`는 이미 검사한 값이다. 판이 다르면 412, 없으면 404 */
  updateArtistAliases(input: { artistId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult>;
  updatePlaceAliases(input: { placeId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult>;
  /** 공연장 이름·주소·지역·상태 고치기. 이름을 바꾸고 `keepOldNameAsAlias`면 옛 이름을 다른 이름으로 남긴다 */
  updatePlace(input: {
    placeId: string;
    name?: string;
    address?: string;
    region?: string;
    status?: 'ACTIVE' | 'CLOSED';
    keepOldNameAsAlias: boolean;
    aliases: readonly string[];
    actorId: string;
    reason: string;
    expectedVersion: number;
    now: Date;
  }): Promise<OpsWriteResult>;
  /** 공연의 다른 이름 배치(전체 교체). 공연 판(production.version)을 If-Match로 쓴다 */
  updateProductionAliases(input: { productionId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult>;
}

/** 쓰기 결과. 'ok'는 새 판 번호, 'not-found'는 없거나 남의 것, precondition-failed는 지금 판(If-Match 불일치)이다 */
export type OpsWriteResult = { status: 'ok'; version: number } | 'not-found' | { status: 'precondition-failed'; version: number };

export const OPS_CATALOG_STORE = Symbol('OPS_CATALOG_STORE');
