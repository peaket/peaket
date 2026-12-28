import { saleStatusOf, seatNamesOf, won } from "../../../features/box-office";
import type { WalkupSale } from "../../../shared/api/client";
import { kstTime } from "../../../shared/lib/time";
import { StatusBadge } from "./StatusBadge";

export function SalesList({ sales, currentId, isSeller, onOpen }: { sales: readonly WalkupSale[]; currentId?: string; isSeller: boolean; onOpen(saleId: string): void }) {
  return (
    <section className="card col" style={{ padding: 16, gap: 8 }} aria-labelledby="bx-sales">
      <h2 className="t-lg" id="bx-sales">
        {isSeller ? "내 판매" : "이 회차의 판매"}
      </h2>
      {sales.length === 0 ? <p className="t-sm">아직 판매가 없습니다.</p> : null}
      <ul className="col" style={{ gap: 8 }}>
        {sales.map((sale) => (
          <li key={sale.saleId}>
            <button
              type="button"
              className="card col"
              aria-current={sale.saleId === currentId ? "true" : undefined}
              style={{ width: "100%", textAlign: "left", gap: 4, padding: "10px 14px", minHeight: 64, color: "inherit", cursor: "pointer" }}
              onClick={() => onOpen(sale.saleId)}
            >
              <span className="row between" style={{ gap: 8 }}>
                <span className="fw-b">{seatNamesOf(sale)}</span>
                <StatusBadge {...saleStatusOf(sale)} />
              </span>
              <span className="t-sm num">
                {kstTime(sale.createdAt)} · {won(sale.amount)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
