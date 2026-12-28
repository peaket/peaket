// 리포트 아래의 결정 기록 자리. 역할과 화면 크기에 따라 양식·안내를 가른다(d5 §3.9 휴대폰은 보기만).
import { useState } from 'react';
import type { EventReport } from '@peaket/api-client/model';
import { Link } from 'react-router';
import { useLayout } from '@/shared/lib/layout';
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import { triggeredRules } from '../../../model/decision-draft';
import type { ReportStage } from '../../../model/report-view';
import { DecisionForm } from './DecisionForm';

export interface DecisionSectionProps {
  eventId: string;
  stage: ReportStage;
  report: EventReport;
  role: string;
}

function DecisionBody({ onSaved, role, ...form }: DecisionSectionProps & { onSaved(): void }) {
  const isPhone = useLayout() === 'phone';
  if (role !== 'commander') return <p className="widget-body t-sm muted">결정 기록은 commander가 남깁니다. 남긴 결정은 목록에서 볼 수 있습니다.</p>;
  if (triggeredRules(form.report).length === 0) return <p className="widget-body t-sm muted">이 판에는 걸린 규칙이 없어 남길 결정이 없습니다.</p>;
  if (isPhone) {
    return (
      <div className="widget-body">
        <PhoneScopeCard title="결정 기록 작성" />
      </div>
    );
  }
  return <DecisionForm {...form} onSaved={onSaved} />;
}

export function DecisionSection(props: DecisionSectionProps) {
  const [isSaved, setSaved] = useState(false);
  return (
    <section className="widget" aria-labelledby="rep-decision">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="rep-decision">
          결정 기록
        </h2>
        <div className="actions">
          <Link className="link-more" to="/dashboard/decisions">
            결정 기록 목록
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        </div>
      </div>
      {isSaved ? (
        <div className="banner banner-success" role="status" style={{ margin: '14px 14px 0' }}>
          <div className="banner-body">결정을 남겼습니다. 다음 회차 리포트에서 기대 효과를 확인합니다.</div>
        </div>
      ) : null}
      <DecisionBody {...props} onSaved={() => setSaved(true)} />
    </section>
  );
}
