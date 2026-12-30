import { useT } from '@irdashies/i18n';
import type {
  PitStrategyConfig,
  StrategySnapshot,
  StrategyRow,
} from '../../../types/pitStrategy';
const blue = '#38bdf8',
  muted = '#b1c2d5',
  green = '#58e3bf',
  gold = '#ffcc77',
  white = '#f1f5f9';
const colors = ['#3a4d65', blue, '#19648a', '#253447'];

export function visibleRows(
  data: StrategySnapshot,
  relative: boolean,
  seconds: number
) {
  const { rows, player, time } = data;
  const focus = rows.findIndex((r) => r.idx === player);
  const pages = Math.max(1, Math.ceil(rows.length / 10));
  const page = Math.floor(Math.max(0, time) / seconds) % pages;
  const following = relative && focus >= 0;
  const start = following
    ? Math.max(0, Math.min(focus - 2, rows.length - 5))
    : page * 10;
  return {
    rows: rows.slice(start, start + (following ? 5 : 10)),
    start,
    pages,
    page,
    following,
  };
}

function Strip({
  row,
  total,
  width,
  known,
}: {
  row: StrategyRow;
  total: number;
  width: number;
  known: boolean;
}) {
  const now = Math.min(total, row.completed);
  const next =
    row.next === null ? total : Math.max(now, Math.min(total, row.next));
  const ends = [...row.stops.map((l) => Math.min(now, l)), now, next, total];
  const at = (lap: number) => (lap * width) / total;
  return (
    <g>
      {ends.map((end, i) => {
        const start = ends[i - 1] ?? 0;
        const n = end - start;
        if (n <= 0) return null;
        const w = at(n);
        const kind = i < row.stops.length ? 0 : i - row.stops.length + 1;
        const label =
          !known && i === 0
            ? '?'
            : kind === 2 &&
                row.next === null &&
                !row.cpsOnly &&
                row.effective === null
              ? '—'
              : n;
        return (
          <g key={i}>
            <rect
              x={at(start)}
              y={-10}
              width={Math.max(0.5, w - 1)}
              height={20}
              fill={colors[kind]}
            />
            {w >= String(label).length * 7 + 2 && (
              <text
                x={at(start) + w / 2}
                fontSize={13}
                fill={kind === 1 ? '#071726' : white}
              >
                {label}
              </text>
            )}
          </g>
        );
      })}
      {next < total && (
        <rect x={at(next) - 1} y={-12} width={3} height={24} fill={gold} />
      )}
      <rect x={at(now) - 0.5} y={-14} height={28} width={1} fill={white} />
    </g>
  );
}

export function StrategyView({
  data,
  mode = 'class',
  pageSeconds = 10,
}: Partial<PitStrategyConfig> & { data: StrategySnapshot }) {
  const t = useT('widgets/pitstrategy');
  const labels = [t('completed'), t('stint'), t('remaining'), t('future')];
  const { rows, start, page, pages, following } = visibleRows(
    data,
    mode === 'relative',
    Number.isFinite(pageSeconds) ? Math.max(2, pageSeconds) : 10
  );
  if (data.seeking || !rows.length) return null;
  const width = following ? 640 : 1022;
  const left = following ? 136 : 150;
  const bar = following ? 300 : 600;
  const x = left + bar;
  const y = following ? 28 : 52;
  const h = y + (following ? 150 : 328);
  const total = data.total || Math.max(1, ...data.rows.map((r) => r.completed));
  const lap = Math.min(total, Math.max(...data.rows.map((r) => r.completed)));
  const now = left + (bar * lap) / total;
  const status = !data.historyKnown
    ? t('partial')
    : pages > 1 && !following
      ? t('page', { page: page + 1, pages })
      : '';
  return (
    <svg
      role="img"
      aria-label={t('aria')}
      viewBox={'0 0 ' + width + ' ' + h}
      width="100%"
      style={{
        display: 'block',
        maxWidth: width,
        fontFamily: 'Arial, sans-serif',
        fontVariantNumeric: 'tabular-nums',
        fontWeight: 600,
      }}
      fontSize={14}
      fill={white}
      textAnchor="middle"
      dominantBaseline="central"
    >
      <rect width={width} height={h} fill="#0b101a" fillOpacity={0.94} />
      <text x={12} y={14} textAnchor="start">
        {t('title')}
      </text>
      <text x={following ? 188 : width - 70} y={14}>
        {t('laps', { lap, total: data.total || '—' })}
      </text>
      <text
        x={following ? 343 : width / 2}
        y={14}
        fontSize={12}
        fill={data.historyKnown ? blue : gold}
      >
        {status}
      </text>
      {!following && (
        <g fontSize={12} fill={muted}>
          <rect y={30} width={width} height={22} fill="#1b2534" />
          <text x={12} y={41} textAnchor="start">
            {t('driver')}
          </text>
          <text x={180} y={14}>
            {data.className.slice(0, 10)}
          </text>
          {pages > 1 && (
            <text x={370} y={14}>
              {t('range', {
                first: start + 1,
                last: start + rows.length,
                fieldSize: data.rows.length,
              })}
            </text>
          )}
          {Array.from({ length: 7 }, (_, i) => i).map(
            (i) =>
              Math.abs(i * 100 + left - now) > 32 && (
                <text key={i} x={left + i * 100} y={41}>
                  {Math.round((i * total) / 6)}
                </text>
              )
          )}
          <text x={now} y={41} fill={blue}>
            {t('now')}
          </text>
        </g>
      )}
      <g
        fill={muted}
        fontSize={12}
        transform={'translate(' + x + ' ' + (following ? 14 : 41) + ')'}
      >
        <text x={following ? 31 : 60}>{t('cps')}</text>
        <text x={following ? 91 : 134}>{t('next')}</text>
        <text x={following ? 164 : 220}>
          {following ? t('eff') : t('effective')}
        </text>
      </g>
      {rows.map((row, i) => {
        const me = row.idx === data.player;
        const eff = row.effective;
        const change = eff === null ? 0 : row.position - eff;
        const name = row.name.trim().split(/\s+/).at(-1) ?? '';
        const limit = following ? 10 : 12;
        return (
          <g key={row.idx} transform={'translate(0 ' + (y + i * 30 + 15) + ')'}>
            <rect
              y={-15}
              width={width}
              height={30}
              fill={me ? '#143852' : i % 2 ? '#101723' : '#1b2636'}
              fillOpacity={0.95}
            />
            <g fill={me ? blue : white} fontSize={15}>
              <text x={21}>{row.position}</text>
              <text x={42} textAnchor="start">
                {me && following
                  ? t('you')
                  : name.length > limit
                    ? name.slice(0, limit - 1) + '…'
                    : name}
              </text>
            </g>
            <g transform={'translate(' + left + ' 0)'}>
              <Strip
                row={row}
                width={bar}
                total={total}
                known={data.historyKnown}
              />
            </g>
            <text
              x={x + (following ? 31 : 60)}
              fill={
                data.historyKnown && row.stops.length >= data.required
                  ? green
                  : white
              }
            >
              {data.required
                ? (data.historyKnown ? row.stops.length : '?') +
                  '/' +
                  data.required
                : '—'}
            </text>
            <text
              x={x + (following ? 91 : 134)}
              fill={row.next !== null || row.cpsOnly ? gold : muted}
            >
              {row.cpsOnly
                ? t('cps')
                : row.next === null
                  ? '—'
                  : '~' + row.next}
            </text>
            <text
              x={x + (following ? 164 : 220)}
              fill={change > 0 ? green : change < 0 ? '#ff977a' : white}
            >
              {eff === null
                ? '—'
                : t('position', { eff }) +
                  (change > 0 ? ' ↑' : change < 0 ? ' ↓' : '')}
            </text>
          </g>
        );
      })}
      {!following && (
        <g transform="translate(150 366)" fontSize={13} fill={muted}>
          {labels.map((label, i) => (
            <g key={label} transform={'translate(' + i * 143 + ' 0)'}>
              <rect y={-6} width={16} height={12} fill={colors[i]} />
              <text x={22} textAnchor="start">
                {label}
              </text>
            </g>
          ))}
          <rect x={575} y={-7} width={3} height={14} fill={gold} />
          <text x={588} textAnchor="start">
            {t('stop')}
          </text>
        </g>
      )}
    </svg>
  );
}
