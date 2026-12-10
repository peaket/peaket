// 도메인 층: 공연 등록 정보 고치기(openapi updatePartnerProduction, FR-022, ADR-0198 결정 1, ADR-0261 결정 1).
// 회차·이미지·좌석맵·판매 정책은 이 경로가 건드리지 않는다(각자 경로).
// 공연명·장르·관람 연령·러닝타임·아티스트·다른 이름은 재승인 대상이 아니므로(planning/03 §2.14 T7) 승인 이력과 상관없이
// 공개본(production 행)을 바로 고친다. 승인 이력이 있는 공연의 공연장 변경만 막는다(같은 공연장·배치본, ADR-0093).
// 판은 production.version이다.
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
}
