'use client';
// 템플릿으로 시작(ADR-0066, ADR-0264 결정 1·17, d5 §6.5): 공개된 10종 카드에서 고르고 변형·목표 좌석 수를 정한다.
// 등록한 공연은 POST …/seatmap으로 서버가 만들고, 등록 전 초안은 같은 나누기 규칙으로 여기서 만든다(ADR-0607 결정 7). 이미 좌석이 있으면 409면 지우고 다시 만들지 묻는다.
import { useId, useState } from 'react';
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { asyncReadOf, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { sectionSeatsAt, templateAt } from '../model/template-target';
import { createSeatmapFromTemplate, getSeatmapTemplate, listSeatmapTemplates } from '../model/seatmap-api';
import { LiveDialog } from './LiveDialog';

interface Variant {
  key: string;
  label: string;
  kind: 'CHOICE' | 'NUMBER' | 'BOOLEAN';
  options?: string[];
  min?: number;
  max?: number;
  defaultValue?: unknown;
}
interface Summary {
  templateId: string;
  code: string;
  name: string;
  family: string;
  defaultCapacity: number;
  levelCount: number;
  sectionCount: number;
  summary: string;
  variants: Variant[];
  schematicUrl: string;
  version: number;
  /** 실제 공연장의 구역 구성을 따른 것이면 공연장 이름 */
  venueName?: string | null;
  capacityNote?: string | null;
}
interface Detail extends Summary {
  layout: unknown;
}

/** 공개된 템플릿은 모든 파트너에게 같다 */
const templatesQuery = queryOptions({
  queryKey: apiKey('/v1/partner/seatmap-templates'),
  queryFn: async () => (await listSeatmapTemplates()) as { items?: Summary[] } | undefined ?? {},
  select: ({ items }) => items ?? [],
  ...FRESHNESS.publicContent,
});

const valueOf = (v: Variant): string | number | boolean => {
  if (v.kind === 'BOOLEAN') return v.defaultValue === true;
  if (v.kind === 'NUMBER') return typeof v.defaultValue === 'number' ? v.defaultValue : (v.min ?? 0);
  return typeof v.defaultValue === 'string' ? v.defaultValue : (v.options?.[0] ?? '');
};

/** 카드가 많아 설정이 아래에 가려진다. 고르면 보이는 자리로 옮긴다 */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' });

interface TemplateGroupProps {
  title: string;
  note?: string;
  items: readonly Summary[];
  pickedId: string | undefined;
  onPick: (s: Summary) => void;
}
function TemplateGroup({ title, note, items, pickedId, onPick }: TemplateGroupProps) {
  const headId = useId();
  if (items.length === 0) return null;
  return (
    <section className="col" style={{ gap: 8 }} aria-labelledby={headId}>
      <h3 className="t-md fw-b" id={headId}>
        {title}
      </h3>
      {note ? <p className="t-xs muted">{note}</p> : null}
      <div className="grid gap-3 md:grid-cols-3" role="group" aria-labelledby={headId}>
        {items.map((s) => (
          <button key={s.templateId} className="card pad col" type="button" style={{ gap: 6, textAlign: 'left' }} aria-pressed={pickedId === s.templateId} onClick={() => onPick(s)}>
            <img src={new URL(s.schematicUrl).pathname} alt={`${s.name} 개략도`} loading="lazy" style={{ width: '100%', height: 130, objectFit: 'contain', background: '#f7f9fc', borderRadius: 6 }} />
            <span className="t-md fw-b">{s.name}</span>
            <span className="t-xs muted">{`${s.summary} · ${s.sectionCount}구역`}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** 목표를 바꾸면 구역마다 몇 석이 되는지 바로 보인다(d5 §6.5 '템플릿 설정') */
function SectionSeatsTable({ layout, target }: { layout: unknown; target: number }) {
  const rows = sectionSeatsAt(layout, target);
  if (!rows) return null;
  return (
    <div className="table-wrap table-scroll" role="region" aria-label="구역별 좌석 수" tabIndex={0} style={{ maxHeight: 220, overflowY: 'auto' }}>
      <table className="table dense">
        <thead>
          <tr>
            <th scope="col">구역</th>
            <th scope="col">등급</th>
            <th scope="col" className="r">
              좌석 수
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.sectionId}>
              <td>{r.name}</td>
              <td>{r.tier ?? '—'}</td>
              <td className="r">{r.seats.toLocaleString('ko-KR')}석</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TemplatePicker({ productionId, onClose, onCreated }: { productionId: string | null; onClose: () => void; onCreated: (layout: unknown, etag: string | null, templateName: string) => void }) {
  const templates = asyncReadOf(useQuery(templatesQuery));
  const [detail, setDetail] = useState<Detail | null>(null);
  const [variant, setVariant] = useState<Record<string, unknown>>({});
  const [target, setTarget] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const pick = async (s: Summary) => {
    setBusy(true);
    setMessage(null);
    setConfirmReplace(false);
    try {
      const d = (await getSeatmapTemplate(s.templateId)) as Detail;
      setDetail(d);
      setTarget(d.defaultCapacity);
      setVariant(Object.fromEntries(d.variants.map((v) => [v.key, valueOf(v)])));
    } catch {
      setMessage('템플릿을 불러오지 못했습니다. 다시 골라 주세요');
    } finally {
      setBusy(false);
    }
  };

  const create = async (replace = false) => {
    if (!detail) return;
    setBusy(true);
    setMessage(null);
    try {
      if (productionId === null) {
        const layout = templateAt(detail.layout, target);
        if (!layout) return setMessage('목표 좌석 수를 확인해 주세요');
        onCreated(layout, null, detail.name);
        return onClose();
      }
      const r = await createSeatmapFromTemplate(productionId, { templateId: detail.templateId, targetCapacity: target, variant, replace });
      onCreated(r.layout, r.etag, detail.name);
      onClose();
    } catch (e) {
      const err = e as { status?: number; type?: string };
      if (err.status === 409 && String(err.type).includes('seatmap-replace-required') && !replace) setConfirmReplace(true);
      else if (err.status === 404) setMessage('템플릿 또는 공연을 찾을 수 없습니다');
      else if (err.status === 403) setMessage('판매 승인을 받은 공연의 좌석맵은 파트너 관리자만 만들 수 있습니다');
      else if (err.status === 422) setMessage('변형이나 목표 좌석 수를 확인해 주세요');
      else if (err.status === 409) setMessage('판매가 시작되어 좌석맵을 바꿀 수 없습니다');
      else setMessage('템플릿에서 만들지 못했습니다. 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  };

  return (
    <LiveDialog id="template-picker" title="템플릿으로 시작" onClose={onClose} maxWidth={880}>
      <div className="col" style={{ gap: 12 }}>
        {templates.status === 'loading' ? (
          <LoadingCard label="템플릿을 불러오는 중입니다" />
        ) : templates.status === 'error' ? (
          <ErrorCard title="템플릿을 불러오지 못했습니다" error={templates.error} onRetry={templates.reload} fallback="잠시 뒤 다시 불러와 주세요." />
        ) : templates.data.length === 0 ? (
          <p className="t-sm muted" role="status">
            지금 쓸 수 있는 템플릿이 없습니다
          </p>
        ) : (
          <>
            <TemplateGroup title="실제 공연장" note="공연장의 구역 이름을 따라 그렸습니다. 도면이 아니므로 공연장에서 받은 배치도와 대조해 고치세요." items={templates.data.filter((s) => s.venueName)} pickedId={detail?.templateId} onPick={(s) => void pick(s)} />
            <TemplateGroup title="흔한 모양" items={templates.data.filter((s) => !s.venueName)} pickedId={detail?.templateId} onPick={(s) => void pick(s)} />
          </>
        )}

        {detail ? (
          <section key={detail.templateId} ref={reveal} className="card-flat col" style={{ gap: 10 }} aria-label="템플릿 설정">
            <h3 className="t-md fw-b">{detail.name}</h3>
            {detail.capacityNote ? <p className="t-sm muted">{detail.capacityNote}</p> : null}
            <div className="field" style={{ gap: 4 }}>
              <label className="label" htmlFor="tpl-capacity">
                목표 좌석 수
              </label>
              <input id="tpl-capacity" className="input input-sm" type="number" min={detail.sectionCount} value={target} onChange={(e) => setTarget(Number(e.target.value))} />
              <p className="t-xs muted">구역 비율대로 나눕니다. 구역마다 최소 1석입니다.</p>
            </div>
            <SectionSeatsTable layout={detail.layout} target={target} />
            {detail.variants.map((v) => (
              <div className="field" key={v.key} style={{ gap: 4 }}>
                <label className="label" htmlFor={`tpl-${v.key}`}>
                  {v.label}
                </label>
                {v.kind === 'BOOLEAN' ? (
                  <label className="check-row t-sm">
                    <input id={`tpl-${v.key}`} type="checkbox" checked={variant[v.key] === true} onChange={(e) => setVariant((x) => ({ ...x, [v.key]: e.target.checked }))} />
                    사용
                  </label>
                ) : v.kind === 'NUMBER' ? (
                  <input id={`tpl-${v.key}`} className="input input-sm" type="number" min={v.min} max={v.max} value={Number(variant[v.key] ?? 0)} onChange={(e) => setVariant((x) => ({ ...x, [v.key]: Number(e.target.value) }))} />
                ) : (
                  <select id={`tpl-${v.key}`} className="input input-sm" value={String(variant[v.key] ?? '')} onChange={(e) => setVariant((x) => ({ ...x, [v.key]: e.target.value }))}>
                    {(v.options ?? []).map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
            {confirmReplace ? (
              <div className="banner banner-warning" role="alert">
                <div className="banner-body">이미 좌석이 있는 배치본입니다. 지금 좌석을 지우고 템플릿으로 다시 만들까요?</div>
                <button className="btn btn-danger btn-sm" type="button" disabled={busy} onClick={() => void create(true)}>
                  지우고 만들기
                </button>
              </div>
            ) : null}
            {message ? (
              <p className="error-msg" role="alert">
                {message}
              </p>
            ) : null}
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-primary btn-sm" type="button" disabled={busy || target < detail.sectionCount} onClick={() => void create(false)}>
                이 템플릿으로 만들기
              </button>
              <button className="btn btn-text btn-sm" type="button" onClick={onClose}>
                취소
              </button>
            </div>
          </section>
        ) : null}
      </div>
    </LiveDialog>
  );
}
