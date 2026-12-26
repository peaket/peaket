// SCR-065 결제사 등록 탭. 지급대행 연동 전이라 등록 여부를 모른다고 적는다.
export function PgRegistrationTab() {
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="h-pg">
      <div className="banner banner-info">
        <div className="banner-body">
          <span className="banner-title">등록 상태를 이 화면에 아직 연결하지 않았습니다</span>
          토스페이먼츠 셀러·포트원 파트너 등록과 정산 계좌가 되어 있는지 여기서는 알 수 없습니다. 판매 승인에서 이 파트너의 공연을 열면 등록 상태가 보입니다.
        </div>
      </div>
      <dl className="kv">
        <dt>토스페이먼츠 셀러</dt><dd>확인 안 됨</dd>
        <dt>포트원 파트너</dt><dd>확인 안 됨</dd>
        <dt>정산 계좌</dt><dd>확인 안 됨</dd>
      </dl>
    </section>
  );
}
