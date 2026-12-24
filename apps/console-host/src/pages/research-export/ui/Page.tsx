// 연구 리플레이(LCH-330, SCR-069 연구 원천으로 들어가는 길). 연구 내보내기를 만들고, 그 파일을 여는 리플레이 새 탭 링크를 준다.
// 정본: docs/features/forensic-replay.md §6.1~§6.3·§6.5·§6.8. 파일은 리플레이 탭이 메모리로만 받으므로 이 화면에는 내려받기가 없다.
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useHost } from '@/features/preview-host';
import { ensureConsoleApi } from '@/shared/api';
import { researchReplayHref } from '@/shared/config/origins';
import { REASON_MAX, WINDOW_MAX_MINUTES, canExport, exportBodyOf, exportProblem, type ExportForm } from '../model/research-export';

interface Created {
  eventId: string;
  exportId: string;
}

export function Page() {
  const { session } = useHost();
  const [params] = useSearchParams();
  const [form, setForm] = useState<ExportForm>({ eventId: params.get('event') ?? '', fromMinute: '0', toMinute: String(WINDOW_MAX_MINUTES), reason: '' });
  const [message, setMessage] = useState('');
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const set = (key: keyof ExportForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // 메뉴와 이 확인은 화면 장치다. 서버가 요청마다 지정을 다시 본다
  if (denied || !canExport(session.role, session.designations)) {
    return (
      <section className="state" role="alert">
        <h1 className="t-lg">이 화면을 볼 권한이 없습니다</h1>
        <p className="t-sm muted">연구 원천은 가명정보 취급자 지정이 있어야 엽니다</p>
        <Link className="btn btn-outline" to="/dashboard">대시보드로 가기</Link>
      </section>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setCreated(null);
    const checked = exportBodyOf(form);
    if (!checked.ok) {
      setMessage(checked.message);
      return;
    }
    if (!ensureConsoleApi()) {
      setMessage('관제 API 주소가 설정되지 않았습니다');
      return;
    }
    setMessage('');
    setBusy(true);
    try {
      const { createOpsResearchExport } = await import('@peaket/api-client/endpoints/ops');
      const { data } = await createOpsResearchExport(checked.body);
      if (!data.exportId) throw new Error('응답에 내보내기 ID가 없다');
      setCreated({ eventId: checked.body.eventId, exportId: data.exportId });
    } catch (err) {
      const problem = exportProblem(err);
      setDenied(problem.denied);
      setMessage(problem.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <h1>연구 리플레이</h1>
      </div>
      <p className="t-sm muted">지난 회차의 가명 기록을 다시 봅니다. 결과는 다음 회차 봇 판정 규칙 개선에만 쓰고, 개인에게 조치하는 데 쓰지 않습니다.</p>
      {message ? <p className="banner banner-warning" role="alert">{message}</p> : null}
      <form className="widget col" style={{ gap: 12, padding: 16, maxWidth: 640 }} noValidate onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span className="label">회차 ID (필수)</span>
          <input className="input" value={form.eventId} onChange={set('eventId')} autoComplete="off" />
        </label>
        <div className="row wrap" style={{ gap: 12 }}>
          <label className="field">
            <span className="label">시작 (판매 시작 뒤 분)</span>
            <input className="input" inputMode="numeric" value={form.fromMinute} onChange={set('fromMinute')} />
          </label>
          <label className="field">
            <span className="label">끝 (판매 시작 뒤 분, {WINDOW_MAX_MINUTES}까지)</span>
            <input className="input" inputMode="numeric" value={form.toMinute} onChange={set('toMinute')} />
          </label>
        </div>
        <label className="field">
          <span className="label">사유 (필수)</span>
          <textarea className="textarea" maxLength={REASON_MAX} value={form.reason} onChange={set('reason')} />
        </label>
        <div>
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? '만드는 중…' : '연구 내보내기 만들기'}</button>
        </div>
      </form>
      {created ? (
        <div className="banner banner-info" role="status">
          <div className="banner-body col" style={{ gap: 8 }}>
            <span>내보내기를 요청했습니다. 파일을 만드는 동안 리플레이를 열면 아직 만드는 중이라고 나옵니다. 잠시 뒤 새로 고침해 주세요.</span>
            <a className="btn btn-secondary btn-sm" href={researchReplayHref(created.eventId, created.exportId)} target="_blank" rel="noopener">리플레이 열기 ↗</a>
          </div>
        </div>
      ) : null}
    </div>
  );
}
