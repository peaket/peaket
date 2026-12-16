// 유스케이스: 좌석맵 템플릿 목록·하나·템플릿에서 만들기(openapi getPartnerSeatmapTemplates·getPartnerSeatmapTemplate·createPartnerProductionSeatmap, ADR-0066, ADR-0264 결정 17).
// 템플릿은 정적 파일이고, 만들기는 저장과 같은 공연 행 잠금·판 예약·잠금 검사를 그대로 쓴다(SeatmapLayouts.save).
import { Inject, Injectable } from '@nestjs/common';
import { layoutEtag, type SeatMapLayoutView } from '../domain/seatmap-layout.js';
import { type TemplateCatalog, type TemplateSummary, summaryOf, templateLayout, variantProblem } from '../domain/seatmap-templates.js';
import { SEATMAP_LAYOUT_STORE, type SeatmapLayoutStore } from '../domain/seatmap-ports.js';
import { notFound, seatmapInvalid, seatmapReplaceRequired } from './problems.js';
import { type Caller } from './import-seatmap.js';
import { SeatmapLayouts } from './seatmap-layouts.js';

export const SEATMAP_TEMPLATES = Symbol('SEATMAP_TEMPLATES');

export interface CreateFromTemplate {
  productionId: string;
  who: Caller;
  role: string;
  templateId: string;
  targetCapacity: number;
  variant?: Record<string, unknown>;
  replace: boolean;
}

@Injectable()
export class SeatmapTemplates {
  constructor(
    @Inject(SEATMAP_TEMPLATES) private readonly catalog: TemplateCatalog,
    @Inject(SEATMAP_LAYOUT_STORE) private readonly store: SeatmapLayoutStore,
    private readonly layouts: SeatmapLayouts,
  ) {}

  list(): { items: TemplateSummary[] } {
    return { items: this.catalog.list() };
  }

  // 기본 수용 인원으로 만든 좌석 배치를 함께 준다. 화면이 템플릿을 미리 그려 보는 데 쓴다.
  get(templateId: string): TemplateSummary & { layout: unknown } {
    const t = this.catalog.get(templateId);
    if (!t) throw notFound();
    const layout = templateLayout(t, t.defaultCapacity);
    if (!layout) throw notFound();
    return { ...summaryOf(t), layout };
  }

  async create(q: CreateFromTemplate): Promise<SeatMapLayoutView> {
    const t = this.catalog.get(q.templateId);
    if (!t) throw notFound();
    // 변형(variant)이 템플릿이 허용한 값인지 먼저 본다. 오류 글자는 '코드:필드' 꼴이라 쪼개 쓴다.
    const bad = variantProblem(t, q.variant);
    if (bad) throw seatmapInvalid([{ line: 0, field: `variant.${bad.split(':')[1] ?? ''}`, code: bad.split(':')[0]! }]);
    const body = templateLayout(t, q.targetCapacity);
    if (!body) throw seatmapInvalid([{ line: 0, field: 'targetCapacity', code: 'TARGET_TOO_SMALL' }]);
    const cur = await this.store.current(q.productionId, q.who.tenantId);
    if (cur === 'not-found') throw notFound();
    // 이미 좌석이 있는 공연은 replace 없이 덮어쓰지 않고 409로 답한다
    // (seatmap-replace-required, 지금 좌석 수를 함께 싣는다).
    const existing = cur?.doc.sections.reduce((n, s) => n + s.seats.length, 0) ?? 0;
    if (existing > 0 && !q.replace) throw seatmapReplaceRequired(existing);
    // 저장은 기존 판 번호를 If-Match로 다시 확인한다(그 사이 다른 저장이 있으면 412).
    body.layoutVersion = cur?.version ?? 0;
    return this.layouts.save({
      productionId: q.productionId,
      who: q.who,
      role: q.role,
      ifMatch: layoutEtag(cur?.version ?? 0),
      body,
    });
  }
}
