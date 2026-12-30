// SCR-032 ⑥ 반기 제공 현황(FR-034, control-tower §9): 기관과 자료 종류마다 몇 건을 제공했는지 보고 표로 내려받는다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { halfYearChoices, PROVISION_KINDS, provisionCsv, provisionStatisticsQuery, subjectsText } from '../../model/provision-statistics';

function saveCsv(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function HalfYearCounts({ nowMs }: { nowMs: number }) {
  const choices = halfYearChoices(nowMs);
  const [halfYear, setHalfYear] = useState(choices[1]!.value);
  const read = useQuery(provisionStatisticsQuery(halfYear));
  const items = read.data?.items ?? [];
  return (
      <div className="widget-body col" style={{ gap: 10 }}>
        <p className="t-sm muted">기관에 실제로 제출한 요청을 제출한 날로 셉니다. 반기가 끝나면 30일 안에 과학기술정보통신부에 보고하고, 통신이용자정보는 요청한 기관이 속한 중앙행정기관에도 알립니다.</p>
        <div className="row wrap" style={{ gap: 8, alignItems: 'end' }}>
          <label className="field">
            <span className="label">반기</span>
            <select className="input" value={halfYear} onChange={(e) => setHalfYear(e.target.value)}>
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-outline" type="button" disabled={items.length === 0} onClick={() => (read.data ? saveCsv(`peaket-provision-${halfYear}.csv`, provisionCsv(read.data)) : undefined)}>
            표 내려받기
          </button>
        </div>
        {read.isPending ? (
          <p className="t-sm muted" role="status">
            제공 현황을 불러오는 중…
          </p>
        ) : null}
        {read.isLoadingError ? (
          <div className="banner banner-warning" role="alert">
            <div className="banner-body">제공 현황을 읽지 못했습니다</div>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
              다시 시도
            </button>
          </div>
        ) : null}
        {read.data && items.length === 0 ? <p className="t-sm muted">이 반기에 기관에 제출한 자료가 없습니다.</p> : null}
        {items.length > 0 ? (
          <div className="table-wrap table-scroll">
            <table className="table dense">
              <caption className="sr-only">자료 종류와 기관마다 제공한 문서 수와 대상자 수</caption>
              <thead>
                <tr>
                  <th scope="col">자료 종류</th>
                  <th scope="col">기관</th>
                  <th scope="col" className="r">
                    제공한 문서
                  </th>
                  <th scope="col" className="r">
                    대상자
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={`${i.kind}-${i.agencyName}`}>
                    <td>{PROVISION_KINDS[i.kind] ?? '그 밖의 자료'}</td>
                    <td>{i.agencyName}</td>
                    <td className="r">{i.documents.toLocaleString('ko-KR')}</td>
                    <td className="r">{subjectsText(i.subjects)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
  );
}

/** 반년에 한 번 쓰는 표라 펼칠 때만 읽는다 */
export function ProvisionStatistics({ nowMs }: { nowMs: number }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <section className="widget" aria-labelledby="provision-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="provision-h">
          반기 제공 현황
        </h2>
        <button className="btn btn-ghost btn-sm actions" type="button" aria-expanded={isOpen} onClick={() => setOpen((v) => !v)}>
          {isOpen ? '현황 접기' : '현황 보기'}
        </button>
      </div>
      {isOpen ? <HalfYearCounts nowMs={nowMs} /> : null}
    </section>
  );
}
