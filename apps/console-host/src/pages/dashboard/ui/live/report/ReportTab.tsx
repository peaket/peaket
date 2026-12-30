// [종료 후] 탭(d5 §7.2, FR-068): 리포트 판 고르기 → 규칙 판정 → 지표 → 데이터 품질·지난 결정 → 결정 기록.
import { useState } from 'react';
import type { EventReport } from '@peaket/api-client/model';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useHost } from '@/features/preview-host';
import { failureOf } from '@/shared/api/ops-read';
import { kstDateTime } from '@/shared/lib/kst';
import { canReadReports, downloadReport, reportQuery, reportVersionsQuery } from '../../../model/report-queries';
import { latestDone, STAGE_TEXT, versionsOf, type ReportStage } from '../../../model/report-view';
import { ReadFailed, ReadPending } from '../../ReadState';
import { IncidentSection } from '../incident/IncidentSection';
import { DecisionSection } from './DecisionSection';
import { FairnessSection } from './FairnessSection';
import { MetricCards } from './MetricCards';
import { ReportQuality } from './ReportQuality';
import { ReportVersions } from './ReportVersions';
import { RuleChecks } from './RuleChecks';
import { SaleSections } from './SaleSections';
import { StageFlow } from './StageFlow';
import { TimelineSection } from './TimelineSection';

/** 종료 뒤에 이어지는 일. 지정이 있는 사람에게만 보인다(d5 §3.3 '지정 메뉴') */
function FollowUpLinks({ role, designations }: { role: string; designations: readonly string[] }) {
  const canInvestigate = (role === 'commander' || role === 'cs_lead') && designations.includes('FRAUD_INVESTIGATOR');
  const canExportResearch = role === 'commander' && designations.includes('PSEUDONYM_HANDLER');
  if (!canInvestigate && !canExportResearch) return null;
  return (
    <div className="row wrap" style={{ gap: 16 }}>
      {canInvestigate ? (
        <Link className="link-more" to="/investigations">
          부정 거래 조사
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      ) : null}
      {canExportResearch ? (
        <Link className="link-more" to="/research-exports">
          연구 내보내기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      ) : null}
    </div>
  );
}

function DownloadButton({ eventId, stage }: { eventId: string; stage: ReportStage }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const download = async () => {
    setState('busy');
    try {
      await downloadReport(eventId, stage);
      setState('idle');
    } catch {
      setState('failed');
    }
  };
  return (
    <span className="row wrap" style={{ gap: 8 }}>
      {state === 'failed' ? (
        <span className="t-xs" role="alert">
          파일을 받지 못했습니다. 다시 눌러 주세요
        </span>
      ) : null}
      <button className="btn btn-outline btn-sm" type="button" disabled={state === 'busy'} onClick={() => void download()}>
        <i className="ic ic-download" aria-hidden="true" />
        {state === 'busy' ? '받는 중…' : '파일로 받기(Markdown)'}
      </button>
    </span>
  );
}

/** 절은 2026-12-31 뒤에 만든 판부터 있다(ADR-0703). 한 번 만든 판은 다시 쓰지 않는다 */
function ReportSections({ report }: { report: EventReport }) {
  if (!report.stageFlow) return <p className="t-sm muted">이 판은 단계별 수와 판매 곡선을 담기 전에 만들어졌습니다. 다음 마감부터 함께 보입니다.</p>;
  return (
    <>
      <StageFlow flow={report.stageFlow} minutes={report.minuteFlow ?? []} />
      <SaleSections report={report} />
      <FairnessSection report={report} />
      <TimelineSection timeline={report.timeline} isTruncated={report.timelineTruncated === true} />
    </>
  );
}

function Report({ eventId, stage, role }: { eventId: string; stage: ReportStage; role: string }) {
  const { data: report, isPending, error, refetch } = useQuery(reportQuery(eventId, stage));
  if (isPending) return <ReadPending text="리포트를 불러오는 중입니다…" />;
  if (!report) {
    const isNotReady = failureOf(error).type === 'event-report-not-ready';
    return <ReadFailed text={isNotReady ? '이 판의 리포트가 아직 없습니다. 마감이 끝나면 보입니다.' : '리포트를 불러오지 못했습니다.'} onRetry={() => void refetch()} />;
  }
  const checks = report.ruleChecks ?? [];
  return (
    <>
      <div className="row between wrap" style={{ gap: 12 }}>
        <p className="t-sm">
          <span className="fw-b">
            {stage} {STAGE_TEXT[stage].name}
          </span>
          <span className="muted">{` · ${kstDateTime(report.generatedAt)}에 만든 리포트`}</span>
        </p>
        <DownloadButton eventId={eventId} stage={stage} />
      </div>
      <RuleChecks checks={checks} />
      <MetricCards metrics={report.metrics ?? []} checks={checks} />
      <ReportSections report={report} />
      <ReportQuality quality={report.quality} decisionChecks={report.decisionChecks} />
      <DecisionSection key={stage} eventId={eventId} stage={stage} report={report} role={role} />
    </>
  );
}

function ReportReader({ eventId, role }: { eventId: string; role: string }) {
  const [chosen, setChosen] = useState<ReportStage | null>(null);
  const { data, isPending, refetch } = useQuery(reportVersionsQuery(eventId));
  if (isPending) return <ReadPending text="리포트 목록을 불러오는 중입니다…" />;
  if (!data) return <ReadFailed text="리포트 목록을 불러오지 못했습니다." onRetry={() => void refetch()} />;
  const versions = versionsOf(data);
  if (versions.length === 0) {
    return (
      <section className="widget">
        <div className="state" style={{ padding: '40px 24px' }}>
          <h2 className="t-lg">아직 리포트가 없습니다</h2>
          <p className="t-sm muted">첫 리포트(R0)는 판매가 끝나고 30분 뒤에 나옵니다.</p>
        </div>
      </section>
    );
  }
  const stage = chosen ?? latestDone(versions);
  return (
    <>
      <ReportVersions versions={versions} selected={stage} onSelect={setChosen} />
      {stage ? <Report key={stage} eventId={eventId} stage={stage} role={role} /> : <p className="t-sm muted">아직 마감이 끝난 판이 없습니다. 마감이 끝나면 여기에 보입니다.</p>}
    </>
  );
}

export function ReportTab({ eventId }: { eventId: string }) {
  const { role, designations } = useHost().session;
  return (
    <div className="col" style={{ gap: 12 }}>
      <FollowUpLinks role={role} designations={designations} />
      {canReadReports(role) ? (
        <>
          <ReportReader key={eventId} eventId={eventId} role={role} />
          <IncidentSection eventId={eventId} role={role} />
        </>
      ) : (
        <section className="widget">
          <div className="state" role="status" style={{ padding: '40px 24px' }}>
            <h2 className="t-lg">공연 리포트를 볼 권한이 없습니다</h2>
            <p className="t-sm muted">공연 리포트와 결정 기록은 열람자·운영자·총괄 책임자가 봅니다. 필요한 숫자는 담당 운영자에게 요청해 주세요.</p>
            <Link className="link-more" to={`/bot-review?event=${eventId}`}>
              이 회차의 봇 표본 검토
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
