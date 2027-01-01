// 매표소 흉내 창구(고정 값, 메모리에만). 결제는 시작한 지 2초 뒤에 확인된 것으로 바뀐다.
import type { BoxOfficeApi } from "../../features/box-office";
import type { BoxOfficeInfo, BoxOfficeSeat, PaperTicket, WalkupSale } from "../../shared/api/client";
import type { BoxOfficePreviewState } from "./BoxOfficePreview";

const PAYMENT_MS = 2_000;
const HOLD_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;

const SEATS: BoxOfficeSeat[] = [
  ...Array.from({ length: 14 }, (_, i) => ({ seatId: `r-${i}`, label: `R구역 3열 ${i + 1}번`, tierName: "R석", price: 132_000 })),
  ...Array.from({ length: 22 }, (_, i) => ({ seatId: `s-${i}`, label: `S구역 11열 ${i + 1}번`, tierName: "S석", price: 99_000, ...(i < 2 ? { restrictedView: true } : {}) })),
];

function saleOf(over: Partial<WalkupSale>): WalkupSale {
  const seats = over.seats ?? SEATS.slice(0, 2);
  return {
    saleId: "sale-1",
    eventId: "preview",
    status: "HELD",
    seats,
    amount: seats.reduce((sum, s) => sum + s.price, 0),
    createdAt: new Date().toISOString(),
    holdExpiresAt: new Date(Date.now() + HOLD_MS).toISOString(),
    mine: true,
    stopRequested: false,
    cancellable: false,
    ...over,
  };
}

const SOLD: Partial<WalkupSale> = { status: "SOLD", ticketsReady: true, cancellable: true, soldAt: new Date().toISOString() };
const FIRST_SALE: Partial<Record<BoxOfficePreviewState, WalkupSale>> = {
  "좌석 잡음": saleOf({ seats: SEATS.slice(13, 15) }),
  "결제 확인 중": saleOf({ status: "COLLECTING" }),
  "카드 거절됨": saleOf({ status: "COLLECTING", cardDeclinedAt: new Date().toISOString() }),
  "표 인쇄 전": saleOf({ ...SOLD, seats: SEATS.slice(13, 15) }),
  "취소·다시 뽑기(책임자)": saleOf({ ...SOLD, printedAt: new Date().toISOString(), mine: false }),
};

export function previewBoxOffice(state: BoxOfficePreviewState): BoxOfficeApi {
  let status: BoxOfficeInfo["status"] = state === "열기 전(책임자)" ? "READY" : "OPEN";
  const first = FIRST_SALE[state];
  let sales: WalkupSale[] = first ? [first] : [];
  const office = (): BoxOfficeInfo => ({
    eventId: "preview",
    status,
    eventTitle: "LUMEN 콘서트 2026 서울",
    sellerName: "주식회사 루멘라이브",
    opensAt: new Date(Date.now() - HOUR_MS).toISOString(),
    closesAt: new Date(Date.now() + 2 * HOUR_MS).toISOString(),
    maxSeatsPerSale: 4,
    unsettledCount: sales.filter((s) => s.status === "HELD" || s.status === "COLLECTING").length,
    ...(status === "READY" ? { blockers: ["ORDERS_IN_PROGRESS"] } : {}),
  });
  const change = async (saleId: string, patch: Partial<WalkupSale>): Promise<WalkupSale> => {
    sales = sales.map((s) => (s.saleId === saleId ? { ...s, ...patch } : s));
    const sale = sales.find((s) => s.saleId === saleId);
    if (!sale) throw new Error("없는 판매");
    return sale;
  };
  const papers = (saleId: string): PaperTicket[] =>
    (sales.find((s) => s.saleId === saleId)?.seats ?? []).map((s) => ({ ticketId: `00000000-0000-4000-8000-${s.seatId}`, seatLabel: s.label, tierName: s.tierName, price: s.price, gateZone: "동문", ...(s.restrictedView ? { restrictedView: true } : {}), qr: "PREVIEW".padEnd(170, "0") }));
  return {
    boxOffice: async () => office(),
    setBoxOffice: async (_eventId, next) => {
      status = next;
      return office();
    },
    boxOfficeSeats: async () => (state === "좌석 없음" ? [] : SEATS.filter((seat) => !sales.some((s) => s.status !== "RELEASED" && s.status !== "CANCELED" && s.seats.some((x) => x.seatId === seat.seatId)))),
    walkupSales: async () => sales,
    holdWalkupSeats: async (seatIds) => {
      const sale = saleOf({ saleId: `sale-${sales.length + 1}`, seats: SEATS.filter((s) => seatIds.includes(s.seatId)) });
      sales = [sale, ...sales];
      return sale;
    },
    startWalkupPayment: async (saleId) => {
      setTimeout(() => void change(saleId, SOLD), PAYMENT_MS);
      return change(saleId, { status: "COLLECTING" });
    },
    stopWalkupSale: (saleId) => change(saleId, { status: "RELEASED" }),
    paperTickets: async (saleId) => papers(saleId),
    confirmTicketPrint: (saleId) => change(saleId, { printedAt: new Date().toISOString() }),
    reissueTickets: async (saleId) => {
      await change(saleId, { printedAt: undefined });
      return papers(saleId);
    },
    cancelWalkupSale: (saleId, reason) => {
      const amount = sales.find((s) => s.saleId === saleId)?.amount ?? 0;
      return change(saleId, { status: "CANCELED", cancellable: false, refundAmount: reason === "MISTAKE" ? amount : amount / 10, refundStatus: "PENDING" });
    },
  };
}
