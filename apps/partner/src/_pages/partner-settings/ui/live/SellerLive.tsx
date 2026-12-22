'use client';
// F-07-9 T1 SCR-020 판매자 정보 실제 판(LCH-170, openapi getPartnerSellerProfile·createPartnerSellerProfileChangeRequest, d5 §6.1 ⑧).
// 판매자 정보 7항목·마지막 확인·검토 중 변경 요청이나 가장 최근 요청의 결과를 읽고, 파트너 관리자만 [변경 요청] → 바꿀 항목·새 값·근거 서류 → POST(202)한다.
// 실무자는 읽기만 하고 이유 글을 본다(서버도 partner_admin만 받는다, 403). 계좌 전체 번호는 읽지도 쓰지도 않는다.
// 대화상자는 태블릿·데스크톱에서만 연다(d5 §3.9: 판매자 정보 변경 요청은 휴대폰 범위 밖, 안내 카드는 SellerLiveView).
import { useState } from 'react';
import { REFUND_BANKS } from '@peaket/validation/refund-account';
import { useAdminGate } from '@/features/admin-only';
import { createSellerProfileChangeRequest, getPartnerSellerProfile, getPayoutAccount, type SellerChangeState, type SellerProfileField } from '@/shared/api/partner-live';
import { isProblem } from '@/shared/api/problem';
import { useAsync } from '@/shared/ui/Async';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { Modal } from '@/shared/ui/Modal';
import {
  SELLER_PROFILE_FIELDS,
  sellerChangeBody,
  sellerChangeDraftError,
  sellerChangeProblemMessage,
  sellerChangeSuccessText,
  sellerProfileRows,
  type SellerChangeDraft,
} from '../../model/seller-live';
import { SellerLiveView, type SellerLiveMessage } from '../seller-live-view';

const BANK_NAMES: Readonly<Record<string, string>> = Object.fromEntries(REFUND_BANKS.map((b) => [b.code, b.label]));

interface Loaded {
  profile: Awaited<ReturnType<typeof getPartnerSellerProfile>>;
  payout: Awaited<ReturnType<typeof getPayoutAccount>> | null;
}

type Step = 'closed' | 'open';

export function SellerLive({ isMember: memberInPreview }: { isMember: boolean }) {
  // 페이지가 넘기는 값은 시안의 역할이라 실제 화면에서는 늘 false다. 실제 역할은 내 세션에서 온다
  const gate = useAdminGate();
  const isMember = memberInPreview || gate.isMember;
  // 판매자 정보는 필수, 정산 계좌는 없어도 화면을 그린다(Promise.allSettled).
  const loaded = useAsync<Loaded>('seller-profile', async (signal) => {
    const [profile, payout] = await Promise.allSettled([getPartnerSellerProfile(signal), getPayoutAccount(signal)]);
    if (profile.status === 'rejected') throw profile.reason;
    return { profile: profile.value, payout: payout.status === 'fulfilled' ? payout.value : null };
  });
  const [message, setMessage] = useState<SellerLiveMessage | null>(null);
  const [step, setStep] = useState<Step>('closed');
  const [checked, setChecked] = useState<readonly SellerProfileField[]>([]);
  const [values, setValues] = useState<Partial<Record<SellerProfileField, string>>>({});
  const [evidenceRef, setEvidenceRef] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const data = loaded.status === 'ready' ? loaded.data : null;
  const picked = SELLER_PROFILE_FIELDS.filter((f) => checked.includes(f.field));
  const currentOf = (field: SellerProfileField): string =>
    data ? (sellerProfileRows(data.profile.seller).find((row) => row.field === field)?.value ?? '') : '';

  function open() {
    if (isMember) return;
    setChecked([]);
    setValues({});
    setEvidenceRef('');
    setFormError(null);
    setStep('open');
  }

  function close() {
    if (busy) return;
    setStep('closed');
    setFormError(null);
  }

  function toggle(field: SellerProfileField) {
    setChecked((prev) => {
      if (prev.includes(field)) {
        setValues((v) => {
          const next = { ...v };
          delete next[field];
          return next;
        });
        return prev.filter((f) => f !== field);
      }
      return [...prev, field];
    });
  }

  async function submit() {
    if (loaded.status !== 'ready') return;
    const draft: SellerChangeDraft = { ...collectDraft(checked, values), evidenceRef };
    const invalid = sellerChangeDraftError(draft);
    if (invalid) {
      setFormError(invalid);
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const state: SellerChangeState = await createSellerProfileChangeRequest(sellerChangeBody(draft));
      // 새 요청이 가장 최근 요청이 되므로 앞 요청의 결과는 지운다(settlement §6 '어느 결과를 보이나')
      loaded.setData({ ...loaded.data, profile: { ...loaded.data.profile, pendingChange: state, lastDecision: null } });
      setStep('closed');
      setMessage({ kind: 'success', text: sellerChangeSuccessText(state) });
    } catch (e) {
      const problem = isProblem(e) ? e : null;
      if (problem && gate.noteRefusal(problem)) {
        setStep('closed');
        setMessage({ kind: 'error', text: sellerChangeProblemMessage(problem) });
      } else if (problem && problem.status === 409) {
        // 다른 사람이 먼저 냈거나 이 요청이 이미 접수됐다. 검토 중 요청을 다시 읽어 배지로 보인다
        setStep('closed');
        setMessage({ kind: 'error', text: sellerChangeProblemMessage(problem) });
        loaded.reload();
      } else {
        setFormError(problem ? sellerChangeProblemMessage(problem) : '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SellerLiveView
        mode={loaded.status === 'ready' ? 'ready' : loaded.status}
        isMember={isMember}
        profile={data?.profile ?? null}
        payout={data?.payout ?? null}
        message={message}
        error={loaded.status === 'error' ? loaded.error : null}
        bankNames={BANK_NAMES}
        mobileNotice={<BigScreenNotice title="판매자 정보 변경 요청은 태블릿이나 데스크톱에서 합니다" />}
        onRetry={loaded.reload}
        onChangeRequest={open}
      />

      {step === 'open' && data ? (
        <div className="max-md:hidden">
          <Modal id="seller-req-live" defaultOpen persistent labelledBy="sr-live-t" describedBy="sr-live-w" maxWidth={520} sheetOnMobile={false}>
            <h2 className="dialog-title" id="sr-live-t">
              판매자 정보 변경 요청
            </h2>
            {formError ? (
              <div className="banner banner-danger" role="alert">
                <i className="ic ic-alert-circle" aria-hidden="true" />
                <div className="banner-body">{formError}</div>
              </div>
            ) : null}
            <fieldset className="col" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="label" style={{ marginBottom: 10 }}>
                바꿀 항목 (필수)
              </legend>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '10px 16px' }}>
                {SELLER_PROFILE_FIELDS.map((f, i) => (
                  <label key={f.field} className="check-row" htmlFor={`sr-live-c${i + 1}`}>
                    <input
                      className="cb"
                      id={`sr-live-c${i + 1}`}
                      type="checkbox"
                      checked={checked.includes(f.field)}
                      disabled={busy}
                      onChange={() => toggle(f.field)}
                    />
                    {f.label}
                  </label>
                ))}
              </div>
            </fieldset>
            {picked.length > 0 ? (
              <div className="col" style={{ gap: 12 }}>
                {picked.map((f) => (
                  <div className="field" key={f.field}>
                    <label className="label" htmlFor={`sr-live-v-${f.field}`}>
                      {f.label} 새 값 (필수)
                    </label>
                    <input
                      className="input"
                      id={`sr-live-v-${f.field}`}
                      type={f.field === 'email' ? 'email' : f.field === 'phone' ? 'tel' : 'text'}
                      autoComplete="off"
                      placeholder={currentOf(f.field)}
                      value={values[f.field] ?? ''}
                      disabled={busy}
                      onChange={(e) => setValues((v) => ({ ...v, [f.field]: e.target.value }))}
                    />
                  </div>
                ))}
              </div>
            ) : null}
            <div className="field">
              <label className="label" htmlFor="sr-live-ref">
                근거 서류 참조
              </label>
              <input
                className="input"
                id="sr-live-ref"
                type="text"
                autoComplete="off"
                maxLength={500}
                value={evidenceRef}
                disabled={busy}
                aria-describedby="sr-live-ref-h"
                placeholder="예: 사업자등록증 2026-1234"
                onChange={(e) => setEvidenceRef(e.target.value)}
              />
              <span className="hint" id="sr-live-ref-h">
                파일은 받지 않습니다. 비워 두어도 됩니다.
              </span>
            </div>
            <div className="banner banner-warning" id="sr-live-w">
              <i className="ic ic-alert" aria-hidden="true" />
              <div className="banner-body">
                상호나 대표자를 바꾸면 PEAKET 운영자가 판매자 정보를 다시 확인합니다(POL-039). 확인이 끝날 때까지 지금 정보가 공연 상세와 결제 화면에 보입니다.
              </div>
            </div>
            <div className="dialog-actions">
              <button className="btn btn-outline" type="button" disabled={busy} onClick={close}>
                요청하지 않고 닫기
              </button>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void submit()}>
                {busy ? <span className="spinner" aria-hidden="true" /> : null}
                변경을 요청합니다
              </button>
            </div>
          </Modal>
        </div>
      ) : null}
    </>
  );
}

/** 체크한 항목만 담는다. 체크하지 않은 칸은 본문에서 뺀다 */
function collectDraft(checked: readonly SellerProfileField[], values: Partial<Record<SellerProfileField, string>>): SellerChangeDraft {
  const picked: Partial<Record<SellerProfileField, string>> = {};
  for (const field of checked) picked[field] = values[field] ?? '';
  return { values: picked };
}
