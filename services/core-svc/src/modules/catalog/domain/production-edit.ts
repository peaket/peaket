// 도메인 층: 공연 등록 정보 고치기(openapi updatePartnerProduction, FR-022, ADR-0198 결정 1, ADR-0261 결정 1).
// 회차·이미지·좌석맵·판매 정책은 이 경로가 건드리지 않는다(각자 경로).
// 공연명·장르·관람 연령·러닝타임·아티스트·다른 이름·공연 설명·기획사·안내 사항은 재승인 대상이 아니므로(planning/03 §2.14 T7) 승인 이력과 상관없이
// 공개본(production 행)을 바로 고친다. 승인 이력이 있는 공연의 공연장 변경만 막는다(같은 공연장·배치본, ADR-0093).
// 판은 production.version이다.
import { type DescriptionDoc, descriptionText, type KopisFields } from './description.js';
import type { Genre } from './production.js';

/** 이 경로로 보낼 수 있는 공연 등록 칸(openapi PartnerProductionUpdate). 보낸 칸만 바꾼다 */
export interface ProductionPatch {
  title?: string;
  genre?: Genre;
  /** null은 지움이다 */
  ageRating?: string | null;
  /** null은 지움이다 */
  runningMinutes?: number | null;
  /** 등록 공연장으로 바꾼다(새 공연장 요청은 지운다) */
  placeId?: string;
  /** 새 공연장 요청으로 바꾼다(등록 공연장은 지운다) */
  newPlace?: { name: string; address: string };
  /** 보이는 순서. 칸마다 artistId와 name 가운데 하나(받는 층이 확인했다) */
  artists?: ({ artistId: string } | { name: string })[];
  aliases?: string[];
  /** null은 지움이다. 글자가 없는 문서도 지움으로 바꿔 넘긴다(describedOrNull) */
  description?: DescriptionDoc | null;
  /** 공연예술통합전산망으로 보내는 칸. 보낸 칸만 바꾸고 null은 지움이다 */
  kopisFields?: { producer?: string | null; notice?: string | null };
}

/** 글자가 없는 설명은 설명이 없는 것이다(ADR-0244) */
export const describedOrNull = (doc: DescriptionDoc | null): DescriptionDoc | null => (doc !== null && descriptionText(doc).trim() !== '' ? doc : null);

/** 저장된 전산망 칸에 고친 칸을 얹는다. 지운 칸은 남기지 않고, 남는 칸이 없으면 null이다 */
export function patchedKopisFields(saved: KopisFields | null, patch: NonNullable<ProductionPatch['kopisFields']>): KopisFields | null {
  const merged = Object.entries({ ...saved, ...patch }).filter(([, value]) => value !== null && value !== undefined);
  return merged.length > 0 ? (Object.fromEntries(merged) as KopisFields) : null;
}
