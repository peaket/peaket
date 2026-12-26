// SCR-065 판매자 정보 변경의 승인·반려 사유(F-07-9, J-T45). 사유 범주는 파트너에게 보이고 내부 사유는 보이지 않는다.
import { FieldError } from '@peaket/ds/Field';
import { Select } from '@peaket/ds/Select';
import { TextArea } from '@peaket/ds/TextArea';
import type { SellerRejectionCategory } from '@peaket/api-client/model';
import { SELLER_REJECTION_OPTIONS, decisionLabel, type SellerReviewDecision } from '../model/seller-review';
import type { SellerReview } from '../model/use-seller-review';

export function SellerReviewForm({ decision, review }: { decision: SellerReviewDecision; review: SellerReview }) {
  const { draft } = review;
  return (
    <section className="card-flat col" style={{ gap: 10, padding: 14 }} aria-labelledby="h-seller-review-reason">
      <h4 className="t-sm fw-b" id="h-seller-review-reason">{decisionLabel(decision)} 사유</h4>
      {decision === 'REJECTED' ? (
        <Select
          id="seller-review-category"
          ref={review.categoryRef}
          label="사유 범주(파트너에게 보입니다)"
          placeholder="사유 범주를 고르세요"
          options={SELLER_REJECTION_OPTIONS.map((o) => ({ value: o.code, label: o.label }))}
          value={draft.category ?? ''}
          error={draft.fieldErrors.category}
          onChange={(e) => review.edit({ category: e.target.value as SellerRejectionCategory })}
        />
      ) : null}
      <TextArea
        id="seller-review-reason"
        ref={review.reasonRef}
        label="내부 사유(파트너에게 보이지 않습니다)"
        hint="1~500자로 적습니다. 승인과 반려 모두 필요합니다."
        rows={3}
        maxLength={500}
        value={draft.reason}
        error={draft.fieldErrors.reason}
        onChange={(e) => review.edit({ reason: e.target.value })}
      />
      {draft.error ? <div role="alert"><FieldError>{draft.error}</FieldError></div> : null}
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <button className="btn btn-outline" type="button" disabled={draft.busy} onClick={review.cancel}>
          취소
        </button>
        <button className="btn btn-primary" type="button" disabled={draft.busy} onClick={() => void review.decide()}>
          {draft.busy ? '처리 중…' : `${decisionLabel(decision)}하기`}
        </button>
      </div>
    </section>
  );
}
