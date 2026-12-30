// 초대권 퍼블리싱 화면(?state=). 실제 연결 화면과 같은 InvitationsBody·InvitationDesk에 흉내 창구만 끼운다(ADR-0712).
import { ScannerShell } from "@peaket/ds/ScannerShell";
import { useEffect, useMemo } from "react";
import { InvitationDesk } from "../../features/invitation";
import { InvitationsBody } from "../../pages/invitations";
import type { BoxOfficeInfo, PaperTicket, ScannerInvitation } from "../../shared/api/client";
import { PreviewSwitcher, usePreviewState } from "./preview";
import { PreviewStrip } from "./PreviewStrip";

export const INVITATION_STATES = ["매표 담당", "현장 책임자", "초대권 없음", "오프라인"] as const;

const HOUR_MS = 3_600_000;
const office: BoxOfficeInfo = { eventId: "preview", status: "DISABLED", eventTitle: "LUMEN 콘서트 2026 서울", opensAt: new Date().toISOString(), closesAt: new Date(Date.now() + 2 * HOUR_MS).toISOString(), maxSeatsPerSale: 4, unsettledCount: 0 };
const GUESTS: ScannerInvitation[] = [
  { invitationId: "inv-1", recipientMasked: "한*다", recipientPhoneLast4: "1234", seatLabel: "R구역 1열 1번", tierName: "R석", ready: true },
  { invitationId: "inv-2", recipientMasked: "한*늘", seatLabel: "R구역 1열 2번", tierName: "R석", ready: true, printedAt: new Date().toISOString() },
  { invitationId: "inv-3", recipientMasked: "이*", recipientPhoneLast4: "0909", seatLabel: "S구역 4열 11번", tierName: "S석", ready: false },
];

function previewDesk(isEmpty: boolean): InvitationDesk {
  let items = isEmpty ? [] : GUESTS;
  const change = (invitationId: string, patch: Partial<ScannerInvitation>): ScannerInvitation => {
    items = items.map((i) => (i.invitationId === invitationId ? { ...i, ...patch } : i));
    return items.find((i) => i.invitationId === invitationId)!;
  };
  const papers = ({ invitationId, seatLabel, tierName }: ScannerInvitation): PaperTicket[] => [{ ticketId: invitationId, seatLabel, tierName, price: 0, gateZone: "동문", qr: "PREVIEW".padEnd(170, "0") }];
  return new InvitationDesk({
    eventId: "preview",
    endIfRefused: () => false,
    api: {
      boxOffice: async () => office,
      invitations: async () => items,
      invitationTickets: async (id) => papers(change(id, {})),
      confirmInvitationPrint: async (id) => change(id, { printedAt: new Date().toISOString() }),
      reissueInvitation: async (id) => papers(change(id, { printedAt: undefined })),
    },
  });
}

export function InvitationsPreview() {
  const { state } = usePreviewState(INVITATION_STATES, "매표 담당");
  const desk = useMemo(() => previewDesk(state === "초대권 없음"), [state]);
  const isLead = state === "현장 책임자";
  const online = state !== "오프라인";
  useEffect(() => void desk.refresh(), [desk]);
  return (
    <>
      <ScannerShell strip={<PreviewStrip asStaff={!isLead} online={online} queue={0} hidePlacement {...(isLead ? {} : { roleLabel: "매표 담당" })} />} mainClassName="col" mainStyle={{ padding: "12px 16px 16px", gap: 12 }}>
        <InvitationsBody desk={desk} isLead={isLead} online={online} />
      </ScannerShell>
      <PreviewSwitcher states={INVITATION_STATES} current={state} />
    </>
  );
}
