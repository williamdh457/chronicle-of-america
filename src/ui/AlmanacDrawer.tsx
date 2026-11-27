import React, { useMemo, useRef, useState } from 'react';
import { X, Compass, ArrowUpRight, Database, TrendingUp, Building2, ScrollText } from 'lucide-react';
import type {
  CityRecord,
  Lang,
  MacroYearPoint,
  MicroMapId,
  SourceCitation,
  TurningPointDef,
} from '../core/contracts';
import { formatMiles, formatPopulation, t } from '../i18n/translations';
import { getCityRoleAtYear, interpolateCityPopulation } from '../data/usCitiesData';

export type AlmanacTabId = 'charts' | 'city' | 'chronicle';

export interface AlmanacDrawerProps {
  lang: Lang;
  year: number;
  activeTab: AlmanacTabId;
  macroSeries: MacroYearPoint[];
  currentMacroPoint: MacroYearPoint | null;
  cities: CityRecord[];
  selectedCityId: string | null;
  turningPoints: TurningPointDef[];
  sources: SourceCitation[];
  onChangeTab: (tab: AlmanacTabId) => void;
  onScrubYear: (year: number) => void;
  onSelectCity: (cityId: string) => void;
  onEnterDiorama: (mapId: MicroMapId) => void;
  onJumpTurningPoint: (tp: TurningPointDef) => void;
  onClose: () => void;
}

const CHART_W = 318;
const CHART_H = 104;
const PAD_L = 30;
const PAD_R = 10;
const PAD_T = 10;
const PAD_B = 18;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;

function xForYear(y: number, minY = 1776, maxY = 2026): number {
  const frac = Math.max(0, Math.min(1, (y - minY) / Math.max(1, maxY - minY)));
  return PAD_L + frac * PLOT_W;
}

function yearFromClientX(
  svgEl: SVGSVGElement,
  clientX: number,
  minY = 1776,
  maxY = 2026
): number {
  const rect = svgEl.getBoundingClientRect();
  if (rect.width <= 0) return minY;
  const svgX = ((clientX - rect.left) / rect.width) * CHART_W;
  const frac = Math.max(0, Math.min(1, (svgX - PAD_L) / PLOT_W));
  return Math.round(minY + frac * (maxY - minY));
}

function buildPolyline(points: Array<[number, number]>): string {
  return points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

function buildAreaPath(
  upper: Array<[number, number]>,
  lower: Array<[number, number]>
): string {
  if (upper.length === 0) return '';
  const top = upper
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const bottom = [...lower]
    .reverse()
    .map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  return `${top} ${bottom} Z`;
}

function formatPopCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 100_000_000 ? 1 : 2)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(Math.round(n));
}

interface InteractiveChartShellProps {
  title: string;
  liveReadout: string;
  year: number;
  minYear?: number;
  maxYear?: number;
  onScrubYear: (year: number) => void;
  legend: Array<{ color: string; label: string }>;
  children: React.ReactNode;
}

const InteractiveChartShell: React.FC<InteractiveChartShellProps> = ({
  title,
  liveReadout,
  year,
  minYear = 1776,
  maxYear = 2026,
  onScrubYear,
  legend,
  children,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState(false);
  const lastYearRef = useRef<number | null>(null);

  const emitYear = (clientX: number) => {
    if (!svgRef.current) return;
    const targetYear = yearFromClientX(svgRef.current, clientX, minYear, maxYear);
    if (targetYear !== lastYearRef.current) {
      lastYearRef.current = targetYear;
      onScrubYear(targetYear);
    }
  };

  const playheadX = xForYear(year, minYear, maxYear);

  return (
    <div className="chart-card">
      <div className="chart-card-head">
        <span className="chart-card-title">{title}</span>
        <span className="chart-card-live">{liveReadout}</span>
      </div>
      <div className="chart-svg-wrap">
        <svg
          ref={svgRef}
          className="chart-svg"
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            lastYearRef.current = null;
            emitYear(e.clientX);
          }}
          onPointerMove={(e) => {
            // Bidirectional hover OR drag scrubbing!
            if (dragging || e.pointerType === 'mouse') {
              emitYear(e.clientX);
            }
          }}
          onPointerLeave={() => {
            lastYearRef.current = null;
          }}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
        >
          {/* Subtle horizontal gridlines */}
          {[0, 0.5, 1].map((g) => {
            const gy = PAD_T + PLOT_H * (1 - g);
            return (
              <line
                key={g}
                x1={PAD_L}
                x2={CHART_W - PAD_R}
                y1={gy}
                y2={gy}
                stroke="rgba(235,224,200,0.09)"
                strokeDasharray={g === 0 ? undefined : '2 3'}
              />
            );
          })}

          {children}

          {/* X-axis year ticks */}
          {[minYear, Math.round((minYear + maxYear) / 2), maxYear].map((tick) => (
            <text
              key={tick}
              x={xForYear(tick, minYear, maxYear)}
              y={CHART_H - 4}
              textAnchor={
                tick === minYear ? 'start' : tick === maxYear ? 'end' : 'middle'
              }
              fill="#7A746A"
              fontSize="8.5"
              fontFamily="IBM Plex Mono, monospace"
            >
              {tick}
            </text>
          ))}

          {/* Live synced vertical brass playhead */}
          <line
            x1={playheadX}
            x2={playheadX}
            y1={PAD_T - 2}
            y2={PAD_T + PLOT_H}
            stroke="#EFC27E"
            strokeWidth="1.25"
            strokeOpacity="0.92"
          />
          <circle
            cx={playheadX}
            cy={PAD_T - 2}
            r="2.6"
            fill="#EFC27E"
            stroke="#130E08"
            strokeWidth="0.9"
          />
        </svg>
      </div>
      <div className="chart-legend">
        {legend.map((item, idx) => (
          <span key={idx} className="chart-legend-item">
            <span className="chart-legend-line" style={{ backgroundColor: item.color }} />
            <span>{item.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
};

export const AlmanacDrawer: React.FC<AlmanacDrawerProps> = ({
  lang,
  year,
  activeTab,
  macroSeries,
  currentMacroPoint,
  cities,
  selectedCityId,
  turningPoints,
  sources,
  onChangeTab,
  onScrubYear,
  onSelectCity,
  onEnterDiorama,
  onJumpTurningPoint,
  onClose,
}) => {
  const sortedSeries = useMemo(
    () => [...macroSeries].sort((a, b) => a.year - b.year),
    [macroSeries]
  );

  const selectedCity = useMemo(() => {
    if (selectedCityId) {
      const found = cities.find((c) => c.id === selectedCityId);
      if (found) return found;
    }
    return cities.find((c) => c.isFlagship) ?? cities[0] ?? null;
  }, [cities, selectedCityId]);

  // Precompute Chart 1: Population & Urbanization
  const popChart = useMemo(() => {
    const maxPop = Math.max(350_000_000, ...sortedSeries.map((d) => d.population));
    const popPts: Array<[number, number]> = sortedSeries.map((d) => [
      xForYear(d.year),
      PAD_T + PLOT_H * (1 - d.population / maxPop),
    ]);
    const basePts: Array<[number, number]> = sortedSeries.map((d) => [
      xForYear(d.year),
      PAD_T + PLOT_H,
    ]);
    const urbPts: Array<[number, number]> = sortedSeries.map((d) => [
      xForYear(d.year),
      PAD_T + PLOT_H * (1 - d.urbanizationPct / 100),
    ]);
    return {
      popLine: buildPolyline(popPts),
      popArea: buildAreaPath(popPts, basePts),
      urbLine: buildPolyline(urbPts),
    };
  }, [sortedSeries]);

  // Precompute Chart 2: Rail vs Interstate Mileage
  const transitChart = useMemo(() => {
    const maxRail = Math.max(260_000, ...sortedSeries.map((d) => d.railMiles));
    const railPts: Array<[number, number]> = sortedSeries.map((d) => [
      xForYear(d.year),
      PAD_T + PLOT_H * (1 - d.railMiles / maxRail),
    ]);
    const hwyPts: Array<[number, number]> = sortedSeries.map((d) => [
      xForYear(d.year),
      PAD_T + PLOT_H * (1 - d.interstateMiles / maxRail),
    ]);
    const basePts: Array<[number, number]> = sortedSeries.map((d) => [
      xForYear(d.year),
      PAD_T + PLOT_H,
    ]);
    return {
      railLine: buildPolyline(railPts),
      railArea: buildAreaPath(railPts, basePts),
      hwyLine: buildPolyline(hwyPts),
      hwyArea: buildAreaPath(hwyPts, basePts),
    };
  }, [sortedSeries]);

  // Precompute Chart 3: Agri / Industry / Services Stacked Area
  const sectorChart = useMemo(() => {
    const base: Array<[number, number]> = [];
    const l1: Array<[number, number]> = [];
    const l2: Array<[number, number]> = [];
    const l3: Array<[number, number]> = [];
    for (const d of sortedSeries) {
      const x = xForYear(d.year);
      const total = Math.max(1, d.agriSharePct + d.industrySharePct + d.servicesSharePct);
      const p1 = d.agriSharePct / total;
      const p2 = (d.agriSharePct + d.industrySharePct) / total;
      base.push([x, PAD_T + PLOT_H]);
      l1.push([x, PAD_T + PLOT_H * (1 - p1)]);
      l2.push([x, PAD_T + PLOT_H * (1 - p2)]);
      l3.push([x, PAD_T]);
    }
    return {
      agriArea: buildAreaPath(l1, base),
      indArea: buildAreaPath(l2, l1),
      svcArea: buildAreaPath(l3, l2),
    };
  }, [sortedSeries]);

  // Precompute Chart 4: Energy Mix Stacked Area
  const energyChart = useMemo(() => {
    const b: Array<[number, number]> = [];
    const e1: Array<[number, number]> = [];
    const e2: Array<[number, number]> = [];
    const e3: Array<[number, number]> = [];
    const e4: Array<[number, number]> = [];
    const e5: Array<[number, number]> = [];
    for (const d of sortedSeries) {
      const x = xForYear(d.year);
      const tot = Math.max(
        1,
        d.energyWoodPct +
          d.energyCoalPct +
          d.energyOilGasPct +
          d.energyHydroNuclearPct +
          d.energyRenewablesPct
      );
      const c1 = d.energyWoodPct / tot;
      const c2 = c1 + d.energyCoalPct / tot;
      const c3 = c2 + d.energyOilGasPct / tot;
      const c4 = c3 + d.energyHydroNuclearPct / tot;
      b.push([x, PAD_T + PLOT_H]);
      e1.push([x, PAD_T + PLOT_H * (1 - c1)]);
      e2.push([x, PAD_T + PLOT_H * (1 - c2)]);
      e3.push([x, PAD_T + PLOT_H * (1 - c3)]);
      e4.push([x, PAD_T + PLOT_H * (1 - c4)]);
      e5.push([x, PAD_T]);
    }
    return {
      wood: buildAreaPath(e1, b),
      coal: buildAreaPath(e2, e1),
      oilGas: buildAreaPath(e3, e2),
      hydroNuc: buildAreaPath(e4, e3),
      renew: buildAreaPath(e5, e4),
    };
  }, [sortedSeries]);

  // City sparkline geometry
  const citySparkline = useMemo(() => {
    if (!selectedCity) return null;
    const entries = Object.entries(selectedCity.popByYear)
      .map(([y, p]) => [Number(y), p] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    if (entries.length === 0) return null;
    const maxP = Math.max(10_000, ...entries.map(([, p]) => p));
    const pts: Array<[number, number]> = entries.map(([y, p]) => [
      xForYear(y, 1790, 2025),
      PAD_T + PLOT_H * (1 - p / maxP),
    ]);
    const base: Array<[number, number]> = entries.map(([y]) => [
      xForYear(y, 1790, 2025),
      PAD_T + PLOT_H,
    ]);
    return {
      maxP,
      line: buildPolyline(pts),
      area: buildAreaPath(pts, base),
    };
  }, [selectedCity]);

  const currentCityRole = useMemo(() => {
    if (!selectedCity) return null;
    return getCityRoleAtYear(selectedCity, year);
  }, [selectedCity, year]);

  const currentCityPop = selectedCity ? interpolateCityPopulation(selectedCity, year) : 0;
  const cityUsShare =
    currentMacroPoint && currentMacroPoint.population > 0 && currentCityPop > 0
      ? ((currentCityPop / currentMacroPoint.population) * 100).toFixed(2)
      : '0.00';

  return (
    <aside
      className="right-drawer glass-panel-deep hud-chrome hud-chrome-right hud-interactive"
      aria-label={lang === 'zh' ? '美国历史年鉴与实时图表' : 'American Historical Almanac'}
    >
      <div className="drawer-header">
        <div className="drawer-title-group">
          <span className="drawer-eyebrow">
            {lang === 'zh' ? '史料年鉴 · 1776–2026' : 'SMITHSONIAN ALMANAC · 1776–2026'}
          </span>
          <h2 className="drawer-title">
            {lang === 'zh' ? '美国历史数据沙盘' : 'Historical Data Almanac'}
          </h2>
        </div>
        <button
          type="button"
          className="drawer-close-btn"
          onClick={onClose}
          title={lang === 'zh' ? '关闭年鉴 (I)' : 'Close Almanac (I)'}
        >
          <X size={15} />
        </button>
      </div>

      {/* 3 Tabs */}
      <div className="drawer-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'charts'}
          className={`drawer-tab-btn ${activeTab === 'charts' ? 'is-active' : ''}`}
          onClick={() => onChangeTab('charts')}
        >
          <TrendingUp size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
          {lang === 'zh' ? '统计曲线' : 'Charts'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'city'}
          className={`drawer-tab-btn ${activeTab === 'city' ? 'is-active' : ''}`}
          onClick={() => onChangeTab('city')}
        >
          <Building2 size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
          {lang === 'zh' ? '城市档案' : 'City Dossier'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'chronicle'}
          className={`drawer-tab-btn ${activeTab === 'chronicle' ? 'is-active' : ''}`}
          onClick={() => onChangeTab('chronicle')}
        >
          <ScrollText size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
          {lang === 'zh' ? '编年与史料' : 'Chronicle'}
        </button>
      </div>

      <div className="drawer-body museum-scroll">
        {/* ==================== TAB 1: INTERACTIVE CHARTS ==================== */}
        {activeTab === 'charts' && (
          <>
            {currentMacroPoint && (
              <div className="kpi-grid">
                <div className="kpi-card">
                  <span className="kpi-label">
                    {lang === 'zh' ? `${Math.round(year)} 全国人口` : `${Math.round(year)} U.S. Pop`}
                  </span>
                  <span className="kpi-value">
                    {formatPopulation(currentMacroPoint.population, lang)}
                  </span>
                  <span className="kpi-sub">
                    {lang === 'zh' ? '城镇化 ' : 'Urban '}
                    {currentMacroPoint.urbanizationPct.toFixed(1)}%
                  </span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">
                    {lang === 'zh' ? '联邦州数与疆域' : 'Union & Area'}
                  </span>
                  <span className="kpi-value">
                    {currentMacroPoint.statesCount}
                    {lang === 'zh' ? ' 州' : ' States'}
                  </span>
                  <span className="kpi-sub">
                    {(currentMacroPoint.landAreaSqMi / 1_000_000).toFixed(2)}M sq mi
                  </span>
                </div>
              </div>
            )}

            <div className="chart-scrub-hint">
              {lang === 'zh'
                ? '↔ 悬浮或点击任意曲线年份，3D 美国沙盘实时同步演化'
                : '↔ Hover or click any chart year to scrub the 3D Atlas live'}
            </div>

            {/* Chart 1: Population & Urbanization */}
            <InteractiveChartShell
              title={lang === 'zh' ? '1. 国家人口与城镇化率' : '1. U.S. Population & Urbanization'}
              liveReadout={
                currentMacroPoint
                  ? `${formatPopulation(currentMacroPoint.population, lang)} · ${currentMacroPoint.urbanizationPct.toFixed(0)}%`
                  : ''
              }
              year={year}
              onScrubYear={onScrubYear}
              legend={[
                { color: '#D9A45B', label: lang === 'zh' ? '总人口 (Census)' : 'Population' },
                { color: '#7FA892', label: lang === 'zh' ? '城镇化 %' : 'Urban %' },
              ]}
            >
              <defs>
                <linearGradient id="popGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#D9A45B" stopOpacity="0.42" />
                  <stop offset="100%" stopColor="#D9A45B" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <path d={popChart.popArea} fill="url(#popGrad)" />
              <polyline
                points={popChart.popLine}
                fill="none"
                stroke="#D9A45B"
                strokeWidth="1.75"
              />
              <polyline
                points={popChart.urbLine}
                fill="none"
                stroke="#7FA892"
                strokeWidth="1.4"
                strokeDasharray="3 2"
              />
              <text x={2} y={PAD_T + 7} fill="#A8A298" fontSize="8" fontFamily="IBM Plex Mono">
                342M
              </text>
              <text x={2} y={PAD_T + PLOT_H} fill="#7A746A" fontSize="8" fontFamily="IBM Plex Mono">
                0
              </text>
            </InteractiveChartShell>

            {/* Chart 2: Rail vs Interstate Mileage */}
            <InteractiveChartShell
              title={lang === 'zh' ? '2. 铁路 vs 州际公路里程' : '2. Rail vs. Interstate Miles'}
              liveReadout={
                currentMacroPoint
                  ? `${formatMiles(currentMacroPoint.railMiles, lang)} / ${formatMiles(currentMacroPoint.interstateMiles, lang)}`
                  : ''
              }
              year={year}
              onScrubYear={onScrubYear}
              legend={[
                { color: '#E6A95C', label: lang === 'zh' ? '铁路总里程 (BTS)' : 'Railroad Miles' },
                { color: '#6E94B8', label: lang === 'zh' ? '州际公路 (FHWA)' : 'Interstate Hwy' },
              ]}
            >
              <path d={transitChart.railArea} fill="rgba(230, 169, 92, 0.16)" />
              <path d={transitChart.hwyArea} fill="rgba(110, 148, 184, 0.24)" />
              <polyline
                points={transitChart.railLine}
                fill="none"
                stroke="#E6A95C"
                strokeWidth="1.75"
              />
              <polyline
                points={transitChart.hwyLine}
                fill="none"
                stroke="#6E94B8"
                strokeWidth="1.75"
              />
              <text x={2} y={PAD_T + 7} fill="#A8A298" fontSize="8" fontFamily="IBM Plex Mono">
                254k
              </text>
              <text x={2} y={PAD_T + PLOT_H} fill="#7A746A" fontSize="8" fontFamily="IBM Plex Mono">
                0
              </text>
            </InteractiveChartShell>

            {/* Chart 3: Agri / Industry / Services Sector Shares */}
            <InteractiveChartShell
              title={lang === 'zh' ? '3. 农业 / 工业 / 服务与科技占比' : '3. Economic Sector Mix (%)'}
              liveReadout={
                currentMacroPoint
                  ? `${currentMacroPoint.agriSharePct}/${currentMacroPoint.industrySharePct}/${currentMacroPoint.servicesSharePct}%`
                  : ''
              }
              year={year}
              onScrubYear={onScrubYear}
              legend={[
                { color: '#CC7359', label: lang === 'zh' ? '农业' : 'Agri' },
                { color: '#D9A45B', label: lang === 'zh' ? '工业制造' : 'Industry' },
                { color: '#6E94B8', label: lang === 'zh' ? '服务/科技' : 'Services' },
              ]}
            >
              <path d={sectorChart.svcArea} fill="rgba(110, 148, 184, 0.45)" />
              <path d={sectorChart.indArea} fill="rgba(217, 164, 91, 0.52)" />
              <path d={sectorChart.agriArea} fill="rgba(204, 115, 89, 0.58)" />
              <text x={2} y={PAD_T + 7} fill="#A8A298" fontSize="8" fontFamily="IBM Plex Mono">
                100%
              </text>
              <text x={2} y={PAD_T + PLOT_H} fill="#7A746A" fontSize="8" fontFamily="IBM Plex Mono">
                0%
              </text>
            </InteractiveChartShell>

            {/* Chart 4: Energy Transition Mix */}
            <InteractiveChartShell
              title={lang === 'zh' ? '4. 250 年能源结构转型 (EIA)' : '4. Energy Transition Mix (EIA)'}
              liveReadout={
                currentMacroPoint
                  ? `${lang === 'zh' ? '油气' : 'O&G'} ${currentMacroPoint.energyOilGasPct}% · ${lang === 'zh' ? '风光' : 'Ren'} ${currentMacroPoint.energyRenewablesPct}%`
                  : ''
              }
              year={year}
              onScrubYear={onScrubYear}
              legend={[
                { color: '#8C6239', label: lang === 'zh' ? '木材' : 'Wood' },
                { color: '#5A5860', label: lang === 'zh' ? '煤炭' : 'Coal' },
                { color: '#D99B52', label: lang === 'zh' ? '油气' : 'Oil/Gas' },
                { color: '#5B8FB9', label: lang === 'zh' ? '水核' : 'Hydro/Nuc' },
                { color: '#7FA892', label: lang === 'zh' ? '风光' : 'Wind/Solar' },
              ]}
            >
              <path d={energyChart.renew} fill="rgba(127, 168, 146, 0.65)" />
              <path d={energyChart.hydroNuc} fill="rgba(91, 143, 185, 0.58)" />
              <path d={energyChart.oilGas} fill="rgba(217, 155, 82, 0.56)" />
              <path d={energyChart.coal} fill="rgba(90, 88, 96, 0.72)" />
              <path d={energyChart.wood} fill="rgba(140, 98, 57, 0.72)" />
              <text x={2} y={PAD_T + 7} fill="#A8A298" fontSize="8" fontFamily="IBM Plex Mono">
                100%
              </text>
              <text x={2} y={PAD_T + PLOT_H} fill="#7A746A" fontSize="8" fontFamily="IBM Plex Mono">
                0%
              </text>
            </InteractiveChartShell>
          </>
        )}

        {/* ==================== TAB 2: CITY DOSSIER ==================== */}
        {activeTab === 'city' && selectedCity && (
          <>
            <div className="city-selector-bar">
              <select
                className="museum-select"
                value={selectedCity.id}
                onChange={(e) => onSelectCity(e.target.value)}
                aria-label={lang === 'zh' ? '选择美国历史城市' : 'Select Historic U.S. City'}
              >
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.isFlagship ? '★ ' : ''}
                    {lang === 'zh' ? `${c.name.zh} · ${c.name.en} (${c.state})` : `${c.name.en}, ${c.state}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="city-dossier-header">
              <div className="city-dossier-name">
                {lang === 'zh'
                  ? `${selectedCity.name.zh} · ${selectedCity.name.en}`
                  : `${selectedCity.name.en}, ${selectedCity.state}`}
              </div>
              <div className="city-dossier-sub">
                {selectedCity.region[lang]} · {lang === 'zh' ? '建城/入史 ' : 'Est. '}
                {selectedCity.foundedYear} · {selectedCity.lat.toFixed(2)}°N,{' '}
                {Math.abs(selectedCity.lon).toFixed(2)}°W
              </div>
              {currentCityRole && (
                <span className="role-badge">
                  {currentCityRole.label[lang]} ({currentCityRole.fromYear}–{currentCityRole.toYear})
                </span>
              )}
            </div>

            {/* Flagship 3D Diorama Entry CTA */}
            {selectedCity.isFlagship && selectedCity.flagshipMapId && (
              <button
                type="button"
                className="enter-diorama-cta"
                onClick={() => onEnterDiorama(selectedCity.flagshipMapId!)}
              >
                <Compass size={15} />
                <span>
                  {lang === 'zh'
                    ? '潜入 3D 微缩城景 · Enter 3D Diorama'
                    : 'Enter 3D Miniature Diorama'}
                </span>
                <ArrowUpRight size={14} />
              </button>
            )}

            {/* City Population KPI Strip */}
            <div className="kpi-grid">
              <div className="kpi-card">
                <span className="kpi-label">
                  {lang === 'zh' ? `${Math.round(year)} 城市人口` : `${Math.round(year)} City Pop`}
                </span>
                <span className="kpi-value">
                  {currentCityPop > 0 ? formatPopulation(currentCityPop, lang) : '—'}
                </span>
                <span className="kpi-sub">
                  {lang === 'zh' ? '建城年份 ' : 'Founded '}
                  {selectedCity.foundedYear}
                </span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">
                  {lang === 'zh' ? '占全美总人口比' : 'Share of U.S. Pop'}
                </span>
                <span className="kpi-value">{cityUsShare}%</span>
                <span className="kpi-sub">U.S. Census Series</span>
              </div>
            </div>

            {/* City 1790-2025 Census Sparkline */}
            {citySparkline && (
              <InteractiveChartShell
                title={
                  lang === 'zh'
                    ? '1790–2025 美国人口普查增长曲线'
                    : '1790–2025 Census Population Curve'
                }
                liveReadout={currentCityPop > 0 ? formatPopulation(currentCityPop, lang) : '—'}
                year={year}
                minYear={1790}
                maxYear={2025}
                onScrubYear={onScrubYear}
                legend={[
                  {
                    color: '#D9A45B',
                    label:
                      lang === 'zh'
                        ? `峰值 ${formatPopulation(citySparkline.maxP, lang)}`
                        : `Peak ${formatPopulation(citySparkline.maxP, lang)}`,
                  },
                ]}
              >
                <path d={citySparkline.area} fill="rgba(217, 164, 91, 0.24)" />
                <polyline
                  points={citySparkline.line}
                  fill="none"
                  stroke="#EFC27E"
                  strokeWidth="1.9"
                />
                <text x={2} y={PAD_T + 7} fill="#A8A298" fontSize="8" fontFamily="IBM Plex Mono">
                  {formatPopCompact(citySparkline.maxP)}
                </text>
                <text x={2} y={PAD_T + PLOT_H} fill="#7A746A" fontSize="8" fontFamily="IBM Plex Mono">
                  0
                </text>
              </InteractiveChartShell>
            )}

            <p style={{ fontSize: '12px', lineHeight: 1.58, color: 'rgba(245,240,230,0.85)' }}>
              {selectedCity.summary[lang]}
            </p>

            {/* 3 Bilingual Historical Milestones */}
            <div className="milestone-list">
              <div className="drawer-eyebrow" style={{ marginBottom: 2 }}>
                {lang === 'zh' ? '关键历史里程碑 (点击跳转年份)' : 'KEY MILESTONES (CLICK TO JUMP)'}
              </div>
              {selectedCity.milestones.map((m, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`milestone-item is-clickable ${Math.abs(year - m.year) <= 6 ? 'is-current' : ''}`}
                  onClick={() => onScrubYear(m.year)}
                >
                  <span className="milestone-year">{m.year}</span>
                  <span className="milestone-content">
                    <span className="milestone-title">{t(m.title, lang)}</span>
                    <span className="milestone-desc">{t(m.detail, lang)}</span>
                  </span>
                </button>
              ))}
            </div>

            <div className="source-box">
              <span className="source-agency">
                <Database size={10} style={{ marginRight: 5, verticalAlign: -1 }} />
                {lang === 'zh' ? '原始史料溯源' : 'PRIMARY SOURCE'}
              </span>
              <span className="source-detail">{selectedCity.source}</span>
            </div>
          </>
        )}

        {/* ==================== TAB 3: CHRONICLE & SOURCES ==================== */}
        {activeTab === 'chronicle' && (
          <>
            <div className="drawer-eyebrow">
              {lang === 'zh'
                ? `美国 250 年关键转折点 (${turningPoints.length} 幕)`
                : `NATIONAL TURNING POINTS (${turningPoints.length} EVENTS)`}
            </div>
            <div className="milestone-list">
              {turningPoints.map((tp) => {
                const isNear = Math.abs(year - tp.year) <= 5;
                return (
                  <button
                    key={tp.id}
                    type="button"
                    className={`milestone-item is-clickable ${isNear ? 'is-current' : ''}`}
                    onClick={() => onJumpTurningPoint(tp)}
                  >
                    <span className="milestone-year">{tp.year}</span>
                    <span className="milestone-content">
                      <span className="milestone-title">
                        {tp.title[lang]}
                        {tp.relatedMapId && (
                          <span
                            className="flagship-mini-badge"
                            style={{ marginLeft: 6, verticalAlign: 'middle' }}
                          >
                            3D
                          </span>
                        )}
                      </span>
                      <span className="milestone-desc">{tp.summary[lang]}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="drawer-eyebrow" style={{ marginTop: 8 }}>
              {lang === 'zh' ? '权威联邦数据与档案溯源' : 'VERIFIED FEDERAL DATA SOURCES'}
            </div>
            <div className="milestone-list">
              {sources.map((src) => (
                <div key={src.id} className="source-box">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'baseline',
                      gap: 8,
                    }}
                  >
                    <span className="source-agency">{src.agency[lang]}</span>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '9.5px',
                        color: 'var(--ink-muted)',
                      }}
                    >
                      {src.coverage}
                    </span>
                  </div>
                  <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--ink-primary)' }}>
                    {src.dataset[lang]}
                  </div>
                  <div className="source-detail">{src.notes[lang]}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
