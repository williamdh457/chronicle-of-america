import React, { useMemo, useState, useRef, useEffect } from 'react';
import { Play, Pause, Search, Sparkles, MapPin, ChevronUp } from 'lucide-react';
import type {
  AtlasLensId,
  CityRecord,
  Lang,
  LensMeta,
  MicroMapId,
} from '../core/contracts';
import { interpolateCityPopulation } from '../data/usCitiesData';
import { formatPopulation, t } from '../i18n/translations';

export interface AtlasLensBarProps {
  lang: Lang;
  year: number;
  playing: boolean;
  activeLens: AtlasLensId;
  lenses: LensMeta[];
  cities: CityRecord[];
  selectedCityId: string | null;
  onSelectLens: (lensId: AtlasLensId) => void;
  onScrubYear: (year: number) => void;
  onTogglePlay: () => void;
  onStartSaga: () => void;
  onSelectCity: (cityId: string) => void;
  onEnterDiorama: (mapId: MicroMapId) => void;
}

const TIMELINE_TICKS = [1776, 1825, 1869, 1926, 1969, 2026];

const COMPACT_EN_LENS_LABELS: Record<AtlasLensId, string> = {
  relief: 'Relief',
  territories: 'Borders',
  population: 'Pop',
  arteries: 'Routes',
  migration: 'Migrants',
  economy: 'Economy',
  energy: 'Energy',
  innovation: 'Tech',
  milestones: 'Events',
};

export const AtlasLensBar: React.FC<AtlasLensBarProps> = ({
  lang,
  year,
  playing,
  activeLens,
  lenses,
  cities,
  selectedCityId,
  onSelectLens,
  onScrubYear,
  onTogglePlay,
  onStartSaga,
  onSelectCity,
  onEnterDiorama,
}) => {
  const [cityMenuOpen, setCityMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!cityMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setCityMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [cityMenuOpen]);

  const currentLensMeta = useMemo(
    () => lenses.find((l) => l.id === activeLens) ?? lenses[0],
    [lenses, activeLens]
  );

  const filteredCities = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = cities.filter((c) => {
      if (!q) return true;
      return (
        c.name.en.toLowerCase().includes(q) ||
        c.name.zh.toLowerCase().includes(q) ||
        c.state.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (a.isFlagship && !b.isFlagship) return -1;
      if (!a.isFlagship && b.isFlagship) return 1;
      return interpolateCityPopulation(b, year) - interpolateCityPopulation(a, year);
    });
  }, [cities, query, year]);

  return (
    <div className="atlas-bottom-dock hud-chrome hud-chrome-bottom hud-interactive">
      {/* Row 1: 9-Lens Floating Dial + 34-City Quick Jump */}
      <div className="atlas-lens-row glass-panel">
        <div
          className="lens-pills-scroll"
          role="tablist"
          aria-label={lang === 'zh' ? '3D 历史数据透镜' : '3D Historical Lenses'}
        >
          {lenses.map((lens) => {
            const isActive = lens.id === activeLens;
            const dotColor = lens.legendStops[0]?.color ?? '#D9A45B';
            return (
              <button
                key={lens.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`lens-pill ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectLens(lens.id)}
                title={`${lens.name[lang]} — ${lens.description[lang]}`}
              >
                <span className="lens-swatch" style={{ backgroundColor: dotColor }} />
                <span>
                  {lang === 'zh' ? t(lens.shortName, 'zh') : COMPACT_EN_LENS_LABELS[lens.id]}
                </span>
              </button>
            );
          })}
        </div>

        {/* 34-City Search & Jump Dropdown */}
        <div className="city-search-wrap" ref={dropdownRef}>
          <button
            type="button"
            className="city-search-btn"
            onClick={() => setCityMenuOpen((prev) => !prev)}
            title={lang === 'zh' ? '搜索全美 34 座历史名城' : 'Search 34 Historic U.S. Cities'}
          >
            <MapPin size={12} />
            <span>
              {cities.length}
              {lang === 'zh' ? '城' : ' Cities'}
            </span>
            <ChevronUp
              size={12}
              style={{
                transform: cityMenuOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                transition: 'transform 0.2s ease',
              }}
            />
          </button>

          {cityMenuOpen && (
            <div className="city-search-dropdown glass-panel-deep">
              <div className="city-search-input-box">
                <Search size={13} color="var(--brass)" />
                <input
                  type="text"
                  className="city-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    lang === 'zh' ? '搜索城市名或州代码 (如 NYC / 芝加哥)...' : 'Search city or state...'
                  }
                  autoFocus
                />
              </div>
              <div className="city-search-list museum-scroll">
                {filteredCities.map((city) => {
                  const pop = interpolateCityPopulation(city, year);
                  const isSelected = city.id === selectedCityId;
                  return (
                    <button
                      key={city.id}
                      type="button"
                      className={`city-search-item ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => {
                        onSelectCity(city.id);
                        setCityMenuOpen(false);
                      }}
                    >
                      <span>
                        {lang === 'zh' ? `${city.name.zh} (${city.state})` : `${city.name.en}, ${city.state}`}
                      </span>
                      <span className="city-search-item-meta">
                        {city.isFlagship && city.flagshipMapId && (
                          <span
                            className="flagship-mini-badge"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCityMenuOpen(false);
                              onEnterDiorama(city.flagshipMapId!);
                            }}
                            title={lang === 'zh' ? '直接潜入 3D 微缩城景' : 'Enter 3D Diorama'}
                          >
                            3D
                          </span>
                        )}
                        <span>{pop > 0 ? formatPopulation(pop, lang) : '—'}</span>
                      </span>
                    </button>
                  );
                })}
                {filteredCities.length === 0 && (
                  <div
                    style={{
                      padding: '14px 10px',
                      textAlign: 'center',
                      fontSize: '11.5px',
                      color: 'var(--ink-muted)',
                    }}
                  >
                    {lang === 'zh' ? '未找到匹配城市' : 'No matching cities'}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Live Lens Legend + Continuous 1776-2026 Scrubber + Saga CTA */}
      <div className="atlas-timeline-panel glass-panel">
        {currentLensMeta && (
          <div className="atlas-legend-strip">
            <div className="atlas-legend-stops">
              {currentLensMeta.legendStops.map((stop, i) => (
                <span key={i} className="legend-stop-item">
                  <span
                    className="legend-stop-dot"
                    style={{ backgroundColor: stop.color }}
                  />
                  <span>{stop.label[lang]}</span>
                </span>
              ))}
            </div>
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '10px',
                color: 'var(--ink-muted)',
                whiteSpace: 'nowrap',
              }}
            >
              {currentLensMeta.unitNote[lang]}
            </span>
          </div>
        )}

        <div className="atlas-scrubber-row">
          <button
            type="button"
            className="play-circle-btn"
            onClick={onTogglePlay}
            title={playing ? (lang === 'zh' ? '暂停 (Space)' : 'Pause (Space)') : lang === 'zh' ? '播放历史演进 (Space)' : 'Play History (Space)'}
          >
            {playing ? <Pause size={13} /> : <Play size={13} style={{ marginLeft: 1 }} />}
          </button>

          <div className="scrubber-track-wrap">
            <input
              type="range"
              className="museum-range"
              min={1776}
              max={2026}
              step={0.25}
              value={Math.max(1776, Math.min(2026, year))}
              onChange={(e) => onScrubYear(parseFloat(e.target.value))}
              aria-label={lang === 'zh' ? '美国历史时间轴 1776 至 2026' : 'US Historical Timeline 1776 to 2026'}
            />
            <div className="scrubber-ticks">
              {TIMELINE_TICKS.map((tick) => (
                <button
                  key={tick}
                  type="button"
                  onClick={() => onScrubYear(tick)}
                  style={{
                    color: Math.abs(year - tick) < 8 ? 'var(--brass-bright)' : 'inherit',
                  }}
                >
                  {tick}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="saga-cta-btn"
            onClick={onStartSaga}
            title={
              lang === 'zh'
                ? '启动 1776→2026 跨洲跳动史诗短片'
                : 'Play 1776→2026 Cross-Continental Saga Film'
            }
          >
            <Sparkles size={12} />
            <span>{lang === 'zh' ? '跨洲史诗短片' : 'US Saga'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
