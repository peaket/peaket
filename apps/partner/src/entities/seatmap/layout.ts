// 배치(openapi SeatMapLayout·SeatMapLayoutInput)와 에디터 문서 사이의 변환(ADR-0264 결정 4·8·12). 순수 함수만 둔다.
// 에디터(widgets/seatmap-editor)와 계정 임시저장(features/partner-draft)이 함께 쓴다.
// 색인(index·seatIndexRange)과 응답 전용 칸(fanFilePublished·geometryLocked·warnings)은 문서에 두지 않고 본문에도 싣지 않는다(서버가 매긴다, ADR-0260 결정 3).
// 같은 문서는 늘 같은 본문이다(골든 파일 services/core-svc/test-int/fixtures/seatmap-editor/와 견준다).
import { stageCenterOf } from '@peaket/validation/auto-order';
import type { Arc, EditorDoc, FillRule, Pt, Seat, Section, Shape, Tier } from './editor-doc.ts';

/** 빈 캔버스에서 그리기의 캔버스 크기(cm) [가정](ADR-0264 결정 18) */
export const NEW_CANVAS = { width: 8_000, height: 6_000 } as const;

export type LayoutObject = Record<string, unknown>;
type Obj = LayoutObject;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function arcOf(v: unknown): Arc | undefined {
  if (!isObj(v)) return undefined;
  const k = ['cx', 'cy', 'innerRadius', 'outerRadius', 'startAngle', 'endAngle'] as const;
  if (!k.every((x) => int(v[x]) !== undefined)) return undefined;
  return { cx: v.cx as number, cy: v.cy as number, innerRadius: v.innerRadius as number, outerRadius: v.outerRadius as number, startAngle: v.startAngle as number, endAngle: v.endAngle as number };
}

function shapeOf(v: unknown): Shape {
  const o = isObj(v) ? v : {};
  const kind = o.kind === 'RECT' || o.kind === 'SECTOR' || o.kind === 'ARC_BAND' ? o.kind : 'POLYGON';
  const points = (Array.isArray(o.points) ? o.points : []).map((p) => [Number((p as unknown[])[0]), Number((p as unknown[])[1])] as Pt);
  const name = str(o.name);
  const arc = arcOf(o.arc);
  return { kind, points, ...(name !== undefined ? { name } : {}), ...(arc ? { arc } : {}) };
}

function seatOf(v: unknown): Seat {
  const o = isObj(v) ? v : {};
  const tierId = str(o.tierId);
  const gateZone = str(o.gateZone);
  return {
    seatId: String(o.seatId ?? ''),
    row: String(o.row ?? ''),
    number: Number(o.number),
    x: Number(o.x),
    y: Number(o.y),
    ...(tierId !== undefined ? { tierId } : {}),
    ...(o.wheelchair === true ? { wheelchair: true as const } : {}),
    ...(o.unavailable === true ? { unavailable: true as const } : {}),
    ...(o.restrictedView === true ? { restrictedView: true as const } : {}),
    ...(gateZone !== undefined ? { gateZone } : {}),
  };
}

const FILL_KEYS = ['method', 'targetCount', 'rows', 'seatsPerRow', 'rowShape', 'seatSpacingCm', 'rowSpacingCm', 'aisles', 'aisleWidthCm', 'rowLabel', 'firstNumber', 'numberFrom', 'facingDeg'] as const;

/** 채우기 규칙은 계약의 칸만 남긴다(본문 SeatFillRuleInput은 정의 밖 칸을 400으로 거절한다) */
export function cleanFillRule(v: unknown): FillRule | undefined {
  if (!isObj(v) || (v.method !== 'COUNT' && v.method !== 'GRID')) return undefined;
  const out: Obj = {};
  for (const k of FILL_KEYS) if (v[k] !== undefined && v[k] !== null) out[k] = v[k];
  return out as unknown as FillRule;
}

function sectionOf(v: unknown): Section {
  const o = isObj(v) ? v : {};
  const level = str(o.level);
  const tierId = str(o.tierId);
  const gateZone = str(o.gateZone);
  const fillRule = cleanFillRule(o.fillRule);
  const l = isObj(o.label) ? o.label : undefined;
  const label = l && (int(l.x) !== undefined || int(l.y) !== undefined) ? { ...(int(l.x) !== undefined ? { x: l.x as number } : {}), ...(int(l.y) !== undefined ? { y: l.y as number } : {}) } : undefined;
  return {
    sectionId: String(o.sectionId ?? ''),
    name: String(o.name ?? ''),
    ...(level !== undefined ? { level } : {}),
    shape: shapeOf(o.shape),
    ...(label ? { label } : {}),
    ...(tierId !== undefined ? { tierId } : {}),
    ...(gateZone !== undefined ? { gateZone } : {}),
    ...(fillRule ? { fillRule } : {}),
    seats: (Array.isArray(o.seats) ? o.seats : []).map(seatOf),
  };
}

/** 불러오기·저장 응답·가져오기 결과의 배치 → 에디터 문서(색인과 응답 전용 칸은 버린다) */
export function docFromLayout(layout: unknown): EditorDoc {
  const o = isObj(layout) ? layout : {};
  const c = isObj(o.canvas) ? o.canvas : {};
  const sections = (Array.isArray(o.sections) ? o.sections : []).map(sectionOf);
  const tiers: Tier[] = (Array.isArray(o.priceTiers) ? o.priceTiers : []).filter(isObj).map((t) => ({ tierId: String(t.tierId), name: String(t.name), price: int(t.price) ?? null }));
  const templateVenueId = str(o.templateVenueId);
  const stage = (Array.isArray(o.stage) ? o.stage : []).map(shapeOf);
  const autoAssignFocus = movedFocusOf(o.autoAssignFocus, stage);
  return {
    canvas: { width: int(c.width) ?? NEW_CANVAS.width, height: int(c.height) ?? NEW_CANVAS.height },
    stage,
    order: sections.map((s) => s.sectionId),
    sections: Object.fromEntries(sections.map((s) => [s.sectionId, s])),
    priceTiers: tiers,
    ...(templateVenueId !== undefined ? { templateVenueId } : {}),
    ...(autoAssignFocus ? { autoAssignFocus } : {}),
  };
}

/** 서버는 늘 실제로 쓰는 기준점을 준다. 무대의 무게중심과 같으면 옮긴 것이 아니므로 비워, 무대를 옮길 때 따라가게 한다 */
function movedFocusOf(v: unknown, stage: readonly Shape[]): { x: number; y: number } | undefined {
  const o = isObj(v) ? v : {};
  const [x, y] = [int(o.x), int(o.y)];
  if (x === undefined || y === undefined) return undefined;
  const center = stageCenterOf(stage);
  return center && center.x === x && center.y === y ? undefined : { x, y };
}

/** 빈 캔버스 문서(빈 캔버스에서 그리기) */
export const emptyDoc = (): EditorDoc => ({ canvas: { ...NEW_CANVAS }, stage: [], order: [], sections: {}, priceTiers: [] });

export const sectionsInOrder = (doc: EditorDoc): Section[] => doc.order.map((id) => doc.sections[id]!).filter(Boolean);
export const seatTotal = (doc: EditorDoc): number => doc.order.reduce((n, id) => n + (doc.sections[id]?.seats.length ?? 0), 0);

function shapeBody(s: Shape): Obj {
  return { kind: s.kind, points: s.points.map(([x, y]) => [x, y]), ...(s.name !== undefined ? { name: s.name } : {}), ...(s.arc && (s.kind === 'SECTOR' || s.kind === 'ARC_BAND') ? { arc: { ...s.arc } } : {}) };
}

function seatBody(x: Seat): Obj {
  return {
    seatId: x.seatId,
    row: x.row,
    number: x.number,
    x: x.x,
    y: x.y,
    ...(x.tierId !== undefined ? { tierId: x.tierId } : {}),
    ...(x.wheelchair ? { wheelchair: true } : {}),
    ...(x.unavailable ? { unavailable: true } : {}),
    ...(x.restrictedView ? { restrictedView: true } : {}),
    ...(x.gateZone !== undefined ? { gateZone: x.gateZone } : {}),
  };
}

/** 가격을 모두 채웠으면 그 가격 등급, 아니면 undefined(본문에 싣지 않는다. 저장은 saveBlockers가 먼저 막는다) */
const tiersBody = (tiers: readonly Tier[]): Obj[] | undefined => (tiers.every((t) => t.price !== null) ? tiers.map((t) => ({ tierId: t.tierId, name: t.name, price: t.price })) : undefined);

/**
 * 저장 본문(SeatMapLayoutInput, 닫힌 스키마). layoutVersion은 불러온 판(배치본이 없으면 0)이고 If-Match와 같다.
 * 가격 등급은 늘 보낸다(빈 목록도 보낸다. 보내지 않으면 서버가 지금 등급을 쓰는데, 에디터가 보이는 등급과 달라질 수 있다)
 */
export function saveBody(doc: EditorDoc, version: number): Obj {
  const tiers = tiersBody(doc.priceTiers);
  return {
    layoutVersion: version,
    ...(doc.templateVenueId !== undefined ? { templateVenueId: doc.templateVenueId } : {}),
    ...(tiers ? { priceTiers: tiers } : {}),
    ...(doc.autoAssignFocus ? { autoAssignFocus: { ...doc.autoAssignFocus } } : {}),
    canvas: { width: doc.canvas.width, height: doc.canvas.height },
    stage: doc.stage.map(shapeBody),
    sections: sectionsInOrder(doc).map((s) => ({
      sectionId: s.sectionId,
      name: s.name,
      ...(s.level !== undefined ? { level: s.level } : {}),
      shape: shapeBody(s.shape),
      ...(s.label ? { label: { ...s.label } } : {}),
      ...(s.tierId !== undefined ? { tierId: s.tierId } : {}),
      ...(s.gateZone !== undefined ? { gateZone: s.gateZone } : {}),
      ...(s.fillRule ? { fillRule: { ...s.fillRule } } : {}),
      seats: s.seats.map(seatBody),
    })),
  };
}
