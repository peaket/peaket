// SCR-071 증거 묶음 목록과 연 묶음의 내용. 묶음 하나의 내보내기·보존 칸은 BundleCard가 그린다.
import type { Bundle, BundleDetail, EvidenceBundles, HoldReason } from '../model/use-evidence-bundles';

export interface EvidenceBundleSectionProps {
  bundles: readonly Bundle[];
  busy: boolean;
  evidence: EvidenceBundles;
}

const BASIS_MAX = 500;
const EXPORT_REASON_MAX = 1000;

function BundleCard({ bundle: b, busy, evidence }: { bundle: Bundle; busy: boolean; evidence: EvidenceBundles }) {
  const bundleId = String(b.bundleId);
  const input = evidence.inputs[bundleId];
  return (
    <li className="card-flat pad col" style={{ gap: 6 }}>
      <span className="mono t-xs">{bundleId} · {String(b.status)} · {String(b.holdReason)}</span>
      <button className="btn btn-ghost btn-sm" type="button" onClick={() => void evidence.open(bundleId)}>묶음 열기</button>
      <div className="row wrap" style={{ gap: 6 }}>
        <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => void evidence.exportAs(bundleId, 'COMPLAINT')}>고소·고발용 요약</button>
        <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => void evidence.exportAs(bundleId, 'PROMOTER')}>기획사 보고(회차 집계)</button>
      </div>
      <div className="row wrap" style={{ gap: 6, alignItems: 'flex-end' }}>
        <label className="field grow">
          <span className="label">자료 요청 번호(기관 제출에 필수)</span>
          <input className="input input-sm" value={input?.dataRequestId ?? ''} onChange={(e) => evidence.edit(bundleId, { dataRequestId: e.target.value })} />
        </label>
        <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => void evidence.exportAs(bundleId, 'AUTHORITY')}>기관 제출</button>
      </div>
      <label className="field">
        <span className="label">보존 근거(5~500자, 개인정보를 적지 마세요)</span>
        <input className="input input-sm" maxLength={BASIS_MAX} value={input?.basis ?? ''} onChange={(e) => evidence.edit(bundleId, { basis: e.target.value })} />
      </label>
      <div className="row wrap" style={{ gap: 6 }}>
        {b.holdReason === 'OBJECTION' ? (
          <>
            <select className="input input-sm" aria-label="바꿀 보존 이유" value={input?.holdReason ?? 'DISPUTE'} onChange={(e) => evidence.edit(bundleId, { holdReason: e.target.value as HoldReason })}>
              <option value="DISPUTE">분쟁</option>
              <option value="INVESTIGATION">수사</option>
            </select>
            <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={() => void evidence.changeHold(b)}>보존 이유 바꾸기</button>
          </>
        ) : (
          <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={() => void evidence.requestHoldEnd(b)}>보존 끝 요청</button>
        )}
      </div>
    </li>
  );
}

function BundleDetailCard({ detail: { bundleId, data } }: { detail: BundleDetail }) {
  const custody = Array.isArray(data.custody) ? (data.custody as Record<string, unknown>[]) : [];
  return (
    <div className="card-flat pad col" style={{ gap: 4 }}>
      <p className="mono t-xs">{bundleId}</p>
      <p className="t-sm">상태 {String(data.status ?? '')} · 해시 {String(data.manifestSha256 ?? '')}</p>
      <p className="t-xs">파일 {Array.isArray(data.files) ? data.files.length : 0}개</p>
      <ul className="col" style={{ gap: 2 }}>
        {custody.map((c, i) => (
          <li key={i} className="t-xs">{String(c.kind ?? '')} · {String(c.actorId ?? '')}</li>
        ))}
      </ul>
    </div>
  );
}

export function EvidenceBundleSection({ bundles, busy, evidence }: EvidenceBundleSectionProps) {
  return (
    <section className="widget">
      <h2 className="t-sm fw-b">증거 묶음</h2>
      <button className="btn btn-secondary btn-sm" type="button" disabled={busy} onClick={() => void evidence.make()}>증거 묶음 만들기</button>
      {bundles.length > 0 ? (
        <label className="field">
          <span className="label">내보내기 사유(필수)</span>
          <input className="input" maxLength={EXPORT_REASON_MAX} value={evidence.exportReason} onChange={(e) => evidence.setExportReason(e.target.value)} />
        </label>
      ) : null}
      <ul className="col" style={{ gap: 8 }}>
        {bundles.map((b) => <BundleCard key={String(b.bundleId)} bundle={b} busy={busy} evidence={evidence} />)}
      </ul>
      {evidence.bundleDetail ? <BundleDetailCard detail={evidence.bundleDetail} /> : null}
    </section>
  );
}
