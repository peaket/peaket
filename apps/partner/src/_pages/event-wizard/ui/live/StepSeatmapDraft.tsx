'use client';
// 3단계 좌석맵(ADR-0607 결정 1). 공연을 등록하기 전이라 초안에만 저장하고, 등록할 때 함께 저장한다. 건너뛰고 나중에 만들어도 된다.
import type { DraftAutosave } from '@/features/partner-draft';
import { DraftSeatmapEditor } from '@/widgets/seatmap-editor';
import { FieldMessage } from './fields';

export function StepSeatmapDraft({ autosave, error }: { autosave: DraftAutosave; error: string | undefined }) {
  return (
    <section className="col" style={{ gap: 12 }} aria-labelledby="h-seat">
      <div className="card pad col" style={{ gap: 6 }}>
        <h2 id="h-seat">좌석맵과 가격 등급</h2>
        <p className="t-sm muted">여기서 만든 좌석맵은 [공연 등록]을 누를 때 함께 저장됩니다. 지금 만들지 않고 등록한 뒤에 만들어도 됩니다.</p>
        <FieldMessage id="h-seat" error={error} />
      </div>
      <DraftSeatmapEditor autosave={autosave} />
    </section>
  );
}
