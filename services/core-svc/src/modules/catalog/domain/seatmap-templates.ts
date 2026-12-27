// 좌석맵 템플릿 카탈로그(ADR-0066, ADR-0264 결정 15~17). 배포 때 넣는 정적 JSON 파일을 읽고,
// 목표 좌석 수를 구역 비율로 나눠 템플릿에서 만들기 본문(SeatMapLayoutInput)을 만든다. 순수 함수만 둔다.
import { splitCapacity } from '@peaket/validation/seatmap-checks';
import type { LayoutShape } from './seatmap-import.js';
import type { LayoutInput } from './seatmap-layout.js';

/** 제공하는 템플릿 코드(공연장 형태별 정적 정의). 목록 API의 차례는 이 순서가 아니라 템플릿 파일 이름 순이다 */
export const TEMPLATE_CODES = [
  'ARENA-END', 'ARENA-THRUST', 'ARENA-CENTER', 'DOME', 'STADIUM', 'THEATER-L', 'THEATER-M', 'THEATER-S', 'HALL', 'FLAT',
  // 실제 공연장의 구역 이름을 따른 것(ADR-0609). 파일은 tools/ci/venue-templates.mjs가 만든다
  'KSPO-DOME', 'GOCHEOK-SKYDOME', 'INSPIRE-ARENA', 'JAMSIL-ARENA', 'OLYMPIC-HANDBALL', 'JANGCHUNG-ARENA', 'OLYMPIC-HALL', 'BLUESQUARE-WON', 'PEACE-HALL',
] as const;
export type TemplateCode = (typeof TEMPLATE_CODES)[number];
export type TemplateFamily = 'ARENA' | 'DOME' | 'STADIUM' | 'THEATER' | 'HALL' | 'FLAT';

export interface TemplateVariant {
  key: string;
  label: string;
  kind: 'CHOICE' | 'NUMBER' | 'BOOLEAN';
  options?: string[];
  min?: number;
  max?: number;
  defaultValue?: unknown;
}

export interface TemplateSection {
  sectionId: string;
  name: string;
  level?: string;
  tierId?: string;
  shape: LayoutShape;
  /** 기본 채우기 규칙. targetCount는 만들 때 목표 좌석 수 배분으로 바꾼다 */
  fillRule: Record<string, unknown>;
  /** 비율 배분에 쓰는 기본 좌석 수(없으면 1) */
  defaultCapacity: number;
}

export interface TemplateDefinition {
  templateId: string;
  code: TemplateCode;
  name: string;
  family: TemplateFamily;
  defaultCapacity: number;
  levelCount: number;
  summary: string;
  variants: TemplateVariant[];
  schematicUrl: string;
  version: number;
  /** 실제 공연장이면 그 이름, 흔한 모양이면 null */
  venueName: string | null;
  /** 실제 공연장의 좌석 수 근거 */
  capacityNote: string | null;
  canvas: { width: number; height: number };
  stage: LayoutShape[];
  sections: TemplateSection[];
  /** 등급 기본값(템플릿에서 만들 때 함께 넣는다) */
  priceTiers?: { tierId: string; name: string; price: number }[];
}

export interface TemplateSummary {
  templateId: string;
  code: TemplateCode;
  name: string;
  family: TemplateFamily;
  defaultCapacity: number;
  levelCount: number;
  sectionCount: number;
  summary: string;
  variants: TemplateVariant[];
  schematicUrl: string;
  version: number;
  /** 실제 공연장이면 그 이름, 흔한 모양이면 null */
  venueName: string | null;
  /** 실제 공연장의 좌석 수 근거 */
  capacityNote: string | null;
}

export interface TemplateCatalog {
  list(): TemplateSummary[];
  get(templateId: string): TemplateDefinition | undefined;
}

export const summaryOf = (t: TemplateDefinition): TemplateSummary => ({
  templateId: t.templateId,
  code: t.code,
  name: t.name,
  family: t.family,
  defaultCapacity: t.defaultCapacity,
  levelCount: t.levelCount,
  sectionCount: t.sections.length,
  summary: t.summary,
  variants: t.variants,
  schematicUrl: t.schematicUrl,
  version: t.version,
  venueName: t.venueName,
  capacityNote: t.capacityNote,
});

/**
 * 고른 변형이 템플릿이 정한 키·종류·범위 안인가. 틀리면 `VARIANT_*:<키>` 오류 코드, 맞으면 undefined.
 * 보내지 않은 변형 가운데 기본값이 있는 것은 `given`에 채워 넣는다(받은 객체를 고친다).
 * 모르는 키는 오타로 보고 거절한다(조용히 버리면 화면이 고른 값과 다른 배치가 만들어진다).
 */
export function variantProblem(t: TemplateDefinition, variant: Record<string, unknown> | undefined): string | undefined {
  const given = variant ?? {};
  const known = new Map(t.variants.map((v) => [v.key, v]));
  for (const [k, v] of Object.entries(given)) {
    const def = known.get(k);
    if (!def) return `VARIANT_UNKNOWN:${k}`;
    if (def.kind === 'BOOLEAN' && typeof v !== 'boolean') return `VARIANT_TYPE:${k}`;
    if (def.kind === 'NUMBER' && !(typeof v === 'number' && Number.isInteger(v) && (def.min === undefined || v >= def.min) && (def.max === undefined || v <= def.max))) return `VARIANT_RANGE:${k}`;
    if (def.kind === 'CHOICE' && (typeof v !== 'string' || !(def.options ?? []).includes(v))) return `VARIANT_CHOICE:${k}`;
  }
  for (const def of t.variants) {
    if (def.defaultValue !== undefined && given[def.key] === undefined) given[def.key] = def.defaultValue;
  }
  return undefined;
}

/** 템플릿에서 만들기 본문. 좌석은 없고 구역마다 목표 수가 든 fillRule이 있다 */
export function templateLayout(t: TemplateDefinition, target: number): LayoutInput | undefined {
  const split = splitCapacity(t.sections, target);
  if (!split) return undefined;
  return {
    layoutVersion: 0,
    templateVenueId: t.templateId,
    canvas: { width: t.canvas.width, height: t.canvas.height },
    stage: t.stage,
    sections: t.sections.map((s) => ({
      sectionId: s.sectionId,
      name: s.name,
      ...(s.level !== undefined ? { level: s.level } : {}),
      ...(s.tierId !== undefined ? { tierId: s.tierId } : {}),
      shape: s.shape,
      fillRule: { ...s.fillRule, targetCount: split.get(s.sectionId)! },
      seats: [],
    })),
    priceTiers: t.priceTiers ?? [],
  };
}
