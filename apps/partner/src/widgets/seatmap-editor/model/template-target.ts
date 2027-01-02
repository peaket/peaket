// 등록 전 초안에서 템플릿으로 시작하기(ADR-0607 결정 7). 서버의 템플릿에서 만들기와 같은 함수로 목표 좌석 수를 나눈다.
import { splitCapacity } from '@peaket/validation/seatmap-checks';

interface TemplateLayout {
  sections: { sectionId: string; name?: string; tierId?: string; fillRule?: { targetCount?: number } }[];
  priceTiers?: { tierId: string; name: string }[];
}

/** 기본 좌석 수로 만든 템플릿 배치를 목표 좌석 수에 맞춘다. 목표가 구역 수보다 적으면 undefined */
export function templateAt(layout: unknown, target: number): unknown {
  const { sections } = layout as TemplateLayout;
  const split = splitCapacity(
    sections.map((s) => ({ sectionId: s.sectionId, defaultCapacity: s.fillRule?.targetCount ?? 1 })),
    target,
  );
  if (!split) return undefined;
  return { ...(layout as TemplateLayout), sections: sections.map((s) => ({ ...s, fillRule: { ...s.fillRule, targetCount: split.get(s.sectionId)! } })) };
}

export interface SectionSeats {
  sectionId: string;
  name: string;
  /** 등급 기본값. 템플릿이 정하지 않았으면 null */
  tier: string | null;
  seats: number;
}

/** 목표 좌석 수를 나눈 구역별 좌석 수. 나눌 수 없는 목표면 null */
export function sectionSeatsAt(layout: unknown, target: number): SectionSeats[] | null {
  const split = templateAt(layout, target) as TemplateLayout | undefined;
  if (!split) return null;
  return split.sections.map((s) => ({ sectionId: s.sectionId, name: s.name ?? s.sectionId, tier: split.priceTiers?.find((t) => t.tierId === s.tierId)?.name ?? null, seats: s.fillRule?.targetCount ?? 0 }));
}
