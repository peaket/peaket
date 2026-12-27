// [현장 운영] 하위 탭(보드 SCR-037 isOpsTab, d5 §6.11): 공연 당일 파트너 사무실에서 입장 현장을 보는 화면.
// 순서: 설명 → (실제 경로의 조회 상태) → 시간 띠 → 요약 타일 4개 → 동기화 경보 → 준비 점검 → 기기 배치 → 기기 준비 → 구역별 입장 → 사유별 건수 → 이상 표시 → 입장 기록 마감.
// 이 부품은 값만 그린다. 미리보기(model/fixtures)와 실제 API(model/gate-view)가 같은 OpsView로 넘긴다.
// 응답에 없는 값은 '원천 없음'으로 보이고, 어떤 칸이 비었는지는 sourceNotes로 밝힌다.
// 데스크톱: 배치 5 · 준비 7, 아래는 입장·사유 4 · 이상 표시·마감 8 / 태블릿: 한 열, 입장·사유 2열, 표는 가로 스크롤 상자 / 휴대폰: 한 열, 표는 카드 목록.
import type { ReactNode } from 'react';
import { StatTile } from '@peaket/ds/StatTile';
import type { OpsDeviceView, OpsFlagRow, OpsPlacementView, OpsReadinessView, OpsView, OpsZoneView } from '../model/ops-view';
import { placementDialogId } from './Dialogs';

/** 데스크톱·휴대폰은 카드 상자, 태블릿은 머리글이 상자 밖(보드 SCR-037-t) */
const CARD_NOT_MD = 'card md:max-lg:overflow-visible md:max-lg:rounded-none md:max-lg:border-0 md:max-lg:bg-transparent';
/** 데스크톱만 카드 상자(보드 SCR-037-d), 태블릿·휴대폰은 머리글 아래 표·목록 */
const CARD_LG_ONLY = 'card max-lg:overflow-visible max-lg:rounded-none max-lg:border-0 max-lg:bg-transparent';
/** 휴대폰 타일은 조금 작게(보드 SCR-037-m .stat padding 12/14 · 값 22px) */
const TILES_M = 'max-md:[&_.stat]:px-3.5 max-md:[&_.stat]:py-3 max-md:[&_.stat-value]:text-[22px] max-md:[&_.stat-value]:leading-7';

const MISSING = '원천 없음';
const missing = (text: string) => text === MISSING;

export interface OpsPanelProps {
  view: OpsView;
  /** 실제 경로의 '마지막 갱신·오래된 값·새로고침' 줄. 미리보기에는 없다 */
  statusBar?: ReactNode;
  /** 이상 표시 갱신 문구(실제 경로가 마지막 조회 시각으로 덮는다) */
  flagsSub?: string;
  /** 이상 표시 목록 아래(더 보기·재시도) */
  flagsFooter?: ReactNode;
  /** 이상 표시가 비었을 때 그릴 것. 없으면 '이상 표시가 없습니다' */
  flagsEmpty?: ReactNode;
  /** [배치 바꾸기]를 눌렀다. 없으면 미리보기의 대화상자(Dialogs)를 연다 */
  onEditPlacement?: (placement: OpsPlacementView) => void;
}

export function OpsPanel({ view, statusBar, flagsSub, flagsFooter, flagsEmpty, onEditPlacement }: OpsPanelProps) {
  return (
    <>
      <p className="t-md">
        공연 당일 입장 현장을 실시간으로 봅니다. 스캐너 배치를 바꾸고, 기기 준비와 이상 표시를 확인합니다. 관람객 이름과 연락처는 보이지 않습니다.
      </p>

      {statusBar}

      <TimeStrip view={view} />

      <div className={`grid grid-cols-2 gap-3 lg:grid-cols-4 ${TILES_M}`}>
        {view.tiles.map((k) => (
          <StatTile
            key={k.label}
            label={k.label}
            status={view.stale ? 'stale' : undefined}
            value={
              <>
                <span className={k.muted ? 'muted' : undefined}>{k.value}</span>
                {k.sub ? <span className="t-md muted fw-m max-md:text-sm">{k.sub}</span> : null}
              </>
            }
            meta={k.meta}
          />
        ))}
      </div>

      {view.syncAlerts.length > 0 && (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">동기화 경보</span>
            {view.syncAlerts.map((text) => (
              <span key={text} className="block">
                {text}
              </span>
            ))}
          </div>
        </div>
      )}

      <Readiness view={view} />

      <div className="grid-12 max-lg:flex max-lg:flex-col max-lg:gap-4" style={{ rowGap: 16, alignItems: 'start' }}>
        <Placements view={view} onEdit={onEditPlacement} />
        <Devices view={view} />
      </div>

      <div className="grid-12 max-lg:flex max-lg:flex-col max-lg:gap-4" style={{ rowGap: 16, alignItems: 'start' }}>
        <div className="span-4 grid items-start gap-4 md:max-lg:grid-cols-2">
          <Zones view={view} />
          <Rejects view={view} />
        </div>
        <div className="span-8 col" style={{ gap: 16 }}>
          <Flags view={view} sub={flagsSub} footer={flagsFooter} empty={flagsEmpty} />
          <CloseCard view={view} />
        </div>
      </div>
    </>
  );
}

/* ---------- 시간 띠 ---------- */

function TimeStrip({ view }: { view: OpsView }) {
  const t = view.time;
  const closed = t.closed;
  const closeText = t.entryCloses ?? '시각 원천 없음';
  return (
    <>
      {/* 태블릿·데스크톱: 한 줄 */}
      <p className="card row wrap t-sm max-md:hidden" style={{ gap: '6px 12px', padding: '10px 16px' }}>
        <span>
          <span className="muted">입장 시작</span> <span className="fw-b num">{t.entryOpens ?? MISSING}</span>
        </span>
        <span className="muted" aria-hidden="true">
          ·
        </span>
        {!closed && t.now ? (
          <>
            <span className="badge badge-primary badge-lg">
              <i className="ic ic-clock" aria-hidden="true" />
              지금 {t.now}
            </span>
            <span className="muted" aria-hidden="true">
              ·
            </span>
          </>
        ) : null}
        <span>
          <span className="muted">공연 시작</span> <span className="fw-b num">{t.startsAt ?? MISSING}</span>
        </span>
        <span className="muted" aria-hidden="true">
          ·
        </span>
        {closed ? (
          <span className="badge badge-success badge-lg">
            <i className="ic ic-check" aria-hidden="true" />
            입장 기록 마감 {closeText}
          </span>
        ) : (
          <span>
            <span className="muted">입장 기록 마감 예정</span> <span className="fw-b num">{t.entryCloses ?? MISSING}</span>
          </span>
        )}
      </p>
      {/* 휴대폰: 2열 격자 */}
      <div className="card grid grid-cols-2 md:hidden" style={{ gap: '10px 12px', padding: '12px 14px' }}>
        <span className="col" style={{ gap: 2 }}>
          <span className="t-xs muted">입장 시작</span>
          <span className="t-sm fw-b num">{t.entryOpens ?? MISSING}</span>
        </span>
        {!closed && t.now ? (
          <span className="col" style={{ gap: 2, alignItems: 'flex-start' }}>
            <span className="t-xs muted">지금</span>
            <span className="badge badge-primary">
              <i className="ic ic-clock" aria-hidden="true" />
              {t.now}
            </span>
          </span>
        ) : null}
        <span className="col" style={{ gap: 2 }}>
          <span className="t-xs muted">공연 시작</span>
          <span className="t-sm fw-b num">{t.startsAt ?? MISSING}</span>
        </span>
        {closed ? (
          <span className="col" style={{ gap: 2, alignItems: 'flex-start', gridColumn: '1/-1' }}>
            <span className="t-xs muted">입장 기록 마감</span>
            <span className="badge badge-success">
              <i className="ic ic-check" aria-hidden="true" />
              {closeText}
            </span>
          </span>
        ) : (
          <span className="col" style={{ gap: 2 }}>
            <span className="t-xs muted">입장 기록 마감 예정</span>
            <span className="t-sm fw-b num">{t.entryCloses ?? MISSING}</span>
          </span>
        )}
      </div>
    </>
  );
}

/* ---------- 준비 점검 ---------- */

function ReadinessBadge({ doneAt, pre }: Pick<OpsReadinessView, 'doneAt' | 'pre'>) {
  if (doneAt) {
    return (
      <span className="badge badge-success">
        <i className="ic ic-check" aria-hidden="true" />
        {doneAt}
      </span>
    );
  }
  if (pre) return <span className="badge badge-warning">점검 전</span>;
  return <span className="badge badge-outline">점검 시각 원천 없음</span>;
}

function Readiness({ view }: { view: OpsView }) {
  const r = view.readiness;
  const sfx = r.pre ? '-p' : '';
  const isAllReady = r.readyCount !== null && r.deviceCount !== null && r.readyCount >= r.deviceCount;
  const readyText = r.readyCount === null || r.deviceCount === null ? MISSING : `${r.readyCount}/${r.deviceCount}대`;
  return (
    <section className="card pad col gap-3 md:gap-2.5" aria-labelledby="rd-h">
      <div className="row between wrap max-md:flex-col max-md:items-start" style={{ gap: '6px 8px' }}>
        <h3 className="t-md fw-b" id="rd-h">
          준비 점검(입장 30분 전 [가정])
        </h3>
        <ReadinessBadge doneAt={r.doneAt} pre={r.pre} />
      </div>
      <div className="row wrap gap-y-2.5 gap-x-7 max-md:flex-col max-md:items-start max-md:gap-3">
        <span className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <i
            className={r.interactive || isAllReady ? 'ic ic-check-circle tx-success' : 'ic ic-alert tx-warning'}
            aria-hidden="true"
          />
          <span className="t-sm">
            모든 기기 준비 <span className={missing(readyText) ? 'muted num' : 'num'}>{readyText}</span>
            <span className="muted"> · 스캐너 근무 준비 보고 기준</span>
          </span>
        </span>
        {r.interactive ? (
          <>
            <label className="check-row" htmlFor={`rd-spare${sfx}`}>
              <input className="cb" id={`rd-spare${sfx}`} type="checkbox" defaultChecked={!r.pre} />
              예비 기기 로그인·목록 받기
            </label>
            <label className="check-row" htmlFor={`rd-booth${sfx}`}>
              <input className="cb" id={`rd-booth${sfx}`} type="checkbox" defaultChecked={!r.pre} />
              부스 회선 확인
            </label>
          </>
        ) : (
          <>
            <span className="check-row">
              예비 기기 로그인·목록 받기 <span className="badge badge-outline">{r.spareNote ?? MISSING}</span>
            </span>
            <span className="check-row">
              부스 회선 확인 <span className="badge badge-outline">{r.boothNote ?? MISSING}</span>
            </span>
          </>
        )}
      </div>
      {view.sourceNotes.readiness ? <p className="t-xs muted">{view.sourceNotes.readiness}</p> : null}
    </section>
  );
}

/* ---------- 기기 배치 ---------- */

function PlaceButton({ index, placement, onEdit }: { index: number; placement: OpsPlacementView; onEdit: OpsPanelProps['onEditPlacement'] }) {
  if (onEdit && placement.version === undefined) return null;
  return (
    <button
      className="btn btn-outline btn-sm"
      type="button"
      aria-haspopup="dialog"
      {...(onEdit ? { onClick: () => onEdit(placement) } : { 'data-modal-open': placementDialogId(index) })}
      aria-label={`${placement.device} 배치 바꾸기`}
    >
      배치 바꾸기
    </button>
  );
}

function Placements({ view, onEdit }: { view: OpsView; onEdit: OpsPanelProps['onEditPlacement'] }) {
  return (
    <section className={`span-5 ${CARD_NOT_MD} col overflow-hidden md:max-lg:gap-2.5`} aria-labelledby="pl-h">
      <div className="col px-4 pb-3 pt-4 md:max-lg:p-0 lg:px-5 lg:py-4" style={{ gap: 8 }}>
        <div className="row between wrap" style={{ gap: 8 }}>
          <h3 className="t-md fw-b" id="pl-h">
            기기 배치
          </h3>
          {view.reentryAllowed === false ? <span className="badge">재입장 불허 회차</span> : null}
          {view.reentryAllowed === true ? <span className="badge badge-success">재입장 허용 회차</span> : null}
        </div>
        {view.zoneSummary ? (
          <ul className="col gap-1 md:max-lg:flex-row md:max-lg:flex-wrap md:max-lg:gap-x-6 lg:gap-0.5">
            {view.zoneSummary.map((z) => (
              <li key={z.zone} className="t-sm">
                <span className="fw-b">{z.zone}</span> {[z.tickets, z.recommend, z.placed].filter(Boolean).join(' · ')}
              </li>
            ))}
          </ul>
        ) : (
          <p className="t-xs muted">구역별 티켓 수와 권장 기기 수는 gate-status 응답에 없습니다.</p>
        )}
      </div>

      {view.placements.length === 0 ? (
        <p className="t-sm muted px-4 pb-3 md:max-lg:px-0 lg:px-5">이 파트너의 기기가 없습니다. 스캐너 기기는 PEAKET이 등록합니다.</p>
      ) : (
        <>
          {/* 태블릿·데스크톱: 표 */}
          <div className="table-wrap table-scroll max-md:hidden lg:rounded-none lg:border-0" role="region" aria-label="기기 배치 표" tabIndex={0}>
            <table className="table dense md:max-lg:min-w-[520px]">
              <caption className="sr-only">기기 배치(게이트 구역·모드)와 배치 바꾸기</caption>
              <thead>
                <tr>
                  <th scope="col">기기</th>
                  <th scope="col">구역</th>
                  <th scope="col">모드</th>
                  <th scope="col">
                    <span className="sr-only">배치 바꾸기</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.placements.map((p, i) => (
                  <tr key={p.key}>
                    <td className="fw-b">{p.device}</td>
                    <td className={p.zone ? undefined : 'muted'}>{p.zone ?? '배치 안 함'}</td>
                    <td className={p.mode ? undefined : 'muted'}>{p.mode ?? '—'}</td>
                    <td className="r">{view.editPlacements ? <PlaceButton index={i} placement={p} onEdit={onEdit} /> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 휴대폰: 기기 줄 목록 */}
          <div
            className="row t-xs muted fw-b md:hidden"
            style={{ gap: 8, padding: '8px 16px', background: 'var(--surface-muted)', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}
            aria-hidden="true"
          >
            <span style={{ width: 56, flex: 'none' }}>기기</span>
            <span className="grow">구역 · 모드</span>
          </div>
          <ul className="col md:hidden" aria-label="기기별 구역과 모드">
            {view.placements.map((p, i) => (
              <li key={p.key} className="row" style={{ gap: 8, padding: '10px 16px', borderBottom: '1px solid var(--border)' }}>
                <span className="t-sm fw-b" style={{ width: 56, flex: 'none' }}>
                  {p.device}
                </span>
                <span className={p.zone ? 't-sm grow' : 't-sm grow muted'}>{p.zone ? `${p.zone} · ${p.mode ?? '입장'}` : '배치 안 함'}</span>
                {view.editPlacements ? <PlaceButton index={i} placement={p} onEdit={onEdit} /> : null}
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="t-xs muted px-4 pb-3.5 pt-2.5 md:max-lg:p-0 lg:px-5 lg:py-2.5" id="pl-hint">
        {view.editPlacements ? '재입장 불허 회차에서는 퇴장 모드를 쓸 수 없습니다' : '입장 기록을 마감해 배치를 바꿀 수 없습니다'}
      </p>
    </section>
  );
}

/* ---------- 기기 준비 상태 ---------- */

function DeviceBadge({ d }: { d: OpsDeviceView }) {
  return (
    <span className={d.badge}>
      {d.warn ? <i className="ic ic-alert" aria-hidden="true" /> : null}
      {d.label}
    </span>
  );
}

function Devices({ view }: { view: OpsView }) {
  const hint =
    "미보고: 이 회차에서 아직 아무것도 보고하지 않은 기기입니다. 입장 기록 마감 때까지 업로드를 마쳤다고 보고하지 않은 기기는 CS 처리함에 '미보고 스캐너'로 올라갑니다.";
  return (
    <section className={`span-7 ${CARD_LG_ONLY} col gap-2.5 lg:gap-0 lg:overflow-hidden`} aria-labelledby="dv-h">
      <div className="row between wrap max-md:flex-col max-md:items-start gap-x-3 gap-y-1 max-md:gap-0.5 lg:gap-2 lg:px-5 lg:py-4">
        <h3 className="t-md fw-b" id="dv-h">
          기기 준비 상태
        </h3>
        <span className="t-xs muted">{view.devicesSub}</span>
      </div>

      {view.devices.length === 0 ? (
        <p className="t-sm muted px-4 pb-3 md:max-lg:px-0 lg:px-5">기기 준비 상태가 응답에 없습니다.</p>
      ) : (
        <>
          <div className="table-wrap table-scroll max-md:hidden lg:rounded-none lg:border-0" role="region" aria-label="기기 준비 상태 표" tabIndex={0}>
            <table className="table dense md:max-lg:min-w-[680px]">
              <caption className="sr-only">기기 준비 상태(로그인·목록 일련번호·마지막 동기화·업로드 대기)</caption>
              <thead>
                <tr>
                  <th scope="col">기기</th>
                  <th scope="col">로그인</th>
                  <th scope="col">목록 일련번호</th>
                  <th scope="col">마지막 동기화</th>
                  <th scope="col" className="r">
                    업로드 대기
                  </th>
                  <th scope="col">상태</th>
                </tr>
              </thead>
              <tbody>
                {view.devices.map((d) => (
                  <tr key={d.key}>
                    <td className="fw-b">{d.device}</td>
                    <td className={d.loginMissing ? 'muted' : undefined}>{d.login}</td>
                    <td className={missing(d.serial) ? 'muted' : 'mono'}>{d.serial}</td>
                    <td className="num">
                      <span className={missing(d.lastSync) ? 'muted' : undefined}>{d.lastSync}</span>
                      {d.syncAge ? <span className="t-xs muted"> · {d.syncAge}</span> : null}
                    </td>
                    <td className={d.pendingBold ? 'r fw-b' : 'r'}>{d.pendingUploads}</td>
                    <td>
                      <DeviceBadge d={d} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="col md:hidden" style={{ gap: 8 }} aria-label="기기 준비 상태(로그인·목록 일련번호·마지막 동기화·업로드 대기)">
            {view.devices.map((d) => (
              <li key={d.key} className="card col" style={{ padding: '12px 14px', gap: 4 }}>
                <div className="row between" style={{ gap: 8 }}>
                  <span className="fw-b">{d.device}</span>
                  <DeviceBadge d={d} />
                </div>
                <p className="t-xs">
                  <span className={d.loginMissing ? 'muted' : undefined}>{d.login}</span>
                  <span className="muted"> · 목록 일련번호 </span>
                  <span className={missing(d.serial) ? 'muted' : 'mono'}>{d.serial}</span>
                </p>
                <p className="t-xs">
                  <span className="muted">마지막 동기화 </span>
                  <span className={missing(d.lastSync) ? 'muted num' : 'num'}>{d.lastSync}</span>
                  {d.syncAge ? <span className="muted"> · {d.syncAge}</span> : null}
                  <span className="muted"> · 업로드 대기 </span>
                  <span className={d.pendingBold ? 'num fw-b' : 'num'}>{d.pendingUploads}</span>
                </p>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="t-xs muted lg:px-5 lg:py-2.5">
        {hint}
        {view.sourceNotes.devices ? ` ${view.sourceNotes.devices}` : ''}
      </p>
    </section>
  );
}

/* ---------- 구역별 입장 수 · 사유별 건수 ---------- */

function ZoneTile({ z }: { z: OpsZoneView }) {
  return (
    <div className={missing(z.count) ? 'stat is-stale' : 'stat'}>
      <span className="stat-label">{z.zone} 입장</span>
      <span className={missing(z.count) ? 'stat-value muted' : 'stat-value'}>{z.count}</span>
      {z.bar !== null ? (
        <div
          className="progress"
          role="progressbar"
          aria-label={`${z.zone} 입장 비율`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={z.now ?? undefined}
          aria-valuetext={z.text}
        >
          <span style={{ width: `${z.bar}%` }} />
        </div>
      ) : null}
      <span className="stat-meta">{z.meta}</span>
    </div>
  );
}

function Zones({ view }: { view: OpsView }) {
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="en-h">
      <h3 className="t-md fw-b" id="en-h">
        구역별 입장 수
      </h3>
      {view.zones.length === 0 ? (
        <p className="t-sm muted">구역별 입장 수가 응답에 없거나 아직 입장 기록이 없습니다.</p>
      ) : (
        <div className={`grid grid-cols-2 gap-3 ${TILES_M}`}>
          {view.zones.map((z) => (
            <ZoneTile key={z.zone} z={z} />
          ))}
        </div>
      )}
      {view.sourceNotes.zones ? <p className="t-xs muted">{view.sourceNotes.zones}</p> : null}
    </section>
  );
}

function Rejects({ view }: { view: OpsView }) {
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="rj-h">
      <h3 className="t-md fw-b" id="rj-h">
        거부·확인 필요 사유
      </h3>
      <div className="card" style={{ overflow: 'hidden' }}>
        <table className="table dense">
          <caption className="sr-only">거부·확인 필요 사유별 판정과 건수</caption>
          <thead>
            <tr>
              <th scope="col">사유</th>
              <th scope="col">판정</th>
              <th scope="col" className="r">
                건수
              </th>
            </tr>
          </thead>
          <tbody>
            {view.rejects.map((r) => (
              <tr key={r.key}>
                <td>{r.reason}</td>
                <td>{r.verdict}</td>
                <td className={missing(r.count) ? 'r muted' : 'r num'}>{r.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {view.sourceNotes.rejects ? <p className="t-xs muted">{view.sourceNotes.rejects}</p> : null}
    </section>
  );
}

/* ---------- 이상 표시 ---------- */

function Flags({ view, sub, footer, empty }: { view: OpsView; sub?: string; footer?: ReactNode; empty?: ReactNode }) {
  return (
    <section className={`${CARD_LG_ONLY} col gap-2.5 lg:gap-0 lg:overflow-hidden`} aria-labelledby="fl-h">
      <div className="row between wrap max-md:flex-col max-md:items-start gap-x-3 gap-y-1 max-md:gap-0.5 lg:gap-2 lg:px-5 lg:py-4">
        <h3 className="t-md fw-b" id="fl-h">
          이상 표시
        </h3>
        <span className="t-xs muted">{sub ?? view.flagsSub}</span>
      </div>
      {view.flags.length === 0 ? (
        (empty ?? (
          <div className="card lg:rounded-none lg:border-x-0 lg:border-b-0 lg:bg-transparent">
            <div className="state" style={{ padding: '28px 20px' }}>
              <span className="state-icon is-success">
                <i className="ic ic-check-circle" aria-hidden="true" />
              </span>
              <h4 className="t-md fw-b">이상 표시가 없습니다</h4>
            </div>
          </div>
        ))
      ) : (
        <>
          <div className="table-wrap table-scroll max-md:hidden lg:rounded-none lg:border-0" role="region" aria-label="이상 표시 표" tabIndex={0}>
            <table className="table dense md:max-lg:min-w-[600px]">
              <caption className="sr-only">이상 표시 목록(좌석·종류·시각·처리 결과)</caption>
              <thead>
                <tr>
                  <th scope="col">좌석</th>
                  <th scope="col">종류</th>
                  <th scope="col">시각</th>
                  <th scope="col">처리 결과</th>
                </tr>
              </thead>
              <tbody>
                {view.flags.map((f: OpsFlagRow) => (
                  <tr key={f.key}>
                    <td className={missing(f.seat) ? 'muted' : undefined}>{f.seat}</td>
                    <td>{f.kind}</td>
                    <td className="num">{f.at}</td>
                    <td>
                      <span className={f.badge}>{f.result}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="col md:hidden" style={{ gap: 8 }} aria-label="이상 표시 목록(좌석·종류·시각·처리 결과)">
            {view.flags.map((f) => (
              <li key={f.key} className="card col" style={{ padding: '12px 14px', gap: 4 }}>
                <div className="row between" style={{ gap: 8 }}>
                  <span className={missing(f.seat) ? 't-sm muted' : 't-sm fw-b'}>{f.seat}</span>
                  <span className={f.badge}>{f.result}</span>
                </div>
                <p className="t-sm">{f.kind}</p>
                <p className="t-xs muted num">{f.at}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      {footer}
      <p className="t-xs muted lg:px-5 lg:py-2.5">
        처리(정상 확인·부정 의심·판단 불가)는 그 구역 현장 책임자가 스캐너의 현장 관리에서 기록하고, 파트너 콘솔은 읽기만 합니다. 퇴장 기록 없음은 재입장 허용
        회차에서, 마감 뒤 도착은 입장 기록 마감 뒤에 생깁니다.
      </p>
    </section>
  );
}

/* ---------- 입장 기록 마감 ---------- */

function CloseCard({ view }: { view: OpsView }) {
  const closed = view.time.closed;
  return (
    <section className="card col p-4 lg:p-6" style={{ gap: 10 }} aria-labelledby="cl-h">
      <div className="row between">
        <h3 className="t-md fw-b" id="cl-h">
          입장 기록 마감
        </h3>
        {closed ? (
          <span className="badge badge-success">
            <i className="ic ic-check" aria-hidden="true" />
            마감 {view.time.entryCloses ?? '시각 원천 없음'}
          </span>
        ) : (
          <span className="badge">대기</span>
        )}
      </div>
      <p className="t-sm muted">모든 기기가 업로드를 마쳤다고 보고하면 바로, 아니면 24시간 [가정] 안에 마감합니다.</p>
      <dl className="kv">
        <dt>미처리 이상 표시</dt>
        <dd className={missing(view.close.openFlags) ? 'muted' : undefined}>{view.close.openFlags}</dd>
        <dt>예외 통과</dt>
        <dd className={missing(view.close.overrides) ? 'muted' : undefined}>{view.close.overrides}</dd>
        <dt>부스 재발급</dt>
        <dd className={missing(view.close.booths) ? 'muted' : undefined}>{view.close.booths}</dd>
        <dt>미보고 스캐너</dt>
        <dd className={missing(view.close.unreported) ? 'muted' : undefined}>{view.close.unreported}</dd>
      </dl>
    </section>
  );
}
