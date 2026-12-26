// SCR-065 계약·정산 기준의 설명글. 어느 파트너를 골라도 같다.
export function ContractBasis() {
  return (
    <section className="widget" aria-labelledby="h-basis">
      <div className="widget-head"><h2 className="t-sm fw-b" id="h-basis">계약·정산 기준</h2></div>
      <div className="widget-body">
        <dl className="col t-sm" style={{ gap: 12 }}>
          <div className="col" style={{ gap: 2 }}>
            <dt className="fw-b">중개수수료</dt>
            <dd className="muted">(판매 대금 − 환급) × 계약 수수료율, 원 미만 버림. 수수료 부가세 10%는 따로 붙습니다.</dd>
          </div>
          <div className="col" style={{ gap: 2 }}>
            <dt className="fw-b">계약 보증</dt>
            <dd className="muted">회차 예상 매출의 계약 보증 비율. 보증금이나 이행보증보험으로 받습니다(징수는 LCH-100·110).</dd>
          </div>
          <div className="col" style={{ gap: 2 }}>
            <dt className="fw-b">판매 승인 때 고정</dt>
            <dd className="muted">바뀐 수수료율은 승인 뒤 판매 승인을 받는 공연부터 쓰고, 그 공연의 회차에 고정됩니다. 이미 승인된 공연은 바뀌지 않습니다.</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
