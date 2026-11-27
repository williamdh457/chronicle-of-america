import React, { useMemo, useRef } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Compass,
  RotateCcw,
  Sparkles,
  Sun,
  Layers,
} from 'lucide-react';
import type {
  CityRecord,
  DirectorMode,
  HotspotDef,
  Lang,
  MacroYearPoint,
  MapId,
  MicroMapDescriptor,
  MicroMapId,
  PlinthMode,
  PopCenterPoint,
  ProjectedCityPin,
  ProjectedHotspot,
  RouteTelemetry,
  SplitCompareState,
  StudioOverrides,
  WeatherOverride,
} from '../core/contracts';
import { t, WEATHER_LABELS } from '../i18n/translations';
import {
  latLonToMinimapXY,
  US_MINIMAP_LAKES_SVG_PATH,
  US_MINIMAP_SVG_PATH,
} from '../data/usReliefData';
import { interpolatePopCenter as interpolateOfficialPopCenter } from '../data/usMacroSeries';

export interface CityInspectorOverlaysProps {
  lang: Lang;
  mode: DirectorMode;
  activeMap: MapId;
  year: number;
  activeDescriptor: MicroMapDescriptor | null;
  allDescriptors: Record<MicroMapId, MicroMapDescriptor>;
  overrides: StudioOverrides;
  splitCompare: SplitCompareState;
  projectedHotspots: ProjectedHotspot[];
  projectedCities: ProjectedCityPin[];
  selectedHotspotId: string | null;
  hoveredBeaconId: MicroMapId | null;
  studioOpen: boolean;
  rightDrawerOpen: boolean;
  cinemaClean: boolean;
  routeTelemetry: RouteTelemetry | null;
  currentMacroPoint: MacroYearPoint | null;
  popCenters: PopCenterPoint[];
  cities: CityRecord[];
  handoffNoticeVisible: boolean;
  onSelectHotspot: (hotspot: HotspotDef | null) => void;
  onJumpEraIndex: (eraIndex: number) => void;
  onSelectCity: (cityId: string) => void;
  onEnterDiorama: (mapId: MicroMapId) => void;
  onUpdateOverrides: (partial: Partial<StudioOverrides>) => void;
  onResetOverrides: () => void;
  onUpdateSplitCompare: (partial: Partial<SplitCompareState>) => void;
  onCloseStudio: () => void;
  onResumeCinema: () => void;
}

const WEATHER_OPTIONS: WeatherOverride[] = [
  'auto',
  'clear',
  'mist',
  'rain',
  'snow',
  'fireworks',
  'launch_glow',
];

function projectUsMinimap(lat: number, lon: number): [number, number] {
  return latLonToMinimapXY(lat, lon, 140, 85);
}

function formatHourClock(hour: number): string {
  const h = Math.floor(hour) % 24;
  const m = Math.round((hour - Math.floor(hour)) * 60) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const CityInspectorOverlays: React.FC<CityInspectorOverlaysProps> = ({
  lang,
  mode,
  activeMap,
  year,
  activeDescriptor,
  allDescriptors,
  overrides,
  splitCompare,
  projectedHotspots,
  projectedCities,
  selectedHotspotId,
  hoveredBeaconId,
  studioOpen,
  rightDrawerOpen,
  cinemaClean,
  routeTelemetry,
  currentMacroPoint,
  popCenters,
  handoffNoticeVisible,
  onSelectHotspot,
  onJumpEraIndex,
  onSelectCity,
  onEnterDiorama,
  onUpdateOverrides,
  onResetOverrides,
  onUpdateSplitCompare,
  onCloseStudio,
  onResumeCinema,
}) => {
  const splitLayerRef = useRef<HTMLDivElement>(null);

  // Active hotspot object & tour index
  const visibleHotspots = useMemo(
    () => projectedHotspots.filter((h) => h.visible && h.opacity > 0.08),
    [projectedHotspots]
  );

  const selectedHotspot = useMemo(() => {
    if (!selectedHotspotId) return null;
    const fromProjected = projectedHotspots.find((p) => p.hotspot.id === selectedHotspotId);
    if (fromProjected) return fromProjected.hotspot;
    if (activeDescriptor) {
      for (const era of activeDescriptor.eras) {
        const hit = era.hotspots.find((h) => h.id === selectedHotspotId);
        if (hit) return hit;
      }
    }
    return null;
  }, [selectedHotspotId, projectedHotspots, activeDescriptor]);

  const hotspotTourList = useMemo(() => {
    if (!activeDescriptor) return [];
    return visibleHotspots.map((v) => v.hotspot);
  }, [activeDescriptor, visibleHotspots]);

  const currentTourIndex = selectedHotspot
    ? hotspotTourList.findIndex((h) => h.id === selectedHotspot.id)
    : -1;

  // Curated Atlas pins so the 3D tabletop stays >=85% clean (always show flagships + hovered + selected + top 8 populated)
  const curatedAtlasPins = useMemo(() => {
    if (activeMap !== 'atlas' || !overrides.showCityLabels) return [];
    const visible = projectedCities.filter(
      (p) => p.visible && (!rightDrawerOpen || p.screenX < 0.72)
    );
    const mustShow = new Set<string>();
    const nonFlagship: ProjectedCityPin[] = [];
    for (const pin of visible) {
      if (pin.isFlagship || pin.isSelected || pin.isHovered) {
        mustShow.add(pin.cityId);
      } else {
        nonFlagship.push(pin);
      }
    }
    nonFlagship.sort((a, b) => b.population - a.population);
    for (const pin of nonFlagship.slice(0, 8)) {
      mustShow.add(pin.cityId);
    }
    return visible.filter((p) => mustShow.has(p.cityId));
  }, [activeMap, overrides.showCityLabels, projectedCities, rightDrawerOpen]);

  const hoveredBeaconPin = useMemo(() => {
    if (!hoveredBeaconId || activeMap !== 'atlas') return null;
    return projectedCities.find((p) => p.flagshipMapId === hoveredBeaconId && p.visible) ?? null;
  }, [hoveredBeaconId, activeMap, projectedCities]);

  // Minimap mean center of population trail & live jewel
  const popTrailPoints = useMemo(() => {
    return [...popCenters]
      .sort((a, b) => a.year - b.year)
      .map((pt) => projectUsMinimap(pt.lat, pt.lon))
      .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ');
  }, [popCenters]);

  const livePopCenter = useMemo(() => {
    const pt = interpolateOfficialPopCenter(year);
    const [x, y] = projectUsMinimap(pt.lat, pt.lon);
    return { ...pt, x, y };
  }, [year]);

  const minimapBeacons = useMemo(() => {
    const ids: MicroMapId[] = ['nyc', 'dc', 'western', 'canaveral'];
    return ids.map((id) => {
      const desc = allDescriptors[id];
      const lat = desc?.lat ?? 39;
      const lon = desc?.lon ?? -95;
      const [x, y] = projectUsMinimap(lat, lon);
      return { id, desc, x, y };
    });
  }, [allDescriptors]);

  // Drag handler for Split-Screen curtain
  const handleSplitDrag = (clientX: number) => {
    const el = splitLayerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const norm = Math.max(0.08, Math.min(0.92, (clientX - rect.left) / rect.width));
    onUpdateSplitCompare({ dividerX: norm });
  };

  return (
    <>
      {/* 1. Transient Parabolic Map-Hop Route Telemetry Ribbon */}
      {routeTelemetry && routeTelemetry.active && (
        <div className="route-telemetry-ribbon glass-panel-deep">
          <Sparkles size={12} color="var(--brass-bright)" />
          <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--brass-bright)' }}>
            {Math.round(routeTelemetry.year)}
          </span>
          <span className="pulse-sep">·</span>
          <span>{routeTelemetry.corridor[lang]}</span>
          {currentMacroPoint && (
            <>
              <span className="pulse-sep">·</span>
              <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-secondary)' }}>
                {(currentMacroPoint.population / 1_000_000).toFixed(1)}M
              </span>
            </>
          )}
        </div>
      )}

      {/* 2. Explorer Live-Handoff Toast */}
      {handoffNoticeVisible && !cinemaClean && (
        <div className="handoff-toast glass-panel-deep hud-interactive">
          <span>
            {lang === 'zh'
              ? '已切换至自由探索视角 · '
              : 'Explorer Mode active · '}
          </span>
          <button
            type="button"
            className="handoff-resume-btn"
            onClick={onResumeCinema}
          >
            {lang === 'zh' ? '按 C / 空格恢复电影导览' : 'Press C / Space to resume film'}
          </button>
        </div>
      )}

      {/* 3. 3D Screen-Projected Story Hotspots (Micro-Dioramas) */}
      {activeMap !== 'atlas' &&
        overrides.showHotspots &&
        !cinemaClean &&
        !splitCompare.enabled && (
          <div className="hotspots-layer">
            {visibleHotspots.map(({ hotspot, screenX, screenY, opacity }) => {
              const isSelected = hotspot.id === selectedHotspotId;
              const isAnchor = hotspot.eraIndex === -1;
              return (
                <button
                  key={hotspot.id}
                  type="button"
                  className={`hotspot-pin ${isAnchor ? 'is-anchor' : ''} ${isSelected ? 'is-selected' : ''}`}
                  style={{
                    left: `${screenX * 100}%`,
                    top: `${screenY * 100}%`,
                    opacity,
                  }}
                  onClick={() => onSelectHotspot(isSelected ? null : hotspot)}
                >
                  <span className="hotspot-ring">
                    <span className="hotspot-core" />
                  </span>
                  <span className="hotspot-label-tag">
                    {hotspot.yearLabel} · {hotspot.title[lang]}
                  </span>
                </button>
              );
            })}
          </div>
        )}

      {/* 4. 3D Projected Atlas City Labels & Flagship Preview Card */}
      {activeMap === 'atlas' && !cinemaClean && (
        <div className="hotspots-layer">
          {curatedAtlasPins.map((pin) => (
            <button
              key={pin.cityId}
              type="button"
              className={`atlas-city-pin ${pin.isFlagship ? 'is-flagship' : ''} ${pin.isSelected ? 'is-selected' : ''}`}
              style={{
                left: `${pin.screenX * 100}%`,
                top: `${pin.screenY * 100}%`,
              }}
              onClick={() => onSelectCity(pin.cityId)}
              onDoubleClick={() => {
                if (pin.flagshipMapId) onEnterDiorama(pin.flagshipMapId);
              }}
            >
              <span className="atlas-city-dot" />
              <span>{pin.name[lang]}</span>
            </button>
          ))}

          {hoveredBeaconPin && hoveredBeaconId && allDescriptors[hoveredBeaconId] && (
            <div
              className="beacon-hover-card glass-panel-deep"
              style={{
                left: `${hoveredBeaconPin.screenX * 100}%`,
                top: `${hoveredBeaconPin.screenY * 100}%`,
              }}
            >
              <div className="drawer-eyebrow">
                {allDescriptors[hoveredBeaconId].yearSpan[0]}–
                {allDescriptors[hoveredBeaconId].yearSpan[1]}
              </div>
              <div
                style={{
                  fontFamily: 'var(--font-serif)',
                  fontSize: '16px',
                  fontWeight: 600,
                }}
              >
                {allDescriptors[hoveredBeaconId].name[lang]}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ink-secondary)' }}>
                {lang === 'zh' ? '岁月锚点：' : 'Anchor: '}
                {allDescriptors[hoveredBeaconId].anchorName[lang]}
              </div>
              <button
                type="button"
                className="enter-diorama-cta"
                style={{ padding: '6px 10px', fontSize: '11.5px', marginTop: 3 }}
                onClick={() => onEnterDiorama(hoveredBeaconId)}
              >
                <Compass size={13} />
                <span>{lang === 'zh' ? '潜入微缩城景' : 'Enter Diorama'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 5. Museum Vignette Card for Selected 3D Story Hotspot */}
      {selectedHotspot &&
        !cinemaClean &&
        !studioOpen &&
        !splitCompare.enabled &&
        activeMap !== 'atlas' && (
        <article className="vignette-card glass-panel-deep hud-interactive">
          <div className="vignette-eyebrow-row">
            <span className="vignette-year-pill">
              {selectedHotspot.eraIndex === -1
                ? lang === 'zh'
                  ? `永恒锚点 · ${selectedHotspot.yearLabel}`
                  : `PERMANENT ANCHOR · ${selectedHotspot.yearLabel}`
                : selectedHotspot.yearLabel}
            </span>
            <button
              type="button"
              className="drawer-close-btn"
              onClick={() => onSelectHotspot(null)}
              aria-label={lang === 'zh' ? '关闭故事卡片' : 'Close vignette'}
            >
              <X size={14} />
            </button>
          </div>

          <h3 className="vignette-title">{selectedHotspot.title[lang]}</h3>
          <p className="vignette-story">{selectedHotspot.story[lang]}</p>

          {selectedHotspot.lookCloser && (
            <div className="vignette-lookcloser">
              <strong style={{ color: 'var(--brass-bright)', marginRight: 5 }}>
                {lang === 'zh' ? '细看微缩：' : 'Look Closer:'}
              </strong>
              {selectedHotspot.lookCloser[lang]}
            </div>
          )}

          {typeof selectedHotspot.compareEraIndex === 'number' && activeDescriptor && (
            <button
              type="button"
              className="studio-opt-btn is-active"
              onClick={() => onJumpEraIndex(selectedHotspot.compareEraIndex!)}
            >
              {lang === 'zh'
                ? `穿越查看此地的 ${activeDescriptor.eras[selectedHotspot.compareEraIndex]?.year} 年 →`
                : `See this spot in ${activeDescriptor.eras[selectedHotspot.compareEraIndex]?.year} →`}
            </button>
          )}

          <div className="vignette-source">
            {lang === 'zh' ? '史料出处：' : 'Source: '}
            {selectedHotspot.source}
          </div>

          {hotspotTourList.length > 1 && (
            <div className="vignette-nav">
              <button
                type="button"
                className="vignette-nav-btn"
                onClick={() => {
                  const prev =
                    (currentTourIndex - 1 + hotspotTourList.length) % hotspotTourList.length;
                  onSelectHotspot(hotspotTourList[prev]);
                }}
              >
                <ChevronLeft size={13} />
                <span>{lang === 'zh' ? '上一处' : 'Prev'}</span>
              </button>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '10.5px', color: 'var(--ink-secondary)' }}>
                {currentTourIndex + 1} / {hotspotTourList.length}
              </span>
              <button
                type="button"
                className="vignette-nav-btn"
                onClick={() => {
                  const next = (currentTourIndex + 1) % hotspotTourList.length;
                  onSelectHotspot(hotspotTourList[next]);
                }}
              >
                <span>{lang === 'zh' ? '下一处' : 'Next'}</span>
                <ChevronRight size={13} />
              </button>
            </div>
          )}
        </article>
      )}

      {/* 6. Real-Time Before/After Split-Screen Era Comparator Curtain */}
      {activeMap !== 'atlas' && splitCompare.enabled && activeDescriptor && !cinemaClean && (
        <div className="split-curtain-layer" ref={splitLayerRef}>
          {/* Left Era Selector */}
          <div className="split-era-pill left glass-panel-deep">
            <span className="split-era-tag">{lang === 'zh' ? '左侧年代' : 'BEFORE'}</span>
            <select
              className="split-era-select"
              value={splitCompare.leftEraIndex}
              onChange={(e) =>
                onUpdateSplitCompare({ leftEraIndex: Number(e.target.value) })
              }
            >
              {activeDescriptor.eras.map((era) => (
                <option key={era.index} value={era.index}>
                  {era.year} · {era.title[lang]}
                </option>
              ))}
            </select>
          </div>

          {/* Right Era Selector + Close */}
          <div className="split-era-pill right glass-panel-deep">
            <span className="split-era-tag">{lang === 'zh' ? '右侧年代' : 'AFTER'}</span>
            <select
              className="split-era-select"
              value={splitCompare.rightEraIndex}
              onChange={(e) =>
                onUpdateSplitCompare({ rightEraIndex: Number(e.target.value) })
              }
            >
              {activeDescriptor.eras.map((era) => (
                <option key={era.index} value={era.index}>
                  {era.year} · {era.title[lang]}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="drawer-close-btn"
              onClick={() => onUpdateSplitCompare({ enabled: false })}
              title={lang === 'zh' ? '退出分屏对比 (B)' : 'Exit Split Compare (B)'}
            >
              <X size={13} />
            </button>
          </div>

          {/* Draggable Brushed-Brass Curtain */}
          <div
            className="split-divider-line"
            style={{ left: `${splitCompare.dividerX * 100}%` }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              handleSplitDrag(e.clientX);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) handleSplitDrag(e.clientX);
            }}
          >
            <div className="split-divider-hitarea" />
            <div className="split-handle" title={lang === 'zh' ? '左右拖拽对比两个年代' : 'Drag to compare eras'}>
              <GripVertical size={16} />
            </div>
          </div>
        </div>
      )}

      {/* 7. Atmosphere & Tilt-Shift Studio Drawer */}
      {studioOpen && !cinemaClean && (
        <aside className="right-drawer studio-drawer glass-panel-deep hud-chrome hud-chrome-right hud-interactive">
          <div className="drawer-header">
            <div className="drawer-title-group">
              <span className="drawer-eyebrow">
                {lang === 'zh' ? '光影与镜头摄影棚' : 'ATMOSPHERE & LENS STUDIO'}
              </span>
              <h2 className="drawer-title">
                {lang === 'zh' ? '气候、移轴与展台' : 'Studio Controls'}
              </h2>
            </div>
            <button
              type="button"
              className="drawer-close-btn"
              onClick={onCloseStudio}
              aria-label={lang === 'zh' ? '关闭摄影棚' : 'Close Studio'}
            >
              <X size={15} />
            </button>
          </div>

          <div className="drawer-body museum-scroll">
            {/* Stage Framing: Horizon Cinema vs Sculpted Walnut Plinth */}
            <div className="studio-section">
              <div className="studio-label-row">
                <span>
                  <Layers size={11} style={{ marginRight: 5, verticalAlign: -1 }} />
                  {lang === 'zh' ? '舞台边界样式' : 'Stage Framing'}
                </span>
              </div>
              <div className="studio-pill-grid-2">
                {(
                  [
                    { id: 'horizon', zh: '无边暗夜电影', en: 'Horizon Cinema' },
                    { id: 'plinth', zh: '胡桃木剖面展台', en: 'Walnut Plinth' },
                  ] as Array<{ id: PlinthMode; zh: string; en: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`studio-opt-btn ${overrides.plinthMode === opt.id ? 'is-active' : ''}`}
                    onClick={() => onUpdateOverrides({ plinthMode: opt.id })}
                  >
                    {opt[lang]}
                  </button>
                ))}
              </div>
            </div>

            {/* Sun / Time of Day */}
            <div className="studio-section">
              <div className="studio-label-row">
                <span>
                  <Sun size={11} style={{ marginRight: 5, verticalAlign: -1 }} />
                  {lang === 'zh' ? '昼夜太阳角' : 'Sun / Time of Day'}
                </span>
                <span className="studio-val">
                  {overrides.timeOfDay === null
                    ? lang === 'zh'
                      ? '自动跟随时代'
                      : 'Auto'
                    : formatHourClock(overrides.timeOfDay)}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className={`studio-opt-btn ${overrides.timeOfDay === null ? 'is-active' : ''}`}
                  style={{ padding: '4px 9px', flexShrink: 0 }}
                  onClick={() =>
                    onUpdateOverrides({
                      timeOfDay: overrides.timeOfDay === null ? 20.5 : null,
                    })
                  }
                >
                  {lang === 'zh' ? '自动' : 'Auto'}
                </button>
                <input
                  type="range"
                  className="museum-range"
                  min={0}
                  max={24}
                  step={0.25}
                  value={overrides.timeOfDay ?? 20.5}
                  onChange={(e) =>
                    onUpdateOverrides({ timeOfDay: parseFloat(e.target.value) })
                  }
                />
              </div>
            </div>

            {/* Weather Override */}
            <div className="studio-section">
              <div className="studio-label-row">
                <span>{lang === 'zh' ? '气候与庆典特效' : 'Weather & Atmosphere'}</span>
              </div>
              <div className="studio-pill-grid">
                {WEATHER_OPTIONS.map((wId) => (
                  <button
                    key={wId}
                    type="button"
                    className={`studio-opt-btn ${overrides.weather === wId ? 'is-active' : ''}`}
                    onClick={() => onUpdateOverrides({ weather: wId })}
                  >
                    {t(WEATHER_LABELS[wId], lang)}
                  </button>
                ))}
              </div>
            </div>

            {/* Tilt-Shift Focus Plane & Blur */}
            <div className="studio-section">
              <div className="studio-label-row">
                <span>{lang === 'zh' ? '移轴焦平面 (Focus Y)' : 'Tilt-Shift Focus'}</span>
                <span className="studio-val">{Math.round(overrides.tiltFocusY * 100)}%</span>
              </div>
              <input
                type="range"
                className="museum-range"
                min={0.18}
                max={0.82}
                step={0.01}
                value={overrides.tiltFocusY}
                onChange={(e) =>
                  onUpdateOverrides({ tiltFocusY: parseFloat(e.target.value) })
                }
              />

              <div className="studio-label-row" style={{ marginTop: 4 }}>
                <span>{lang === 'zh' ? '移轴微缩景深虚化' : 'Tilt-Shift Bokeh'}</span>
                <span className="studio-val">{overrides.tiltBlur.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                className="museum-range"
                min={0}
                max={1.8}
                step={0.05}
                value={overrides.tiltBlur}
                onChange={(e) =>
                  onUpdateOverrides({ tiltBlur: parseFloat(e.target.value) })
                }
              />

              <div className="studio-label-row" style={{ marginTop: 4 }}>
                <span>{lang === 'zh' ? '选择性 HDR 泛光' : 'Selective Bloom'}</span>
                <span className="studio-val">{overrides.bloomStrength.toFixed(2)}</span>
              </div>
              <input
                type="range"
                className="museum-range"
                min={0}
                max={1.4}
                step={0.04}
                value={overrides.bloomStrength}
                onChange={(e) =>
                  onUpdateOverrides({ bloomStrength: parseFloat(e.target.value) })
                }
              />
            </div>

            {/* Overlay Toggles + Reset */}
            <div className="studio-section">
              <div className="studio-pill-grid-2">
                <button
                  type="button"
                  className={`studio-opt-btn ${overrides.showHotspots ? 'is-active' : ''}`}
                  onClick={() =>
                    onUpdateOverrides({ showHotspots: !overrides.showHotspots })
                  }
                >
                  {lang === 'zh' ? '故事锚点 (P)' : 'Story Pins (P)'}
                </button>
                <button
                  type="button"
                  className={`studio-opt-btn ${overrides.showCityLabels ? 'is-active' : ''}`}
                  onClick={() =>
                    onUpdateOverrides({ showCityLabels: !overrides.showCityLabels })
                  }
                >
                  {lang === 'zh' ? '城市标注' : 'City Labels'}
                </button>
              </div>
              <button
                type="button"
                className="studio-reset-btn"
                onClick={onResetOverrides}
              >
                <RotateCcw size={11} style={{ marginRight: 5, verticalAlign: -1 }} />
                {lang === 'zh' ? '恢复博物馆默认光影' : 'Reset Studio Defaults'}
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* 8. Bottom-Right Continental Orientation Minimap (Explorer Mode, hidden while Right Drawer is open) */}
      {mode === 'explorer' && !cinemaClean && !rightDrawerOpen && (
        <div
          className="minimap-card glass-panel hud-chrome hud-chrome-bottom hud-interactive"
          aria-label={lang === 'zh' ? '美国大陆定位微图' : 'Continental Orientation Minimap'}
        >
          <div className="minimap-head">
            <span>{lang === 'zh' ? '大陆定位' : 'U.S. ORIENTATION'}</span>
            <span style={{ color: 'var(--brass-bright)' }}>{Math.round(year)}</span>
          </div>

          <svg className="minimap-svg" viewBox="0 0 140 85">
            {/* Accurate Natural Earth 50m Albers US Silhouette & Great Lakes */}
            <path
              d={US_MINIMAP_SVG_PATH}
              fill="rgba(217, 164, 91, 0.1)"
              stroke="rgba(235, 224, 200, 0.34)"
              strokeWidth="0.95"
              strokeLinejoin="round"
            />
            <path
              d={US_MINIMAP_LAKES_SVG_PATH}
              fill="rgba(7, 12, 23, 0.78)"
              stroke="rgba(235, 224, 200, 0.2)"
              strokeWidth="0.55"
            />

            {/* Historical Mean Center of Population trail (1790 -> 2020) */}
            {popTrailPoints && (
              <polyline
                points={popTrailPoints}
                fill="none"
                stroke="rgba(217, 164, 91, 0.48)"
                strokeWidth="1"
                strokeDasharray="2 2"
              />
            )}

            {/* Live animated Mean Center of Population Brass Jewel */}
            <g transform={`translate(${livePopCenter.x.toFixed(1)}, ${livePopCenter.y.toFixed(1)})`}>
              <circle r="4.5" fill="rgba(239, 194, 126, 0.22)" />
              <rect
                x="-2.4"
                y="-2.4"
                width="4.8"
                height="4.8"
                transform="rotate(45)"
                fill="#EFC27E"
                stroke="#140D06"
                strokeWidth="0.7"
              />
            </g>

            {/* 4 Flagship Diorama Beacons (Click for direct 3D Map-Hop!) */}
            {minimapBeacons.map((b) => {
              const isCurrent = activeMap === b.id;
              return (
                <g
                  key={b.id}
                  className="minimap-beacon"
                  transform={`translate(${b.x.toFixed(1)}, ${b.y.toFixed(1)})`}
                  onClick={() => onEnterDiorama(b.id)}
                >
                  <title>
                    {b.desc ? b.desc.name[lang] : b.id} (
                    {lang === 'zh' ? '点击跨洲跳图' : 'Click to Map-Hop'})
                  </title>
                  {isCurrent && (
                    <circle
                      r="7"
                      fill="rgba(217, 164, 91, 0.24)"
                      stroke="#EFC27E"
                      strokeWidth="0.9"
                    />
                  )}
                  <circle
                    r={isCurrent ? 3.5 : 2.8}
                    fill={isCurrent ? '#FFE5AE' : '#D9A45B'}
                    stroke="#070C17"
                    strokeWidth="1"
                  />
                </g>
              );
            })}
          </svg>

          <div className="minimap-footer">
            <span>
              {activeDescriptor
                ? `${activeDescriptor.lat.toFixed(1)}°N ${Math.abs(activeDescriptor.lon).toFixed(1)}°W`
                : lang === 'zh'
                  ? '◆ 人口重心'
                  : '◆ Pop Center'}
            </span>
            <span style={{ color: 'var(--ink-secondary)' }}>
              {lang === 'zh' ? '点击跳图' : 'Click Hop'}
            </span>
          </div>
        </div>
      )}
    </>
  );
};
