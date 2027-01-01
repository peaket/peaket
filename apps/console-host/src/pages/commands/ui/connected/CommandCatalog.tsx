// 명령 카탈로그(d5 §7.3 '좌 4열'): 열두 명령을 번호 차례로 한 목록에 두고, 고르면 오른쪽에 작성 판이 열린다. props만으로 그린다.
// 회차에만 거는 명령은 회차를 고르기 전에 열리지 않는다(ADR-0662). 권한 밖 명령은 aria-disabled이고 까닭을 늘 보인다(d5 CMP-036 disabled). 명령 6은 모드마다 하는 일이 달라 모드를 바로 고른다.
import { Link } from 'react-router';
import { COMMAND_NAMES, commandAvailability, commandTargetOf, type Availability, type CommandKind, type CommandTargetKind, type ConsoleRole } from '../../model/command-form';

interface CatalogMode {
  kind: CommandKind;
  summary: string;
}
type CatalogEntry = { no: number; name: string; summary: string; approval: string } & ({ kind: CommandKind } | { modes: readonly CatalogMode[] } | { to: string });

const CATALOG: readonly CatalogEntry[] = [
  { no: 1, name: '동시 예매 인원', kind: 'ADMISSION_TARGET', approval: '1인', summary: '예매 단계에 한꺼번에 들일 사람 수를 정합니다' },
  { no: 2, name: '대기열 들여보내기 멈춤', kind: 'ADMISSION_PAUSE', approval: '1인', summary: '대기열에서 새로 들이는 것을 멈춥니다. 10분 뒤 정상이면 풉니다' },
  { no: 3, name: '판매 일시정지', kind: 'KILL_SWITCH', approval: '총괄 책임자 1인', summary: '새 좌석 선점과 결제를 바로 막습니다(킬스위치)' },
  { no: 4, name: 'ASN·IP 대역 차단', kind: 'BLOCK_ASN_IP', approval: '1인·넓은 대역은 2인', summary: '공격이 들어오는 대역을 최대 24시간 막습니다' },
  { no: 5, name: '봇 판정 강도', kind: 'BOT_LEVEL', approval: '2인', summary: '모든 공연에서 의심되는 접속을 얼마나 엄하게 볼지 정합니다' },
  {
    no: 6,
    name: '장애 대응 전환',
    approval: '2인',
    summary: '장애가 난 기능을 줄여 예매와 결제를 지킵니다(Degraded)',
    modes: [
      { kind: 'PG_FALLBACK', summary: '새 결제를 다른 결제사로 보냅니다' },
      { kind: 'PG_ENTRY_RELEASE', summary: '자동으로 멈춘 새 결제를 기다리지 않고 바로 엽니다(총괄 책임자 1인)' },
      { kind: 'ENTRY_DEGRADED', summary: '접속이 한꺼번에 몰리면 순번을 최대 15초쯤에 걸쳐 나눠 줍니다. 순번은 도착한 순서(0.1초 단위)대로입니다' },
      { kind: 'STATE_DEGRADED', summary: '대기 순번을 확인하는 간격을 두 배로 늘립니다' },
      { kind: 'STATE_MIRROR_FIXED', summary: '대기 상태를 원본 대신 저장해 둔 사본으로 보입니다' },
      { kind: 'SOLD_OUT_STATIC', summary: '매진된 회차는 서버를 거치지 않고 안내만 보입니다' },
    ],
  },
  { no: 7, name: '대기실 공지', kind: 'LOBBY_BANNER', approval: '1인', summary: '승인된 문구를 대기 화면에 띄웁니다' },
  { no: 8, name: '로그 레벨', kind: 'LOG_LEVEL', approval: '1인', summary: '원인을 찾는 동안 서버 기록을 30분 자세히 남깁니다' },
  { no: 9, name: '비핵심 기능 끄기', kind: 'FEATURE_OFF', approval: '1인', summary: '후기처럼 없어도 되는 기능을 잠시 끕니다' },
  { no: 10, name: '게시물 노출 차단', to: '/compliance?tab=requests', approval: '1인', summary: '법정 조치의 통보 상세에서 냅니다' },
  { no: 11, name: '자동화 정지', kind: 'AUTOMATION_STOP', approval: '총괄 책임자 1인', summary: '입장 자동 조절과 자동 감축을 모두 멈춥니다' },
  { no: 12, name: '결제사 지정', kind: 'PG_ASSIGN', approval: '1인', summary: '회차가 쓸 기본·대체 결제사를 정합니다' },
];

const TARGET_TEXT: Record<CommandTargetKind, string> = {
  EVENT: '고른 회차',
  EVENT_OR_ALL: '고른 회차 또는 모든 공연',
  ALL: '모든 공연',
};

function pickAvailability(kind: CommandKind, role: ConsoleRole, hasEvent: boolean): Availability {
  const byRole = commandAvailability({ role, layout: 'desktop', kind });
  if (!byRole.canRequest || hasEvent || commandTargetOf(kind) !== 'EVENT') return byRole;
  return { canRequest: false, reason: '회차를 먼저 골라 주세요' };
}

interface CommandPickProps {
  kind: CommandKind;
  no?: number;
  summary: string;
  approval?: string;
  role: ConsoleRole;
  hasEvent: boolean;
  isPicked: boolean;
  onPick(kind: CommandKind): void;
}

function CommandPick({ kind, no, summary, approval, role, hasEvent, isPicked, onPick }: CommandPickProps) {
  const { canRequest, reason } = pickAvailability(kind, role, hasEvent);
  const blockId = `catalog-block-${kind}`;
  return (
    <>
      <button
        type="button"
        className="cmd-pick"
        aria-pressed={isPicked}
        aria-disabled={canRequest ? undefined : 'true'}
        aria-describedby={canRequest ? undefined : blockId}
        onClick={() => {
          if (canRequest) onPick(kind);
        }}
      >
        {no !== undefined ? <span className="cmd-no">{no}</span> : null}
        <span className="col" style={{ gap: 2, minWidth: 0 }}>
          <span className="t-sm fw-b">{COMMAND_NAMES[kind]}</span>
          <span className="t-xs muted">{summary}</span>
          <span className="t-xs fw-m">대상: {TARGET_TEXT[commandTargetOf(kind)]}</span>
        </span>
        {approval ? <span className="badge">{approval}</span> : null}
      </button>
      {canRequest ? null : (
        <p className="t-xs cmd-block" id={blockId}>
          {reason}
        </p>
      )}
    </>
  );
}

export interface CommandCatalogProps {
  role: ConsoleRole;
  /** 지켜보는 회차를 골랐는가 */
  hasEvent: boolean;
  /** 지금 작성 중인 명령 */
  picked: CommandKind | null;
  onPick(kind: CommandKind): void;
}

export function CommandCatalog({ role, hasEvent, picked, onPick }: CommandCatalogProps) {
  return (
    <section className="widget cmd-catalog" aria-labelledby="h-catalog">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-catalog">
          명령 내기
        </h2>
        <span className="actions t-xs muted">12종 · 1인 8 · 2인 2 · 총괄 책임자 1인 2</span>
      </div>
      <p className="t-xs muted cmd-catalog-note">1인은 보내면 바로 실행되고, 2인은 다른 사람이 10분 안에 승인해야 실행됩니다.</p>
      <ul className="cmd-list">
        {CATALOG.map((c) => (
          <li key={c.no}>
            {'kind' in c ? <CommandPick {...c} role={role} hasEvent={hasEvent} isPicked={picked === c.kind} onPick={onPick} /> : null}
            {'to' in c ? (
              <Link className="cmd-pick" to={c.to}>
                <span className="cmd-no">{c.no}</span>
                <span className="col" style={{ gap: 2, minWidth: 0 }}>
                  <span className="t-sm fw-b">{c.name}</span>
                  <span className="t-xs muted">{c.summary}</span>
                </span>
                <i className="ic ic-external" aria-hidden="true" />
              </Link>
            ) : null}
            {'modes' in c ? (
              <details className="cmd-modes" open={c.modes.some((m) => m.kind === picked) || undefined}>
                <summary className="cmd-pick">
                  <span className="cmd-no">{c.no}</span>
                  <span className="col" style={{ gap: 2, minWidth: 0 }}>
                    <span className="t-sm fw-b">{c.name}</span>
                    <span className="t-xs muted">{c.summary}</span>
                  </span>
                  <span className="badge">{c.approval}</span>
                </summary>
                <ul className="cmd-list">
                  {c.modes.map((m) => (
                    <li key={m.kind}>
                      <CommandPick {...m} role={role} hasEvent={hasEvent} isPicked={picked === m.kind} onPick={onPick} />
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
