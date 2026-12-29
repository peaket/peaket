// SCR-066 실제 경로: ops-svc 팬 조회 API에 연결한 화면(F-06-5, d5 §7.14).
// 찾기(주문번호·예매번호·회원 코드·휴대폰 번호·이메일·이름) → 여럿이면 고르기 → 계정 요약(가린 값) → 탭 다섯 → [열람] 사유 대화상자.
// 이름·전화·이메일 원문은 이 화면의 메모리에만 두고 브라우저 저장소에 쓰지 않는다. 서버 글은 글자 노드로만 그린다.
// 이 파일은 찾기와 계정 하나를 잇기만 한다. 계정의 읽기·열람은 FanAccount가 갖는다.
import { useNavigate, useParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { useFanSearch } from '../model/use-fan-search';
import { FanAccount } from './FanAccount';
import { FanMatchList } from './FanMatchList';
import { FanSearchForm } from './FanSearchForm';
import { MissedFan } from './MissedFan';

const TITLE = '팬 조회';

export function ConnectedPage() {
  const { accountId = '' } = useParams<{ accountId: string }>();
  const navigate = useNavigate();
  const search = useFanSearch(accountId);
  const { unsettled } = search;

  if (!opsApiAvailable()) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">{TITLE}</h1>
        <p className="t-sm muted">관제 서버 주소가 설정되지 않아 팬 조회를 할 수 없습니다.</p>
      </section>
    );
  }

  return (
    <>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">분쟁·예외 환불·양도 회수를 판단하려고 팬 계정의 이력을 봅니다. 이름·연락처는 가려서 보이고, 사유를 남긴 뒤에만 엽니다.</p>
        </div>
        {accountId ? (
          <button className="btn btn-outline" type="button" onClick={() => navigate('/customers')}>
            다른 계정 찾기
          </button>
        ) : null}
      </div>

      <FanSearchForm search={search} />

      {unsettled?.kind === 'missed' ? <MissedFan why={unsettled.why} /> : null}
      {unsettled?.kind === 'many' ? <FanMatchList matches={unsettled.matches} via={unsettled.via} onPick={search.openAccount} /> : null}
      {!unsettled && accountId ? <FanAccount key={accountId} accountId={accountId} /> : null}
    </>
  );
}
