// SCR-046 승인 업무(d5 §7.7): 왼쪽 요청 목록과 오른쪽 판단 판. 상세 주소(/cs/approvals/:id)에서도 목록이 남고, 휴대폰은 하나씩 보인다.
// 요청 만들기(정산서 수기 조정·결제 도구)는 목록과 다른 탭이다. 환불·면제·회수는 대상을 아는 팬 조회에서 요청한다.
// 승인 값은 브라우저 저장소에 남기지 않는다.
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { useOpsSession } from '@/shared/api/session-query';
import { useLayout } from '@/shared/lib/layout';
import { ScreenGuide } from '@/shared/ui/ScreenGuide';
import { listFilterOf, listSearchOf } from '../model/approval-list';
import { KIND_EFFECTS, type KindEffect } from '../model/kind-effect';
import { kindLabel, type Actor, type ApprovalKind } from '../model/live';
import { ApprovalList } from './ApprovalList';
import { ApprovalPanel } from './ApprovalPanel';
import { PaymentToolsPanel } from './PaymentToolsPanel';
import { SettlementAdjustmentForm } from './SettlementAdjustmentForm';

const TITLE = '승인 업무';

type Tab = 'list' | 'adjustment' | 'tools';
interface TabItem {
  key: Tab;
  label: string;
}
const LIST_TAB: TabItem = { key: 'list', label: '요청 목록' };

/** 요청 만들기 탭은 그 요청을 할 수 있는 역할에게만 있다(settlement §9, ADR-0477 결정 6) */
function tabsFor(role: string): TabItem[] {
  if (role === 'cs_lead') return [LIST_TAB, { key: 'adjustment', label: '정산서 조정 요청하기' }];
  if (role === 'operator' || role === 'commander') return [LIST_TAB, { key: 'tools', label: '결제 조회·정정 요청하기' }];
  return [LIST_TAB];
}

export function ConnectedPage() {
  const params = useParams();
  const [sp] = useSearchParams();
  // 새 경로(/cs/approvals/:approvalId)와 옛 링크(?approvalId=)를 모두 받는다.
  const approvalId = params.approvalId ?? sp.get('approvalId') ?? '';
  const { result: session } = useOpsSession();
  const me = session?.kind === 'session' ? session.session : null;
  const role = me?.role ?? '';
  const actor: Actor | null = me?.adminAccountId ? { accountId: me.adminAccountId, role: me.role, designations: me.designations } : null;
  const tabs = tabsFor(role);
  const tab = approvalId === '' ? (tabs.find((t) => t.key === sp.get('tab'))?.key ?? 'list') : 'list';

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body">
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm muted">관제 서버 주소가 설정되지 않아 승인 업무를 불러올 수 없습니다.</p>
        </div>
      </section>
    );
  }

  return (
    <div className="cs-approvals col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">환불, 지급, 계약 변경처럼 돈이나 권한이 바뀌는 일을 다른 사람이 한 번 더 확인하는 결재함입니다. 내가 요청한 일은 내가 승인할 수 없습니다.</p>
        </div>
        <HeadLinks role={role} />
      </div>
      {tab === 'list' ? <ApprovalGuide /> : null}
      {tabs.length > 1 && approvalId === '' ? (
        <nav className="tabs" aria-label="승인 업무에서 할 일">
          {tabs.map((t) => (
            <Link key={t.key} className={t.key === tab ? 'tab is-active' : 'tab'} aria-current={t.key === tab ? 'page' : undefined} to={t.key === 'list' ? '/cs/approvals' : `/cs/approvals?tab=${t.key}`}>
              {t.label}
            </Link>
          ))}
        </nav>
      ) : null}
      {tab === 'adjustment' ? <SettlementAdjustmentForm /> : null}
      {tab === 'tools' ? <PaymentToolsPanel /> : null}
      {tab === 'list' ? <Desk approvalId={approvalId} actor={actor} role={role} /> : null}
    </div>
  );
}

function HeadLinks({ role }: { role: string }) {
  const isPhone = useLayout() === 'phone';
  if (role === 'cs_agent' || role === 'cs_lead') {
    // 요청 만들기는 휴대폰 범위 밖이다(d5 §3.9)
    if (isPhone) return null;
    return (
      <Link className="btn btn-outline" to="/customers">
        팬 조회에서 요청 만들기
      </Link>
    );
  }
  if (role !== 'operator' && role !== 'commander') return null;
  return (
    <div className="col" style={{ gap: 4, alignItems: 'flex-end' }}>
      <Link className="btn btn-outline" to="/commands?state=PENDING_APPROVAL">
        운영 명령 승인 열기
      </Link>
      <p className="t-xs muted">판매 중지·재개 승인은 운영 명령 화면에서 합니다.</p>
    </div>
  );
}

function Desk({ approvalId, actor, role }: { approvalId: string; actor: Actor | null; role: string }) {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const isPhone = useLayout() === 'phone';
  const filter = listFilterOf(sp);
  const listHref = `/cs/approvals${listSearchOf(filter)}`;
  const isOpen = approvalId !== '';

  return (
    <div className="cs-approvals-layout" data-cs-two-col>
      {isPhone && isOpen ? null : (
        <ApprovalList
          filter={filter}
          role={role}
          selectedId={approvalId}
          onFilter={(next) => navigate({ pathname: isOpen ? `/cs/approvals/${approvalId}` : '/cs/approvals', search: listSearchOf(next) }, { replace: true })}
        />
      )}
      {isOpen ? (
        <div className="col" style={{ gap: 12 }}>
          {isPhone ? (
            <Link className="btn btn-ghost btn-sm" to={listHref} style={{ alignSelf: 'flex-start' }}>
              <i className="ic ic-chevron-left" aria-hidden="true" />
              요청 목록으로
            </Link>
          ) : null}
          {/* 다른 승인 업무를 열면 새로 연다: 앞 업무에 적던 사유와 열린 재인증 창이 다음 업무에 남지 않는다 */}
          <ApprovalPanel key={approvalId} approvalId={approvalId} actor={actor} listHref={listHref} />
        </div>
      ) : isPhone ? null : (
        <section className="widget" aria-label="승인 업무 상세">
          <p className="state t-sm muted">왼쪽에서 승인 업무를 고르세요.</p>
        </section>
      )}
    </div>
  );
}

function ApprovalGuide() {
  return (
    <ScreenGuide
      title="무엇을 누가 승인하나요?"
      steps={[
        { title: '요청', text: '일이 생긴 화면에서 만듭니다. 환불과 양도 회수는 팬 조회와 CS 처리함, 지급은 정산 지급, 수수료 변경은 파트너사, 권한 변경은 계정·세션입니다.' },
        { title: '확인', text: '이 목록에서 요청을 눌러 대상과 금액, 사유를 봅니다. [내 승인 대기]에는 지금 내가 승인할 수 있는 것만 나옵니다.' },
        { title: '승인', text: '누르면 아래 일이 바로 실행됩니다. 반려하면 아무 일도 일어나지 않고 요청한 사람에게 사유가 보입니다.' },
      ]}
    >
      <div className="table-wrap table-scroll">
        <table className="table dense">
          <caption className="sr-only">승인 업무의 종류와 승인하는 사람</caption>
          <thead>
            <tr>
              <th scope="col">종류</th>
              <th scope="col">승인하면</th>
              <th scope="col">승인하는 사람</th>
            </tr>
          </thead>
          <tbody>
            {(Object.entries(KIND_EFFECTS) as [ApprovalKind, KindEffect][]).map(([kind, { effect, approver }]) => (
              <tr key={kind}>
                <th scope="row">{kindLabel(kind)}</th>
                <td>{effect}</td>
                <td>{approver}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ScreenGuide>
  );
}
