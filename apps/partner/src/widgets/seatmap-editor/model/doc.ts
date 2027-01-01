// 좌석맵 문서 변환(ADR-0264 결정 4·8·12, openapi SeatMapLayout·SeatMapLayoutInput). 순수 함수만 둔다.
// 불러오기·저장 응답(SeatMapLayout) → 에디터 문서 → 저장 본문(SeatMapLayoutInput). 색인(index·seatIndexRange)과 응답 전용 칸
// (fanFilePublished·geometryLocked·warnings)은 문서에 두지 않고 본문에도 싣지 않는다(서버가 매긴다, ADR-0260 결정 3).
// 같은 문서는 늘 같은 본문이다(골든 파일 services/core-svc/test-int/fixtures/seatmap-editor/와 견준다).
import { tierErrors } from './price-tiers.ts';
import { cleanFillRule, docFromLayout, type EditorDoc, emptyDoc, type LayoutObject as Obj, NEW_CANVAS, saveBody, seatTier, seatTotal, sectionsInOrder, type Tier } from '../../../entities/seatmap/index.ts';

export { cleanFillRule, docFromLayout, emptyDoc, NEW_CANVAS, saveBody, seatTier, seatTotal, sectionsInOrder };

/** 저장 본문 상한(바이트, 12MiB [가정], 서버 LAYOUT_SAVE_MAX_BYTES와 같다, ADR-0260 결정 11) */
export const SAVE_MAX_BYTES = 12 * 1024 * 1024;
/** If-Match 값: 불러온 판(배치본이 없으면 "0") */
export const ifMatchOf = (version: number) => `"${version}"`;

/** 본문 바이트 수(UTF-8) */
export const bodyBytes = (body: unknown): number => new TextEncoder().encode(JSON.stringify(body)).length;

/** 저장을 막는 까닭(화면 검사. 서버가 다시 본다) */
export function saveBlockers(doc: EditorDoc, body?: unknown): string[] {
  const out: string[] = [];
  if (doc.priceTiers.some((t) => t.price === null)) out.push('가격을 채우지 않은 등급이 있습니다. 등급과 가격에서 가격을 넣어 주세요');
  // 이름·가격 범위·제어 문자(결정 11). 빈 가격은 위 줄이 이미 알린다(ADR-0264 결정 31)
  if (doc.priceTiers.some((t) => { const e = tierErrors(t); return e.name !== undefined || (t.price !== null && e.price !== undefined); })) out.push('가격 등급에 고칠 곳이 있습니다. 등급과 가격에서 이름과 가격을 확인해 주세요');
  if (doc.priceTiers.length > 16) out.push('가격 등급은 16개까지 둘 수 있습니다');
  if (body !== undefined && bodyBytes(body) > SAVE_MAX_BYTES) out.push('좌석맵이 너무 큽니다. 좌석이나 구역을 줄여 주세요');
  return out;
}

/** 내보내기·가져오기 파일 이름 앞부분(사용자 글자를 넣지 않는다, seat-hold ASVS 5.4.1) */
export const fileStem = (productionId: string, version: number) => `seatmap-${productionId.slice(0, 8)}-v${version}`;

/**
 * 미리보기용 팬 좌석맵 파일(openapi SeatMapColumns, core-svc fanFile과 같은 규칙: 무대 이름 포함, 라벨 기본값은 꼭짓점 평균, ADR-0264 결정 40).
 * 다른 것은 둘(결정 27): 좌석이 없는 구역은 빼고, 등급이 없으면 '-' 하나다. 좌석이 하나도 없으면 undefined
 */
export function previewColumns(doc: EditorDoc, version: number): Obj | undefined {
  const seated = sectionsInOrder(doc).filter((s) => s.seats.length > 0);
  if (seated.length === 0) return undefined;
  const tiers = doc.priceTiers.length > 0 ? doc.priceTiers.slice(0, 16).map((t) => t.tierId) : ['-'];
  const tierIndex = new Map(tiers.map((t, i) => [t, i]));
  let next = 0;
  const sections = seated.map((s) => {
    const cols = { seatId: [] as string[], row: [] as string[], number: [] as string[], x: [] as number[], y: [] as number[], tier: [] as number[], flags: [] as number[] };
    for (const x of s.seats) {
      cols.seatId.push(x.seatId);
      cols.row.push(x.row);
      cols.number.push(String(x.number));
      cols.x.push(x.x);
      cols.y.push(x.y);
      cols.tier.push(tierIndex.get(seatTier(s, x) ?? '') ?? 0);
      cols.flags.push((x.wheelchair ? 1 : 0) | (x.unavailable ? 2 : 0) | (x.restrictedView ? 4 : 0));
    }
    const from = next;
    next += s.seats.length;
    const pts = s.shape.points;
    const avg = (k: 0 | 1) => Math.round(pts.reduce((n, p) => n + p[k], 0) / pts.length);
    return { sectionId: s.sectionId, name: s.name, shape: { kind: s.shape.kind, points: pts.map(([x, y]) => [x, y]) }, label: { x: s.label?.x ?? avg(0), y: s.label?.y ?? avg(1) }, seatIndexRange: { from, to: next - 1 }, seats: cols };
  });
  return {
    format: 'peaket.seatmap.columns.v1',
    layoutVersion: Math.max(1, version),
    canvas: { minX: 0, minY: 0, width: Math.max(1, doc.canvas.width), height: Math.max(1, doc.canvas.height) },
    stage: doc.stage.map((s) => ({ kind: s.kind, points: s.points.map(([x, y]) => [x, y]), ...(s.name !== undefined ? { name: s.name } : {}) })),
    tiers,
    seatCount: next,
    sections,
  };
}
