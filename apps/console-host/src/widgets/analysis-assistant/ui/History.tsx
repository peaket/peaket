// 내 지난 대화(d5 §7.2). 그때의 결과와 마감 단계를 그대로 보인다.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { kstDateTime } from '@/shared/lib/kst';
import { conversationQuery, conversationsQuery } from '../model/assistant-queries';
import { assistant } from '../model/assistant-store';

export function History() {
  const client = useQueryClient();
  const { data, isPending, refetch } = useQuery(conversationsQuery);
  if (isPending) return <p className="assistant-scroll t-sm" role="status">지난 대화를 불러오는 중입니다…</p>;
  if (!data) {
    return (
      <div className="assistant-scroll">
        <p className="t-sm" role="alert">지난 대화를 불러오지 못했습니다</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void refetch()}>다시 시도</button>
      </div>
    );
  }
  const open = async (conversationId: string) => {
    const { questions } = await client.fetchQuery(conversationQuery(conversationId));
    const [first] = questions;
    if (first) assistant.continueWith(first.eventId, conversationId);
  };
  return (
    <div className="assistant-scroll">
      <h3 className="t-md fw-b">지난 대화</h3>
      {data.length === 0 ? <p className="t-sm muted">아직 물은 것이 없습니다</p> : null}
      <ul className="assistant-list">
        {data.map((c) => (
          <li key={c.conversationId}>
            <button className="assistant-row" type="button" onClick={() => void open(c.conversationId)}>
              <span className="t-sm">{c.firstQuestion}</span>
              <span className="t-xs muted">{`${kstDateTime(c.lastAskedAt)} · 질문 ${c.questionCount}개`}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="t-xs muted">대화는 물은 날에서 90일 동안 남습니다</p>
    </div>
  );
}
