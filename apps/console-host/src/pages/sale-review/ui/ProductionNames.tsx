// SCR-048 이 공연의 다른 이름. 파트너가 등록 때 적은 것도 승인과 상관없이 고칠 수 있다(putOpsProductionAliases).
import { useState } from 'react';
import type { SaleReviewDetail } from '../model/sale-review';
import { PRODUCTION_ALIAS_MAX } from '../model/search-names';
import { ops, type ReviewDesk } from '../model/use-review-desk';
import { AliasDialog } from './AliasDialog';

export function ProductionNames({ detail, desk }: { detail: SaleReviewDetail; desk: ReviewDesk }) {
  const [isOpen, setOpen] = useState(false);
  const { version, aliases } = detail;
  if (version === null) return null;
  return (
    <div className="card-flat pad row between wrap" style={{ gap: 8 }}>
      <span className="t-sm">
        공연의 다른 이름: {aliases.length > 0 ? aliases.join(', ') : '없음'}
      </span>
      {desk.write ? (
        <button className="btn btn-outline btn-sm" type="button" disabled={desk.busy} onClick={() => setOpen(true)}>
          다른 이름 고치기
        </button>
      ) : null}
      {isOpen ? (
        <AliasDialog
          name={detail.title}
          aliases={aliases}
          max={PRODUCTION_ALIAS_MAX}
          onSave={async (next, reason) => {
            const { putOpsProductionAliases } = await ops();
            await putOpsProductionAliases(detail.productionId, { aliases: next, reason }, { headers: { 'If-Match': `"${version}"` } });
          }}
          onSaved={() => {
            setOpen(false);
            desk.setNotice({ tone: 'ok', text: '공연의 다른 이름을 고쳤습니다. 검색에 곧 반영됩니다.' });
            void desk.load();
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
