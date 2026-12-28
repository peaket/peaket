// 명령의 매개변수 줄. 회차 이름을 그리는 부품은 쓰는 화면이 넘긴다(entities는 features를 가져오지 않는다).
import { Fragment, type ReactNode } from 'react';
import type { ParamRow } from '../model/params';

/** <dl> 안에 넣는 줄들 */
export function CommandParams({ rows, renderEvent }: { rows: readonly ParamRow[]; renderEvent(eventId: string): ReactNode }) {
  return rows.map(({ label, value, eventIds }) => (
    <Fragment key={label}>
      <dt>{label}</dt>
      <dd>
        {eventIds
          ? eventIds.map((id, i) => (
              <Fragment key={id}>
                {i > 0 ? ', ' : ''}
                {renderEvent(id)}
              </Fragment>
            ))
          : value}
      </dd>
    </Fragment>
  ));
}
