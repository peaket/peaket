'use client';
// [공연 결과]의 PEAKET 권고와 파트너의 답(d5 §6.10, A-T29, ADR-0705). 권고가 없으면 자리를 두지 않는다. 답은 파트너 관리자만 한다.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePartnerAccount } from '@/entities/partner-session';
import { putRecommendationAnswer, type PartnerRecommendation, type RecommendationAnswer } from '@/shared/api/partner-live';
import { problemMessage, problemType } from '@/shared/api/problem';
import { salesReportQuery } from '@/shared/api/queries/events';
import { kstDateTimeText } from '../../../model/report-live';

const ANSWER_TEXT: Record<string, string> = { ACCEPTED: '받아들임', DECLINED: '받아들이지 않음' };

function failureText(error: unknown): string {
  if (problemType(error) === 'decision-state-conflict') return '이미 확인이 끝난 권고라 답을 바꿀 수 없습니다.';
  if (problemType(error) === 'not-found') return 'PEAKET이 거둔 권고입니다. 목록을 다시 읽었습니다.';
  return problemMessage(error, '답을 남기지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
}

interface AnswerProps {
  eventId: string;
  recommendation: PartnerRecommendation;
  canAnswer: boolean;
}

function Answer({ eventId, recommendation, canAnswer }: AnswerProps) {
  const client = useQueryClient();
  const [isChanging, setChanging] = useState(false);
  const answer = useMutation({
    mutationFn: (response: RecommendationAnswer) => putRecommendationAnswer(eventId, recommendation.recommendationId, response),
    onSuccess: () => setChanging(false),
    // 거절된 까닭이 그사이 바뀐 권고일 수 있어 실패해도 다시 읽는다
    onSettled: () => client.invalidateQueries({ queryKey: salesReportQuery(eventId).queryKey }),
  });
  const { response } = recommendation;
  const isAsking = canAnswer && (response === undefined || isChanging);
  return (
    <div className="col" style={{ gap: 8 }}>
      {response === undefined ? null : (
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="badge badge-outline">{`${ANSWER_TEXT[response] ?? '답함'} ${kstDateTimeText(recommendation.respondedAt) ?? ''}`.trim()}</span>
          {canAnswer && !isChanging ? (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setChanging(true)}>
              답 바꾸기
            </button>
          ) : null}
        </div>
      )}
      {isAsking ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-primary btn-sm" type="button" disabled={answer.isPending} onClick={() => answer.mutate('ACCEPTED')}>
            받아들임
          </button>
          <button className="btn btn-outline btn-sm" type="button" disabled={answer.isPending} onClick={() => answer.mutate('DECLINED')}>
            받아들이지 않음
          </button>
        </div>
      ) : null}
      {response === undefined && !canAnswer ? <p className="t-xs muted">답은 파트너 관리자가 합니다.</p> : null}
      {answer.isError ? (
        <p className="t-sm" role="alert">
          {failureText(answer.error)}
        </p>
      ) : null}
    </div>
  );
}

export interface RecommendationSectionProps {
  eventId: string;
  recommendations: readonly PartnerRecommendation[];
}

export function RecommendationSection({ eventId, recommendations }: RecommendationSectionProps) {
  const { session } = usePartnerAccount();
  // 역할을 모르면 단추를 보이고 서버의 거절에 맡긴다
  const canAnswer = session.status !== 'ready' || session.value.role === 'partner_admin';
  if (recommendations.length === 0) return null;
  return (
    <section className="card-flat pad col" style={{ gap: 12 }} aria-labelledby="res-rec-h">
      <h3 className="t-md fw-b" id="res-rec-h">
        PEAKET의 권고
      </h3>
      <ul className="col" style={{ gap: 16 }}>
        {recommendations.map((r) => (
          <li key={r.recommendationId} className="col" style={{ gap: 8 }}>
            <p className="t-sm" style={{ whiteSpace: 'pre-wrap' }}>
              {r.note}
            </p>
            <Answer eventId={eventId} recommendation={r} canAnswer={canAnswer} />
          </li>
        ))}
      </ul>
    </section>
  );
}
