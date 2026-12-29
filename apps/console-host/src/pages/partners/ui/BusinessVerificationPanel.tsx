// SCR-065 판매자 정보 탭의 사업자 확인(ADR-0665). 확인 전일 때만 보이고, 확인한 뒤에는 위 표의 '사업자 확인' 줄에 누가 언제 했는지 남는다.
import type { BusinessVerification } from '../model/use-business-verification';

export function BusinessVerificationPanel({ verification: { canVerify, isSending, verify } }: { verification: BusinessVerification }) {
  return (
    <section className="card-flat col" style={{ gap: 10, padding: 14 }} aria-labelledby="h-business-verification">
      <h3 className="t-sm fw-b" id="h-business-verification">사업자 확인</h3>
      <p className="t-sm muted">
        {canVerify
          ? '사업자등록증의 번호·상호·대표자가 위 정보와 같은지 보고 누르세요. 누가 언제 확인했는지 남고, 셋 가운데 하나라도 바뀌면 다시 확인 전이 됩니다.'
          : '사업자등록번호와 대표자가 채워지면 확인할 수 있습니다.'}
      </p>
      {canVerify ? (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="button" disabled={isSending} onClick={() => void verify()}>
            {isSending ? '남기는 중…' : '확인했습니다'}
          </button>
        </div>
      ) : null}
    </section>
  );
}
