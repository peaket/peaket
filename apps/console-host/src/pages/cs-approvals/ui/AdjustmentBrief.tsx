// SCR-046 정산 조정 요청이 근거로 삼는 정산서의 상태와 금액 항목(F-06-3 S3). blockedWhy가 있으면 [조정 요청]이 이 글을 까닭으로 가리킨다.
import { statementStatusLabel, type SettlementBrief } from '../model/live';

const won = (v: number): string => `${v.toLocaleString('ko-KR')}원`;

export interface AdjustmentBriefProps {
  brief: SettlementBrief;
  blockedWhy: string | null;
  whyId: string;
}

export function AdjustmentBrief({ brief, blockedWhy, whyId }: AdjustmentBriefProps) {
  return (
    <>
      <p className="t-sm">
        정산서 상태 <span className="badge">{statementStatusLabel(brief.status)}</span>
      </p>
      <table className="table dense">
        <caption className="sr-only">정산서의 금액 항목</caption>
        <tbody>
          <tr>
            <th scope="row">판매 대금</th>
            <td>{won(brief.grossAmount)}</td>
          </tr>
          <tr>
            <th scope="row">환급</th>
            <td>{won(brief.refundAmount)}</td>
          </tr>
          <tr>
            <th scope="row">중개수수료</th>
            <td>{won(brief.commissionAmount)}</td>
          </tr>
          <tr>
            <th scope="row">수수료 부가세</th>
            <td>{won(brief.commissionVat)}</td>
          </tr>
          <tr>
            <th scope="row">상계</th>
            <td>{won(brief.offsetAmount)}</td>
          </tr>
          <tr>
            <th scope="row">지급액</th>
            <td>{won(brief.payoutAmount)}</td>
          </tr>
        </tbody>
      </table>
      {blockedWhy !== null ? (
        <p id={whyId} className="t-sm tx-danger">
          {blockedWhy}
        </p>
      ) : null}
    </>
  );
}
