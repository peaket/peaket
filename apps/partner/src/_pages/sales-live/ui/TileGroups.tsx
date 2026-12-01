// SCR-026 숫자 타일(CMP-032)과 첫 집계 스켈레톤. 미리보기·실시간이 같은 부품을 값만 바꿔 쓴다.
// 갱신 늦음이면 타일 값은 마지막 값 그대로 두고 상태 줄만 '갱신 멈춤 · {asOf} 값'으로 바꾼다(d5 §6.9).
import type { ReactNode } from 'react';
import { Skeleton, SkeletonGroup } from '@peaket/ds/Skeleton';
import { StatTile } from '@peaket/ds/StatTile';
import type { Tile } from '../model/live';

const PROVISIONAL = <span className="badge badge-outline">잠정</span>;

/** 휴대폰은 예상 매진 시각의 ' KST'를 작게(보드 SCR-026-m) */
function TileValue({ value }: { value: string }): ReactNode {
  if (!value.endsWith(' KST')) return value;
  return (
    <>
      {value.slice(0, -4)}
      <span className="t-sm fw-b md:hidden"> KST</span>
      <span className="max-md:hidden"> KST</span>
    </>
  );
}

/** 갱신 늦음: 타일 값은 마지막 값 그대로 두고 '갱신 멈춤 · 20:22 KST 값'(휴대폰은 두 줄) */
function StaleText({ asOf }: { asOf: string }) {
  return (
    <span>
      갱신 멈춤<span className="max-md:hidden"> · </span>
      <br className="md:hidden" />
      {asOf} 값
    </span>
  );
}

function Tiles({ tiles, stale, asOf }: { tiles: readonly Tile[]; stale: boolean; asOf: string }) {
  return tiles.map((t) => (
    <StatTile
      key={t.label}
      label={t.label}
      value={<TileValue value={t.value} />}
      badge={PROVISIONAL}
      meta={t.meta}
      status={stale ? 'stale' : undefined}
      statusText={stale ? <StaleText asOf={asOf} /> : undefined}
    />
  ));
}

const GRID_4 = 'grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4 xl:hidden';
const GRID_6 = 'hidden xl:grid xl:grid-cols-6 xl:gap-3';

export function TileGroups({ tiles, tilesXl, stale, asOf }: { tiles: readonly Tile[]; tilesXl: readonly Tile[]; stale: boolean; asOf: string }) {
  return (
    <>
      <div className={GRID_4}>
        <Tiles tiles={tiles} stale={stale} asOf={asOf} />
      </div>
      <div className={GRID_6}>
        <Tiles tiles={tilesXl} stale={stale} asOf={asOf} />
      </div>
    </>
  );
}

function SkeletonTile() {
  return (
    <div className="stat">
      <Skeleton height={14} width="40%" />
      <Skeleton height={30} width="70%" />
      <Skeleton height={12} width="85%" />
    </div>
  );
}

/** 로딩(첫 집계): 타일 스켈레톤 */
export function TileSkeletons() {
  return (
    <>
      <SkeletonGroup label="첫 집계를 불러오는 중" className={GRID_4}>
        {[0, 1, 2, 3].map((i) => (
          <SkeletonTile key={i} />
        ))}
      </SkeletonGroup>
      <SkeletonGroup label="첫 집계를 불러오는 중" className={GRID_6}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <SkeletonTile key={i} />
        ))}
      </SkeletonGroup>
    </>
  );
}
