// 초대권 본문: 찾기, 목록, 표 뽑기. 이름은 서버가 가려서 준 값만 보인다.
import { useState, useSyncExternalStore } from "react";
import { PrintDialog } from "../../../features/box-office";
import { foundInvitations, type InvitationDesk, invitationStatusOf } from "../../../features/invitation";
import type { ScannerInvitation } from "../../../shared/api/client";
import { ReissueInvitationDialog } from "./ReissueInvitationDialog";

export interface InvitationsBodyProps {
  desk: InvitationDesk;
  /** 현장 책임자인가. 이미 준 표는 책임자만 다시 뽑는다 */
  isLead: boolean;
  online: boolean;
}

export function InvitationsBody({ desk, isLead, online }: InvitationsBodyProps) {
  const view = useSyncExternalStore(desk.subscribe, desk.snapshot);
  const [words, setWords] = useState("");
  const [reissuing, setReissuing] = useState<ScannerInvitation>();
  const { office, printing, notice } = view;
  const isLocked = !online || view.isSending;
  const found = foundInvitations(view.items, words);

  return (
    <>
      <div className="row between wrap" style={{ gap: 8 }}>
        <h1 className="t-xl">초대권</h1>
        <button className="btn btn-outline" type="button" disabled={isLocked} style={{ height: 44 }} onClick={() => void desk.refresh()}>
          <i className="ic ic-refresh" aria-hidden="true" />
          새로 고침
        </button>
      </div>
      {online ? null : (
        <p className="banner banner-offline fw-b" role="status">
          연결이 끊겼습니다. 다시 연결되면 표를 뽑을 수 있습니다
        </p>
      )}
      {notice ? (
        <p className={`banner banner-${notice.tone} fw-b`} role={notice.tone === "success" ? "status" : "alert"}>
          {notice.text}
        </p>
      ) : null}
      {view.state === "loading" ? <p role="status">초대권을 불러오는 중입니다</p> : null}
      {view.state === "failed" ? <p role="alert">초대권을 불러오지 못했습니다. 연결을 확인하고 [새로 고침]을 눌러 주세요.</p> : null}
      {view.state === "ready" ? (
        <>
          <p className="t-md">손님께 이름을 묻고, 좌석이나 전화번호 뒤 네 자리로 확인한 뒤 표를 드려 주세요.</p>
          <div className="field">
            <label className="label" htmlFor="inv-words">
              좌석이나 전화번호 뒤 네 자리로 찾기
            </label>
            <input className="input" id="inv-words" autoComplete="off" value={words} onChange={(e) => setWords(e.target.value)} />
          </div>
          {found.length === 0 ? <p className="t-md">{view.items.length === 0 ? "이 회차에는 초대권이 없습니다." : "맞는 초대권이 없습니다."}</p> : null}
          <ul className="col" style={{ gap: 8 }} aria-label="초대권 목록">
            {found.map((i) => (
              <InvitationRow key={i.invitationId} invitation={i} isLead={isLead} isLocked={isLocked} onPrint={() => void desk.print(i.invitationId)} onReissue={() => setReissuing(i)} />
            ))}
          </ul>
        </>
      ) : null}
      {reissuing ? (
        <ReissueInvitationDialog
          seatLabel={reissuing.seatLabel}
          isLocked={isLocked}
          onClose={() => setReissuing(undefined)}
          onSubmit={(reason) => {
            setReissuing(undefined);
            void desk.reissue(reissuing.invitationId, reason);
          }}
        />
      ) : null}
      {office && printing ? (
        <PrintDialog key={printing.tickets[0]?.qr} office={office} isInvitation tickets={printing.tickets} isLocked={isLocked} onPrinted={() => void desk.confirmPrinted()} onClose={desk.closePrinting} />
      ) : null}
    </>
  );
}

interface InvitationRowProps {
  invitation: ScannerInvitation;
  isLead: boolean;
  isLocked: boolean;
  onPrint(): void;
  onReissue(): void;
}

function InvitationRow({ invitation, isLead, isLocked, onPrint, onReissue }: InvitationRowProps) {
  const { recipientMasked, recipientPhoneLast4, seatLabel, tierName, ready, printedAt } = invitation;
  const status = invitationStatusOf(invitation);
  return (
    <li className="card row between wrap" style={{ gap: 10, padding: "10px 14px" }}>
      <div className="col" style={{ gap: 4 }}>
        <span className="row wrap" style={{ gap: 8 }}>
          <span className="fw-b">{recipientMasked}</span>
          {recipientPhoneLast4 ? <span className="num">{recipientPhoneLast4}</span> : null}
          <span className={`badge badge-${status.tone}`}>{status.label}</span>
        </span>
        <span className="t-md">
          {seatLabel} · {tierName}
        </span>
      </div>
      {ready && printedAt === undefined ? (
        <button className="btn btn-primary btn-lg" type="button" disabled={isLocked} aria-label={`${seatLabel} 표 뽑기`} onClick={onPrint}>
          표 뽑기
        </button>
      ) : null}
      {printedAt !== undefined && isLead ? (
        <button className="btn btn-outline btn-lg" type="button" disabled={isLocked} aria-label={`${seatLabel} 표 다시 뽑기`} onClick={onReissue}>
          다시 뽑기
        </button>
      ) : null}
      {printedAt !== undefined && !isLead ? <span className="t-sm">다시 뽑기는 현장 책임자에게 말해 주세요</span> : null}
    </li>
  );
}
