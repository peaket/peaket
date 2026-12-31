// 예매 찾기 퍼블리싱 화면(?state=). 실제 연결 화면과 같은 PaperExchangeBody·PaperExchangeDesk에 흉내 창구만 끼운다(ADR-0708).
import { ScannerShell } from "@peaket/ds/ScannerShell";
import { useEffect, useMemo } from "react";
import { PaperExchangeDesk } from "../../features/paper-exchange";
import { PaperExchangeBody } from "../../pages/paper-exchange";
import { type PaperExchangeTicket, ScannerApiError } from "../../shared/api/client";
import { PreviewSwitcher, usePreviewState } from "./preview";
import { PreviewStrip } from "./PreviewStrip";

export const PAPER_EXCHANGE_STATES = ["찾기 전", "찾은 예매", "현장 책임자", "오프라인"] as const;

const HOUR_MS = 3_600_000;
const BOOKER = { bookingNumber: "2026120100123", name: "홍길동", phoneLast4: "5678" };
const TICKETS: PaperExchangeTicket[] = [
  { ticketId: "t-1", seatLabel: "R구역 1열 1번", gateZone: "동문", state: "READY" },
  { ticketId: "t-2", seatLabel: "R구역 1열 2번", gateZone: "동문", state: "ON_PAPER" },
  { ticketId: "t-3", seatLabel: "R구역 1열 3번", gateZone: "동문", state: "ENTERED" },
  { ticketId: "t-4", seatLabel: "R구역 1열 4번", gateZone: "동문", state: "TRANSFER_PENDING" },
];

function previewDesk(): PaperExchangeDesk {
  let tickets = TICKETS;
  const change = (ids: readonly string[], state: string) => {
    tickets = tickets.map((t) => (ids.includes(t.ticketId) ? { ...t, state } : t));
  };
  return new PaperExchangeDesk({
    eventId: "preview",
    newKey: () => crypto.randomUUID(),
    endIfRefused: () => false,
    api: {
      boxOffice: async () => ({ eventId: "preview", status: "DISABLED", eventTitle: "LUMEN 콘서트 2026 서울", opensAt: new Date().toISOString(), closesAt: new Date(Date.now() + 2 * HOUR_MS).toISOString(), maxSeatsPerSale: 4, unsettledCount: 0 }),
      findBooking: async ({ phoneLast4 }) => {
        if (phoneLast4 !== BOOKER.phoneLast4) throw new ScannerApiError(404, "booker-not-matched", "예매번호나 예매자 정보가 맞지 않습니다");
        return tickets;
      },
      exchangeForPaper: async ({ ticketIds }) => {
        change(ticketIds, "PRINTING");
        return tickets.filter((t) => ticketIds.includes(t.ticketId)).map(({ ticketId, seatLabel, gateZone }) => ({ ticketId, seatLabel, gateZone, tierName: "R석", price: 154_000, qr: "PREVIEW".padEnd(170, "0") }));
      },
      confirmExchangedPrint: async (ids) => change(ids, "ON_PAPER"),
    },
  });
}

export function PaperExchangePreview() {
  const { state } = usePreviewState(PAPER_EXCHANGE_STATES, "찾기 전");
  const desk = useMemo(() => previewDesk(), [state]);
  const isLead = state === "현장 책임자";
  const online = state !== "오프라인";
  useEffect(() => {
    if (state !== "찾은 예매" && state !== "현장 책임자") return;
    void desk.find(BOOKER).then(() => desk.checkId(true));
  }, [desk, state]);
  return (
    <>
      <ScannerShell strip={<PreviewStrip asStaff={!isLead} online={online} queue={0} hidePlacement {...(isLead ? {} : { roleLabel: "매표 담당" })} />} mainClassName="col" mainStyle={{ padding: "12px 16px 16px", gap: 12 }}>
        <PaperExchangeBody desk={desk} isLead={isLead} online={online} />
      </ScannerShell>
      <PreviewSwitcher states={PAPER_EXCHANGE_STATES} current={state} />
    </>
  );
}
