// SCR-045 ⑦ 예매 제한 중인 계정: 누가 왜 언제까지 막혀 있는지 보고, CS 책임자가 남용 제한을 푼다(POL-038 ⑤, ADR-0679).
import type { FormEvent } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { OpsBookingRestrictionPageItemsItem } from '@peaket/api-client/model';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { opsApiAvailable } from '@/shared/api';
import { kstDateTime } from '@/shared/lib/kst';
import { bookingRestrictionsQuery, RESTRICTION_REASONS } from '../model/booking-restrictions';
import { type LiftTarget, useRestrictionLift } from '../model/use-restriction-lift';

interface RestrictionTableProps {
  rows: readonly OpsBookingRestrictionPageItemsItem[];
  isLead: boolean;
  onLift(target: LiftTarget): void;
}

const RestrictionTable = ({ rows, isLead, onLift }: RestrictionTableProps) => (
  <div className="table-wrap table-scroll">
    <table className="table dense" style={{ minWidth: 720 }}>
      <caption className="sr-only">예매 제한 중인 계정. 최근에 막은 것부터 보입니다</caption>
      <thead>
        <tr>
          <th scope="col">계정</th>
          <th scope="col">까닭</th>
          <th scope="col">막은 때</th>
          <th scope="col">풀리는 때</th>
          <th scope="col">소명 기한</th>
          <th scope="col">풀기</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.restrictionId}>
            <td>
              <Link className="link" to={`/customers/${r.accountId}`}>
                …{r.accountId.slice(-12)}
              </Link>
            </td>
            <td>{RESTRICTION_REASONS[r.reason] ?? '그 밖의 까닭'}</td>
            <td>{kstDateTime(r.startsAt)}</td>
            <td>{kstDateTime(r.endsAt)}</td>
            <td>{kstDateTime(r.appealDueAt)}</td>
            <td>
              {r.reason !== 'ABUSE' ? <span className="t-xs muted">조사 사건에서 풉니다</span> : null}
              {r.reason === 'ABUSE' && isLead ? (
                <button className="btn btn-outline btn-sm" type="button" aria-label={`…${r.accountId.slice(-12)} 예매 제한 풀기`} onClick={() => onLift(r)}>
                  풀기
                </button>
              ) : null}
              {r.reason === 'ABUSE' && !isLead ? <span className="t-xs muted">CS 책임자가 풉니다</span> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

interface LiftFormProps {
  target: LiftTarget;
  reason: string;
  isBusy: boolean;
  onReason(reason: string): void;
  onSubmit(): void;
  onCancel(): void;
}

function LiftForm({ target, reason, isBusy, onReason, onSubmit, onCancel }: LiftFormProps) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim() !== '') onSubmit();
  };
  return (
    <form className="col" style={{ gap: 8 }} onSubmit={submit}>
      <p className="t-sm">
        계정 …{target.accountId.slice(-12)}의 예매 제한을 지금 풉니다. 소명을 기다리지 않고 바로 예매할 수 있게 됩니다. 누가 왜 풀었는지는 감사 기록에 남습니다.
      </p>
      <div className="field">
        <label className="label" htmlFor="restriction-lift-reason">
          푸는 까닭 <span className="opt">(필수, 1,000자)</span>
        </label>
        <textarea className="textarea" id="restriction-lift-reason" rows={2} maxLength={1000} value={reason} disabled={isBusy} onChange={(e) => onReason(e.target.value)} />
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-primary" type="submit" disabled={isBusy || reason.trim() === ''}>
          {isBusy ? '푸는 중…' : '다시 인증하고 풀기'}
        </button>
        <button className="btn btn-outline" type="button" disabled={isBusy} onClick={onCancel}>
          그만두기
        </button>
      </div>
    </form>
  );
}

export function BookingRestrictionsPanel({ role }: { role: string }) {
  const read = useInfiniteQuery({ ...bookingRestrictionsQuery(), enabled: opsApiAvailable() && role !== '' });
  const lift = useRestrictionLift();
  const rows = read.data ?? [];
  return (
    <section className="widget" aria-labelledby="h-restrictions">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-restrictions">
          예매 제한 중인 계정
        </h2>
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        <p className="t-sm muted">취소나 양도를 지나치게 되풀이했거나 부정 예매로 확인되어 지금 예매가 막힌 계정입니다. 기간이 끝나면 저절로 풀립니다.</p>
        {lift.notice ? (
          <div className="banner banner-success" role="status">
            <div className="banner-body">{lift.notice}</div>
          </div>
        ) : null}
        {lift.error ? (
          <p className="error-msg" role="alert">
            {lift.error}
          </p>
        ) : null}
        {lift.target ? (
          <LiftForm target={lift.target} reason={lift.reason} isBusy={lift.isBusy} onReason={lift.setReason} onSubmit={lift.askReauth} onCancel={() => lift.pick(null)} />
        ) : null}
        {read.isPending ? (
          <p className="t-sm muted" role="status">
            예매 제한 목록을 불러오는 중…
          </p>
        ) : null}
        {read.isLoadingError ? (
          <div className="banner banner-warning" role="alert">
            <div className="banner-body">예매 제한 목록을 읽지 못했습니다</div>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
              다시 시도
            </button>
          </div>
        ) : null}
        {read.data && rows.length === 0 ? <p className="t-sm muted">지금 예매가 막힌 계정이 없습니다.</p> : null}
        {rows.length > 0 ? <RestrictionTable rows={rows} isLead={role === 'cs_lead'} onLift={lift.pick} /> : null}
        {read.hasNextPage ? (
          <button className="btn btn-outline btn-sm" type="button" disabled={read.isFetchingNextPage} onClick={() => void read.fetchNextPage()}>
            {read.isFetchingNextPage ? '불러오는 중…' : '더 보기'}
          </button>
        ) : null}
      </div>
      <ReauthDialog open={lift.isReauthOpen} act="APPROVAL" description="예매 제한을 풀려면 비밀번호와 패스키로 다시 인증해 주세요." onDone={(token) => void lift.send(token)} onClose={lift.closeReauth} />
    </section>
  );
}
