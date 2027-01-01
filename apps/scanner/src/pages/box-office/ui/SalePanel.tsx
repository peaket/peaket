// 판매 하나의 지금 단계와 다음 할 일(docs/features/box-office.md §5·§6.4). 받았는지는 서버가 결제사에서 확인한 것만 믿는다.
import { type ReactNode, useState } from "react";
import { type BoxOfficeDesk, saleStatusOf, seatNamesOf, won } from "../../../features/box-office";
import type { WalkupSale } from "../../../shared/api/client";
import { kstTime } from "../../../shared/lib/time";
import { RestrictedViewNote } from "./RestrictedViewNote";
import { CancelDialog, ReissueDialog } from "./SaleDialogs";
import { StatusBadge } from "./StatusBadge";

export interface SalePanelProps {
  sale: WalkupSale;
  desk: BoxOfficeDesk;
  isSeller: boolean;
  isLocked: boolean;
  nowMs: number;
}

export function SalePanel(props: SalePanelProps) {
  const { sale, desk, isSeller } = props;
  return (
    <section className="card col" style={{ padding: 16, gap: 12, border: "2px solid var(--border-primary)" }} aria-labelledby="bx-sale">
      <div className="row between wrap" style={{ gap: 8 }}>
        <h2 className="t-lg" id="bx-sale">
          {seatNamesOf(sale)}
        </h2>
        <StatusBadge {...saleStatusOf(sale)} />
      </div>
      <p className="t-2xl num">{won(sale.amount)}</p>
      {sale.status === "HELD" ? <RestrictedViewNote seats={sale.seats} /> : null}
      <SaleStep {...props} />
      {sale.status === "HELD" ? null : (
        <button className="btn btn-outline btn-lg btn-block" type="button" onClick={() => desk.openSale(undefined)}>
          {isSeller ? "다음 손님 받기" : "목록으로"}
        </button>
      )}
    </section>
  );
}

type SaleStepProps = SalePanelProps;
function SaleStep(props: SaleStepProps): ReactNode {
  switch (props.sale.status) {
    case "HELD":
      return <HeldStep {...props} />;
    case "COLLECTING":
      return <CollectingStep {...props} />;
    case "SOLD":
      return <SoldStep {...props} />;
    case "RELEASED":
      return <p className="t-md">팔지 않고 끝냈습니다. 카드로 받은 돈이 없고, 좌석은 다시 팔 수 있습니다.</p>;
    case "CANCELED":
      return <CanceledStep {...props} />;
  }
}

type HeldStepProps = SalePanelProps;
function HeldStep({ sale, desk, isSeller, isLocked, nowMs }: HeldStepProps) {
  const leftSec = Math.max(0, Math.ceil((Date.parse(sale.holdExpiresAt ?? "") - nowMs) / 1_000)) || 0;
  const left = `${Math.floor(leftSec / 60)}:${String(leftSec % 60).padStart(2, "0")}`;
  const canPay = isSeller && sale.mine;
  return (
    <>
      <p className="t-md">
        <span className="timer" role="timer" aria-label={`좌석을 잡아 둔 시간 ${left} 남음`}>
          {left}
        </span>{" "}
        {leftSec > 0 ? "동안 좌석을 잡아 둡니다. 금액을 말하고 결제를 시작해 주세요." : "잡아 둔 시간이 끝났습니다. 좌석을 다시 골라 주세요."}
      </p>
      {canPay ? (
        <button className="btn btn-primary btn-xl btn-block" type="button" disabled={isLocked || leftSec === 0} onClick={() => void desk.pay(sale.saleId)}>
          단말기로 {won(sale.amount)} 결제
        </button>
      ) : null}
      <button className="btn btn-outline btn-lg btn-block" type="button" disabled={isLocked} onClick={() => void desk.stopSale(sale.saleId)}>
        팔지 않고 좌석 놓기
      </button>
    </>
  );
}

type CollectingStepProps = Pick<SalePanelProps, "sale" | "desk" | "isSeller" | "isLocked">;
function CollectingStep({ sale, desk, isSeller, isLocked }: CollectingStepProps) {
  if (sale.stopRequested) return <p className="t-md">결제사에 받은 돈이 없는지 확인하고 있습니다. 확인되면 좌석이 저절로 풀리고, 이미 결제됐으면 판매가 끝난 것으로 바뀝니다.</p>;
  return (
    <>
      {sale.cardDeclinedAt !== undefined ? (
        // 다시 거절되면 새로 읽어 주게 시각을 key로 쓴다
        <p className="t-lg fw-b" role="alert" key={sale.cardDeclinedAt} style={{ color: "var(--danger)" }}>
          카드가 거절됐습니다({kstTime(sale.cardDeclinedAt)})
        </p>
      ) : null}
      <p className="t-lg fw-b">{sale.cardDeclinedAt !== undefined ? "단말기에 다른 카드를 대거나, 결제를 그만둬 주세요" : "단말기에 카드를 대거나 꽂아 주세요"}</p>
      <p className="t-md">결제사가 확인하면 저절로 다음 단계로 넘어갑니다. 확인이 늦어져도 다른 방법으로 돈을 받지 마세요. 그동안 다음 손님을 받을 수 있습니다.</p>
      {isSeller && sale.mine ? (
        <>
          <p className="t-md">단말기에 금액이 보이지 않으면 다시 보내 주세요. 두 번 결제되지 않습니다.</p>
          <button className="btn btn-outline btn-lg btn-block" type="button" disabled={isLocked} onClick={() => void desk.resendPayment(sale.saleId)}>
            단말기로 금액 다시 보내기
          </button>
        </>
      ) : null}
      <button className="btn btn-outline btn-lg btn-block" type="button" disabled={isLocked} onClick={() => void desk.stopSale(sale.saleId)}>
        결제 그만두기
      </button>
    </>
  );
}

type OpenDialog = "cancel" | "reissue" | undefined;

type SoldStepProps = Pick<SalePanelProps, "sale" | "desk" | "isSeller" | "isLocked">;
function SoldStep({ sale, desk, isSeller, isLocked }: SoldStepProps) {
  const [dialog, setDialog] = useState<OpenDialog>();
  const isPrinted = sale.printedAt !== undefined;
  const close = () => setDialog(undefined);
  return (
    <>
      {sale.ticketsReady ? null : <p className="t-md">결제를 확인했습니다. 표를 만들고 있습니다.</p>}
      {sale.ticketsReady && !isPrinted ? (
        <button className="btn btn-primary btn-xl btn-block" type="button" disabled={isLocked} onClick={() => void desk.loadTickets(sale.saleId)}>
          표 {sale.seats.length}장 인쇄
        </button>
      ) : null}
      {isPrinted ? <p className="t-md">{kstTime(sale.printedAt)}에 표를 뽑았습니다.</p> : null}
      {isPrinted && isSeller ? <p className="t-sm">표를 다시 뽑으려면 현장 책임자를 불러 주세요.</p> : null}
      {isPrinted && !isSeller ? (
        <button className="btn btn-outline btn-lg btn-block" type="button" disabled={isLocked} onClick={() => setDialog("reissue")}>
          표 다시 뽑기
        </button>
      ) : null}
      {sale.cancellable ? (
        <button className="btn btn-outline btn-lg btn-block" type="button" disabled={isLocked} onClick={() => setDialog("cancel")}>
          판매 취소
        </button>
      ) : null}
      {dialog === "cancel" ? <CancelDialog sale={sale} isSeller={isSeller} isLocked={isLocked} onClose={close} onSubmit={(reason) => void desk.cancelSale(sale.saleId, reason).then(close)} /> : null}
      {dialog === "reissue" ? <ReissueDialog isLocked={isLocked} onClose={close} onSubmit={(reason) => void desk.reissue(sale.saleId, reason).then(close)} /> : null}
    </>
  );
}

type CanceledStepProps = Pick<SalePanelProps, "sale">;
function CanceledStep({ sale }: CanceledStepProps) {
  const refund = won(sale.refundAmount ?? 0);
  if (sale.refundStatus === "DONE") return <p className="t-md">결제한 카드로 {refund}을 돌려줬습니다. 카드사에 따라 며칠 걸릴 수 있습니다.</p>;
  if (sale.refundStatus === "FAILED") return <p className="t-md">결제사가 {refund} 환불을 거절했습니다. PEAKET 운영팀에 접수됐고 산 카드로 다시 보냅니다. 현금으로 주지 마세요.</p>;
  return <p className="t-md">결제한 카드로 {refund}을 돌려주는 중입니다. 현금으로 주지 마세요.</p>;
}
