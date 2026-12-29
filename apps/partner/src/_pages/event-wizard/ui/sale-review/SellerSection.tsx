'use client';
// SCR-021 5단계의 판매자 정보 7항목(전자상거래법 §20②)과, 그 상호로 팬에게 나갈 중개자 고지.
import { performanceSellerNotice } from '@/shared/lib/seller-notice';
import type { SellerForm } from '../../model/sale-review-live';
import type { SaleReviewFormState } from '../../model/use-sale-review-form';
import { SaleReviewField } from './SaleReviewField';

const SELLER_FIELDS = [
  { key: 'legalName', label: '상호', type: 'text', maxLength: 100, autoComplete: 'off' },
  { key: 'representative', label: '대표자', type: 'text', maxLength: 100, autoComplete: 'off' },
  { key: 'businessRegNo', label: '사업자등록번호', type: 'text', maxLength: 20, autoComplete: 'off' },
  { key: 'phone', label: '전화', type: 'tel', maxLength: 30, autoComplete: 'tel' },
  { key: 'email', label: '전자우편', type: 'email', maxLength: 200, autoComplete: 'email' },
] as const;

export function SellerSection({ editor, disabled }: { editor: SaleReviewFormState; disabled: boolean }) {
  const { form, change, hasIssue, fieldsToReview } = editor;
  const changeSeller = (key: keyof SellerForm, value: string) => change((f) => ({ ...f, seller: { ...f.seller, [key]: value } }));
  const hasReportNumber = form.report.kind === 'NUMBER';
  return (
    <>
      <div className="banner banner-legal" role="note">
        <i className="ic ic-scale" aria-hidden="true" />
        <div className="banner-body">
          <span className="legal-tag">법정 고지</span>
          {performanceSellerNotice(form.seller.legalName)}
        </div>
      </div>
      <section className="card pad-lg col" style={{ gap: 14 }} aria-labelledby="sr-seller">
        <div className="section-title">
          <h2 id="sr-seller">판매자 정보 7항목</h2>
          <span className="t-xs muted">전자상거래법 §20②</span>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-[14px]">
          {SELLER_FIELDS.map(({ key, ...rest }) => (
            <SaleReviewField key={key} field={`seller.${key}`} {...rest} value={form.seller[key]} disabled={disabled} isInvalid={hasIssue(`seller.${key}`)} onChange={(value) => changeSeller(key, value)} />
          ))}
          <SaleReviewField
            field="seller.address"
            label="주소"
            maxLength={300}
            isWide
            value={form.seller.address}
            disabled={disabled}
            isInvalid={hasIssue('seller.address')}
            onChange={(value) => changeSeller('address', value)}
          />
          <fieldset className="field col-span-2" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="label">통신판매업 신고 (필수)</legend>
            <div className="row" style={{ gap: 16 }}>
              {(['NUMBER', 'EXEMPTION'] as const).map((kind) => (
                <label className="check-row" key={kind} htmlFor={`sr-report-${kind}`}>
                  <input
                    className="rd"
                    type="radio"
                    id={`sr-report-${kind}`}
                    name="sr-report"
                    checked={form.report.kind === kind}
                    disabled={disabled}
                    onChange={() => change((f) => ({ ...f, report: { ...f.report, kind } }))}
                  />
                  {kind === 'NUMBER' ? '신고번호 있음' : '면제 대상'}
                </label>
              ))}
            </div>
          </fieldset>
          <SaleReviewField
            field="report.value"
            label={hasReportNumber ? '통신판매업 신고번호' : '면제 근거'}
            maxLength={hasReportNumber ? 100 : 500}
            isWide
            value={form.report.value}
            disabled={disabled}
            isInvalid={hasIssue('report.value')}
            onChange={(value) => change((f) => ({ ...f, report: { ...f.report, value } }))}
          />
        </div>
        {fieldsToReview.length > 0 ? (
          <div className="banner banner-info" role="status">
            <i className="ic ic-info" aria-hidden="true" />
            <div className="banner-body">
              저장된 판매자 정보와 다른 항목: {fieldsToReview.join(' · ')}. 판매 승인을 요청하면 변경 요청도 함께 접수됩니다. PEAKET이 확인할 때까지는 지금 저장된 정보가 공연 상세와 결제 화면에 보입니다.
            </div>
          </div>
        ) : null}
      </section>
    </>
  );
}
