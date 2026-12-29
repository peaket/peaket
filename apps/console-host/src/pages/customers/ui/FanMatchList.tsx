// SCR-066 찾은 값이 같은 계정이 여럿일 때 고르는 목록. 이름·휴대폰 번호·이메일은 서버가 가린 값이다.
import { statusBadge, statusLabel } from '../model/fans';
import type { FanMatches } from '../model/fans-api';
import { shown } from '../model/shown';

export function FanMatchList({ matches: { items, hasMore }, via, onPick }: { matches: FanMatches; via: string; onPick(accountId: string): void }) {
  return (
    <section className="widget" aria-labelledby="h-matches">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-matches">
          같은 {via}의 계정 {items.length}개{hasMore ? ' 이상' : ''}
        </h2>
      </div>
      <div className="widget-body" style={{ padding: 16 }}>
        <p className="t-sm muted">
          {hasMore ? `앞의 ${items.length}개만 보입니다. 찾는 계정이 없으면 휴대폰 번호나 이메일, 주문번호로 다시 찾아 주세요.` : '가린 값과 회원 코드를 팬에게 확인하고 계정을 고르세요.'}
        </p>
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">찾은 팬 계정. 이름과 연락처는 가린 값입니다</caption>
            <thead>
              <tr>
                <th scope="col">이름</th>
                <th scope="col">휴대폰 번호</th>
                <th scope="col">이메일</th>
                <th scope="col">닉네임</th>
                <th scope="col">회원 코드</th>
                <th scope="col">상태</th>
                <th scope="col">
                  <span className="sr-only">고르기</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.accountId}>
                  <td>{shown(a.nameMasked)}</td>
                  <td>{shown(a.phoneMasked)}</td>
                  <td>{shown(a.emailMasked)}</td>
                  <td>{shown(a.nickname)}</td>
                  <td className="mono t-xs">{shown(a.memberCode)}</td>
                  <td>
                    <span className={statusBadge(a.status)}>{statusLabel(a.status)}</span>
                  </td>
                  <td>
                    <button className="btn btn-outline btn-sm" type="button" aria-label={`${a.nickname || a.memberCode} 계정 열기`} onClick={() => onPick(a.accountId)}>
                      계정 열기
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
