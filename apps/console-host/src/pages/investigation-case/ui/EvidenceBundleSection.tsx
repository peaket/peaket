// SCR-071 ⑦ 증거 묶음: 만들기와 목록. 묶음 하나의 열람·내보내기·보존은 BundleCard가 갖는다.
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@peaket/ds/Skeleton';
import { toast } from '@peaket/ds/Toast';
import { Widget } from '@peaket/ds/Widget';
import { BigScreenNote } from '@/features/screen-access';
import { evidenceBundlesQuery } from '../model/case-queries';
import type { CaseDetail } from '../model/investigation-case';
import { investigations, type CaseDesk } from '../model/use-case-desk';
import { BundleCard } from './BundleCard';

export interface EvidenceBundleSectionProps {
  detail: CaseDetail;
  desk: CaseDesk;
  isPhone: boolean;
}

/** 서버는 조치한 사건의 묶음만 만든다(case-not-actioned) */
const HAS_BUNDLE: readonly string[] = ['ACTIONED', 'OBJECTED', 'REVERSED'];

export function EvidenceBundleSection({ detail, desk, isPhone }: EvidenceBundleSectionProps) {
  const read = useQuery({ ...evidenceBundlesQuery(detail.eventId), enabled: detail.eventId !== '' });
  const bundles = (read.data ?? []).filter((b) => b.caseId === detail.caseId);
  const canMake = HAS_BUNDLE.includes(detail.status);

  if (detail.status === 'CLEARED') return <Widget title="증거 묶음"><p className="t-sm muted">정상 종료한 사건은 증거 묶음을 만들지 않습니다</p></Widget>;
  if (!canMake && bundles.length === 0) {
    return (
      <Widget title="증거 묶음">
        <p className="t-sm muted">조치한 뒤에 만들 수 있습니다</p>
        <p className="t-xs muted">기관 제출은 접수된 자료 요청에 묶어서만, 기획사 보고는 회차 집계만 냅니다</p>
      </Widget>
    );
  }
  return (
    <Widget title="증거 묶음" bodyGap={12}>
      {read.isPending ? <Skeleton height={72} /> : null}
      {read.isLoadingError ? (
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">증거 묶음 목록을 불러오지 못했습니다.</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
        </div>
      ) : null}
      {read.data === null ? <p className="t-sm" role="note">이 환경에는 증거 저장소가 연결되지 않아 증거 묶음을 만들 수 없습니다.</p> : null}
      {read.data && bundles.length === 0 ? <p className="t-sm muted">조치가 끝나면 시스템이 저절로 만듭니다. 아직 없으면 직접 만들 수 있습니다.</p> : null}
      {bundles.map((b) => <BundleCard key={b.bundleId} bundle={b} desk={desk} isPhone={isPhone} />)}
      {isPhone ? <BigScreenNote what="증거 묶음 만들기와 내보내기는 태블릿이나 데스크톱에서 합니다" /> : null}
      {read.data && canMake && !isPhone ? <MakeBundleForm detail={detail} desk={desk} hasBundle={bundles.length > 0} /> : null}
    </Widget>
  );
}

function MakeBundleForm({ detail, desk, hasBundle }: { detail: CaseDetail; desk: CaseDesk; hasBundle: boolean }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim() === '') return setError('만드는 까닭을 적어 주세요');
    setError('');
    const body = { reason: reason.trim() };
    const result = await desk.run(async (send) => {
      const { createOpsFraudCaseEvidenceBundle } = await investigations();
      return send(['bundle', body], (key) => createOpsFraudCaseEvidenceBundle(detail.caseId, body, { headers: { 'Idempotency-Key': key } }));
    });
    if (!result.isDone) return setError(result.message);
    setReason('');
    toast.success('증거 묶음을 만들고 있습니다. 봉인되면 내보낼 수 있습니다');
    await desk.reload.bundles();
  };

  return (
    <form className="field" aria-label="증거 묶음 만들기" onSubmit={(e) => void submit(e)}>
      <label className="col" style={{ gap: 6 }}>
        <span className="label">{hasBundle ? '새 묶음을 만드는 까닭(필수)' : '만드는 까닭(필수)'}</span>
        <input className="input" maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error ? <p className="error-msg" role="alert">{error}</p> : null}
      <button className="btn btn-secondary btn-sm" type="submit" disabled={desk.isBusy} style={{ alignSelf: 'flex-start' }}>증거 묶음 만들기</button>
    </form>
  );
}
