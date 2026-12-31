// 매표소의 지금 상태와 열기·닫기(현장 책임자만). 열지 못하면 무엇이 남았는지 보인다(docs/features/box-office.md §2.1)
import { BLOCKER_TEXT, OFFICE_STATUS } from "../../../features/box-office";
import type { BoxOfficeInfo } from "../../../shared/api/client";
import { kstDateTime, kstTime } from "../../../shared/lib/time";
import { StatusBadge } from "./StatusBadge";

export interface OfficeCardProps {
  office: BoxOfficeInfo;
  isLead: boolean;
  isLocked: boolean;
  onOpen(): void;
  onClose(): void;
}

export function OfficeCard({ office, isLead, isLocked, onOpen, onClose }: OfficeCardProps) {
  const { status, blockers = [], unsettledCount } = office;
  // 닫은 매표소도 다시 열 수 있다. 연기된 회차는 저절로 닫히고 바뀐 날짜에 다시 연다
  const isOpenable = status === "READY" || status === "CLOSED";
  return (
    <section className="card col" style={{ padding: 16, gap: 10 }} aria-labelledby="bx-office">
      <div className="row between wrap" style={{ gap: 8 }}>
        <h2 className="t-lg" id="bx-office">
          {office.eventTitle ?? "이 회차"}
        </h2>
        <StatusBadge {...OFFICE_STATUS[status]} />
      </div>
      <p className="t-sm num">
        {isOpenable ? `${kstDateTime(office.opensAt)}부터 열 수 있고, 공연이 시작되는 ${kstDateTime(office.closesAt)}까지 팝니다` : `공연이 시작되는 ${kstTime(office.closesAt)}까지 팝니다`}
      </p>
      {status === "DISABLED" ? <p className="t-md">파트너가 이 회차의 매표소 판매를 켜지 않았습니다.</p> : null}
      {isOpenable && blockers.length > 0 ? (
        <div className="col" style={{ gap: 6 }}>
          <p className="t-md fw-b">{status === "CLOSED" ? "지금은 다시 열 수 없습니다" : "아직 열 수 없습니다"}</p>
          <ul className="col t-md" style={{ gap: 4, paddingLeft: 18, listStyle: "disc" }}>
            {blockers.map((b) => (
              <li key={b}>{BLOCKER_TEXT[b]}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {isOpenable && isLead ? (
        <button className="btn btn-primary btn-lg btn-block" type="button" disabled={isLocked || blockers.length > 0} onClick={onOpen}>
          {status === "CLOSED" ? "매표소 다시 열기" : "매표소 열기"}
        </button>
      ) : null}
      {status === "READY" && !isLead ? <p className="t-md">현장 책임자가 매표소를 열면 좌석을 팔 수 있습니다.</p> : null}
      {status === "CLOSED" && !isLead ? <p className="t-md">매표소를 닫았습니다. 다시 팔려면 현장 책임자에게 말해 주세요.</p> : null}
      {status === "OPEN" && isLead ? (
        <>
          <button className="btn btn-outline btn-lg btn-block" type="button" disabled={isLocked || unsettledCount > 0} aria-describedby="bx-close-why" onClick={onClose}>
            매표소 닫기
          </button>
          <p className="t-sm" id="bx-close-why">
            {unsettledCount > 0 ? `끝나지 않은 판매가 ${unsettledCount}건 있어 닫을 수 없습니다.` : "닫으면 새 좌석을 팔 수 없습니다. 판 표의 취소와 다시 뽑기는 할 수 있습니다."}
          </p>
        </>
      ) : null}
    </section>
  );
}
