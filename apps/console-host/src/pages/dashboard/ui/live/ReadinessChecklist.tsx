// T-30분 점검 체크리스트와 Go/No-Go 판정 자리(F-03-3 OPS-380, C-T25 ①, docs/features/control-tower.md §2 'T-30분 점검'·'Go/No-Go 판정', d5 §7.2 CMP-009).
// 값은 GET /v1/ops/events/{eventId}/readiness(또는 위젯 키 ops-readiness.checklist)이고 서버가 판정 미리 보기까지 계산한다(화면은 다시 판정하지 않는다).
// 항목마다 상태를 글자로 보이고(WCAG 1.4.1) '이 환경에 없음'·'확인할 수 없음'은 배지로 둔다. [Go/No-Go 판정]은 operator·commander에만 있다(viewer·CS·휴대폰에는 없다).
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { kstDateTime } from '@/shared/lib/kst';
import { useLayout } from '@/shared/lib/layout';
import type { TimeRange } from '@/shared/lib/links';
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import { DetailAnchor, fmt, JudgementLine, kst } from './frame';

export type ReadinessStatus = 'pass' | 'fail' | 'unknown' | 'not-in-env' | 'deferred' | 'display-only';
export interface ReadinessItem {
  key: string;
  group: 'required' | 'recommended' | 'display';
  status: ReadinessStatus;
  value?: number;
  unit?: string;
  at?: string;
  reason?: string;
}
export interface ReadinessPreview {
  verdict: 'go' | 'no-go';
  failedRequired: string[];
  failedRecommended: string[];
}
export interface JudgementSummary {
  judgementId: string;
  verdict: 'go' | 'no-go';
  failedRequired: string[];
  failedRecommended: string[];
  recommendedReasons?: Record<string, string>;
  judgedAt: string;
  sequence: number;
}
export interface Readiness {
  eventId: string;
  stage: string;
  schedule?: { opensAt: string; saleEndsAt: string; entryOpensAt?: string; entryClosedAt?: string };
  /** 점검하고 판정하는 오픈. 첫 오픈 뒤에는 추가 오픈이다(있을 때) */
  opening?: { opensAt: string; isExtra: boolean };
  items: ReadinessItem[];
  preview: ReadinessPreview;
  judgeableFrom?: string;
  judgeableUntil?: string;
  lastJudgement?: JudgementSummary;
}

/** 항목 글(control-tower §2 T-30분 점검 칸, d5 §7.2 체크리스트) */
export const ITEM_LABEL: Record<string, string> = {
  prewarm: '서버 미리 늘리기(모자라면 런북 RB-02)',
  datastores: '저장소 상태(Redis·Kafka·PostgreSQL)',
  'payment-provider': '그 공연 결제사 상태와 한도 초과 응답 없음',
  'identity-providers': '본인확인·사람 확인 제공자',
  'cdn-limits': 'CDN 한도가 이 회차의 예상 최대치 이상',
  synthetic: '대기실·상세·결제 종합 합성 점검',
  'oncall-test': '온콜 채널 시험 발송',
  'clock-offset': '시계 오프셋 ≤ 20ms',
  credentials: '만료가 급한 인증서 없음(현장 기기의 자격은 저절로 보지 않습니다)',
  'cross-region-backup': '마지막 교차 리전 백업 성공',
  deployments: '진행 중 배포 0건(소형 공연은 표시만)',
  'freeze-window': '변경 동결 창 적용',
  'managed-maintenance': '겹치는 관리형 유지보수 없음',
  'cdn-hit-ratio': 'CDN 엣지 캐시 적중률(직전 15분 90% 이상, 요청 1,000건 미만은 판정 보류)',
  'demand-forecast': '수요 예측 상단 ≤ 규모 등급 상한',
  'pg-assignment': '기본·대체 결제사 지정',
};
export const itemLabel = (key: string): string => ITEM_LABEL[key] ?? '이름을 모르는 항목';

const STATUS_TEXT: Record<ReadinessStatus, string> = {
  pass: '통과',
  fail: '실패',
  unknown: '확인할 수 없음',
  'not-in-env': '이 환경에 없음',
  deferred: '판정 보류',
  'display-only': '표시만',
};
const STATUS_CLASS: Record<ReadinessStatus, string> = {
  pass: 'slo slo-ok',
  fail: 'slo slo-breached',
  unknown: 'slo slo-stale',
  'not-in-env': 'badge badge-outline',
  deferred: 'slo slo-burning',
  'display-only': 'badge',
};
const REASON_TEXT: Record<string, string> = {
  'source-unavailable': '값을 받지 못했습니다',
  'source-not-built': '저절로 확인하는 기능이 아직 없습니다. 담당자에게 직접 확인해 주세요',
  'no-sample': '최근 5분 표본이 없습니다',
  'extra-open-not-forecast': '추가 오픈은 수요를 예측하지 않습니다',
};

function valueText(i: ReadinessItem): string {
  if (typeof i.value !== 'number') return '';
  if (i.unit === 'ms') return `${fmt(i.value, 3)}ms`;
  if (i.unit === 'ratio') return `${fmt(i.value * 100, 1)}%`;
  if (i.unit === 'requests') return `요청 ${fmt(i.value)}건`;
  return fmt(i.value);
}

function ItemRow({ i }: { i: ReadinessItem }) {
  const meta = [valueText(i), i.reason ? (REASON_TEXT[i.reason] ?? '까닭을 알 수 없습니다') : '', i.at ? kst(i.at) : ''].filter((x) => x !== '').join(' · ');
  return (
    <li className="row" style={{ gap: 12, alignItems: 'flex-start', padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
      <span className="col grow" style={{ gap: 2 }}>
        <span className="t-sm fw-m">{itemLabel(i.key)}</span>
        {meta ? <span className="t-xs muted">{meta}</span> : null}
      </span>
      <span className={STATUS_CLASS[i.status] ?? 'slo slo-stale'}>{STATUS_TEXT[i.status] ?? '확인할 수 없음'}</span>
    </li>
  );
}

const GROUPS: { group: ReadinessItem['group']; title: string }[] = [
  { group: 'required', title: '필수 · 하나라도 실패하면 No-Go(확인할 수 없음도 실패로 셉니다)' },
  { group: 'recommended', title: '권고 · 실패하면 사유를 적고 계속합니다' },
  { group: 'display', title: '표시 · 판정에 들지 않습니다' },
];

export const canJudge = (role: string | null | undefined): boolean => role === 'operator' || role === 'commander';

type JudgeWindow = 'before' | 'open' | 'closed';

/** 판정을 받는 시간인가. 서버가 시각을 주지 않았으면 막지 않는다(막는 것은 서버가 한다) */
function judgeWindowOf({ judgeableFrom, judgeableUntil }: Readiness, nowMs: number): JudgeWindow {
  if (judgeableFrom && nowMs < Date.parse(judgeableFrom)) return 'before';
  if (judgeableUntil && nowMs > Date.parse(judgeableUntil)) return 'closed';
  return 'open';
}

/** 점검하는 오픈을 부르는 말 */
const openingName = ({ opening }: Readiness): string => (opening?.isExtra ? '추가 오픈' : '오픈');

function windowText(readiness: Readiness, state: JudgeWindow): string {
  const { judgeableFrom, judgeableUntil } = readiness;
  const name = openingName(readiness);
  if (state === 'before') return `판정은 ${kstDateTime(judgeableFrom)}(${name} 30분 전)부터 할 수 있습니다.`;
  if (state === 'closed') return `판정을 받는 시간이 ${kstDateTime(judgeableUntil)}(${name} 20분 전)에 끝났습니다. 판정이 없으면 No-Go로 봅니다. 그래도 ${name}은 예정대로 열립니다.`;
  return judgeableUntil ? `판정은 ${kst(judgeableUntil)}(${name} 20분 전)까지 받습니다. 그때까지 판정이 없으면 No-Go로 봅니다.` : '판정을 받는 시간을 알 수 없습니다.';
}

function LastJudgement({ judgement }: { judgement: JudgementSummary }) {
  const reasons = Object.entries(judgement.recommendedReasons ?? {});
  return (
    <>
      <p className="t-sm">
        {`${judgement.sequence}번째 판정 · ${judgement.verdict === 'go' ? 'Go' : 'No-Go'} · ${kst(judgement.judgedAt)}`}
        {judgement.failedRequired.length > 0 ? ` · 실패 ${judgement.failedRequired.map(itemLabel).join(' · ')}` : ''}
      </p>
      {reasons.length > 0 ? (
        <ul className="col t-xs muted" style={{ gap: 4 }}>
          {reasons.map(([key, reason]) => (
            <li key={key} className="dash-prewrap">{`${itemLabel(key)}: ${reason}`}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function JudgeButton({ readiness, judgeWindow, onJudge }: { readiness: Readiness; judgeWindow: JudgeWindow; onJudge: (() => void) | undefined }) {
  const isPhone = useLayout() === 'phone';
  if (isPhone) return <PhoneScopeCard title="Go/No-Go 판정" />;
  return (
    <button className="btn btn-primary btn-block" type="button" onClick={onJudge} disabled={judgeWindow !== 'open'} aria-describedby="w-gng-window">
      {readiness.lastJudgement ? 'Go/No-Go 판정 다시 하기' : 'Go/No-Go 판정하기'}
    </button>
  );
}

/** 오픈 앞뒤에서 늦출지 정해야 하는가: 지금 결과나 마지막 판정이 No-Go이거나, 판정 없이 받는 시간이 끝났다 */
function isNoGoStanding({ stage, preview, lastJudgement }: Readiness, judgeWindow: JudgeWindow): boolean {
  if (stage !== 't30' && stage !== 't0') return false;
  if (judgeWindow === 'closed') return lastJudgement?.verdict !== 'go';
  return preview.verdict === 'no-go' || lastJudgement?.verdict === 'no-go';
}

function HoldNotice({ readiness, role, onHold }: Pick<ReadinessChecklistProps, 'readiness' | 'role' | 'onHold'>) {
  const isPhone = useLayout() === 'phone';
  return (
    <div className="col t-xs" style={{ gap: 8 }}>
      <p>
        No-Go여도 {openingName(readiness)}은 저절로 멈추지 않습니다. 늦추려면 대기열 들여보내기 멈춤과 대기실 공지를 보내야 합니다. 보낸 명령은 <Link to="/commands">운영 명령</Link>에서 봅니다.
      </p>
      {readiness.opening?.isExtra ? <p>멈춰도 이미 산 표와 줄 선 사람의 순번은 그대로입니다. 빼 둔 좌석은 정한 시각에 풀리고, 멈춤이 풀릴 때까지 아무도 잡지 못합니다.</p> : null}
      {canJudge(role) && !isPhone ? (
        <button className="btn btn-danger btn-block" type="button" onClick={onHold}>
          들여보내기 멈춤과 공지 보내기
        </button>
      ) : null}
    </div>
  );
}

export interface ReadinessChecklistProps {
  readiness: Readiness;
  role: string | null | undefined;
  /** [Go/No-Go 판정]을 눌렀을 때(대화상자를 연다) */
  onJudge?: () => void;
  /** 들여보내기 멈춤과 공지를 보내는 대화상자를 연다 */
  onHold?: () => void;
  range?: TimeRange;
  /** 판정 창 안인가(없으면 judgeableFrom·judgeableUntil과 지금 시각으로 본다) */
  nowMs?: number;
  /** 머리 오른쪽 상태(신선도·원천 실패) */
  status?: ReactNode;
}

export function ReadinessChecklist({ readiness, role, onJudge, onHold, range, nowMs, status }: ReadinessChecklistProps) {
  const r = readiness;
  const req = r.items.filter((i) => i.group === 'required');
  const rec = r.items.filter((i) => i.group === 'recommended');
  const reqPass = req.filter((i) => i.status === 'pass').length;
  const judgeWindow = judgeWindowOf(r, nowMs ?? Date.now());
  const noGo = r.preview.verdict === 'no-go';
  return (
    <div className="dash-readiness">
      <section className="widget" role="region" aria-labelledby="w-pf" data-slot-state="value">
        <div className="widget-head wrap">
          <h2 className="t-sm fw-b" id="w-pf">{`T-30분 점검 · 필수 ${req.length} · 권고 ${rec.length}`}</h2>
          {status}
          <div className="actions" style={{ gap: 12 }}>
            <DetailAnchor title="T-30분 점검" panel="readiness" eventId={r.eventId} {...(range ? { range } : {})} />
          </div>
        </div>
        <div className="widget-body" style={{ gap: 4 }}>
          {r.opening?.isExtra ? <p className="t-sm">{`${kstDateTime(r.opening.opensAt)} 추가 오픈을 앞두고 첫 오픈과 같은 항목을 봅니다.`}</p> : null}
          {GROUPS.map(({ group, title }) => {
            const list = r.items.filter((i) => i.group === group);
            if (list.length === 0) return null;
            return (
              <div key={group} className="col" style={{ gap: 4 }}>
                <h3 className="eyebrow">{title}</h3>
                <ul className="col">
                  {list.map((i) => (
                    <ItemRow key={i.key} i={i} />
                  ))}
                </ul>
              </div>
            );
          })}
          <JudgementLine widgetKey="ops-readiness.checklist" />
        </div>
      </section>
      <aside className="widget" role="region" aria-labelledby="w-gng">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="w-gng">
            Go/No-Go 판정
          </h2>
        </div>
        <div className="widget-body">
          <div className={noGo ? 'stat is-breached' : 'stat'}>
            <span className="stat-label">지금 결과</span>
            <span className="stat-value">{noGo ? 'No-Go' : 'Go'}</span>
            <span className={noGo ? 'slo slo-breached' : 'slo slo-ok'}>{`필수 ${reqPass}/${req.length} 통과 · ${r.preview.failedRequired.length}개 실패`}</span>
            {r.preview.failedRequired.length + r.preview.failedRecommended.length > 0 ? (
              <span className="stat-meta">
                {[
                  r.preview.failedRequired.length > 0 ? `실패: ${r.preview.failedRequired.map(itemLabel).join(' · ')}` : '',
                  r.preview.failedRecommended.length > 0 ? `권고 실패 ${r.preview.failedRecommended.length}: ${r.preview.failedRecommended.map(itemLabel).join(' · ')}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ) : null}
          </div>
          {canJudge(role) ? <JudgeButton readiness={r} judgeWindow={judgeWindow} onJudge={onJudge} /> : <p className="t-xs muted">판정은 운영자와 총괄 책임자가 합니다.</p>}
          <p className="t-xs muted" id="w-gng-window">
            {windowText(r, judgeWindow)}
          </p>
          {isNoGoStanding(r, judgeWindow) ? <HoldNotice readiness={r} role={role} onHold={onHold} /> : null}
          <div className="divider" />
          <h3 className="eyebrow">판정 기록</h3>
          {r.lastJudgement ? <LastJudgement judgement={r.lastJudgement} /> : <p className="t-sm muted">{r.opening?.isExtra ? '이번 추가 오픈의' : '이 회차의'} 판정이 아직 없습니다. 판정과 사유는 감사 로그에 남습니다.</p>}
        </div>
      </aside>
    </div>
  );
}
