// [부정 예매 조치] 탭(기획사 보고, d5 §6.10 그림과 상태 '부정 예매 집계'·'부정 예매 집계 전', FRN-070·FRN-090). 보드에 없는 탭이라 d5 그림이 시각 기준이다.
// 이 파일은 ?state= 미리보기(목업) 판이고, 실제 판은 ui/live/FraudLive.tsx가 같은 본문(FraudReportBody)을 계약 API 값으로 그린다.
// 데이터는 `GET /v1/partner/events/{eventId}/fraud-report`(PromoterFraudReport, 관리자·실무자 모두)이고, 온세일 윈도우 전은 404 `fraud-report-not-ready`다.
// 회차 집계만 보인다: 타일 다섯 · 사유 범주별 표 · 소명 인정 비율. 사람 단위 행·좌석·계정·주문·점수는 없다(FR-074, POL-046 ⑧).
// 가린 칸(suppressed)은 '가림', 서버가 '그 밖'으로 합친 범주는 '그 밖에 합침'이다(forensic-replay.md §6.7.7. 줄을 늘 여섯으로 두는 것은 추천 적용 2026-10-31).
// 배치(추천 적용 2026-10-31): 타일은 휴대폰 2열 · 태블릿 3열 · 데스크톱 5열, 표와 비율은 데스크톱에서 7·5열로 나란히. 휴대폰에서도 같은 집계를 본다(§3.9가 빼지 않은 보기).
import { FRAUD_REPORT, FRAUD_REPORT_EMPTY, FRAUD_REPORT_INTRO, FRAUD_REPORT_NOT_READY, type PromoterFraudReport } from '../model/fraud-report';
import { FraudAsOfBadge, FraudReportBody } from './fraud-report-view';
import { RoundSelect, StateCard } from './parts';

export type FraudVariant = '부정 예매 집계' | '부정 예매 집계 전' | '부정 예매 끝난 사건 없음';

export function FraudTab({ v, rounds }: { v: FraudVariant; rounds: readonly string[] }) {
  const round = rounds[0] ?? '';
  const report: PromoterFraudReport | null = v === '부정 예매 집계 전' ? null : v === '부정 예매 끝난 사건 없음' ? FRAUD_REPORT_EMPTY : FRAUD_REPORT;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <RoundSelect id="fr-round" rounds={rounds} />
        {report ? <FraudAsOfBadge asOf={report.asOf} /> : null}
      </div>

      <p className="t-sm muted md:max-w-[720px]">{FRAUD_REPORT_INTRO}</p>

      {report ? <FraudReportBody report={report} round={round} /> : <StateCard icon="ic-clock" title={FRAUD_REPORT_NOT_READY} titleClass="t-lg" />}
    </div>
  );
}
