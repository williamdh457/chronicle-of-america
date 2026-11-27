import React, { useState, useRef, useEffect } from 'react';
import {
  Compass,
  Film,
  Volume2,
  VolumeX,
  SlidersHorizontal,
  Columns2,
  BookOpen,
  EyeOff,
  Eye,
  Sparkles,
} from 'lucide-react';
import type {
  DirectorMode,
  Lang,
  MapId,
  MicroMapDescriptor,
  MicroMapId,
} from '../core/contracts';
import {
  DIRECTOR_MODE_LABELS,
  MAP_SHORT_LABELS,
  t,
  uiText,
} from '../i18n/translations';

export type RightDrawerId = 'none' | 'almanac' | 'studio';

export interface TopBarProps {
  lang: Lang;
  activeMap: MapId;
  mode: DirectorMode;
  allDescriptors: Record<MicroMapId, MicroMapDescriptor>;
  activeDrawer: RightDrawerId;
  splitCompareEnabled: boolean;
  cinemaClean: boolean;
  muted: boolean;
  volume: number;
  onSelectMap: (mapId: MapId) => void;
  onSelectMode: (mode: DirectorMode) => void;
  onToggleLang: () => void;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  onToggleDrawer: (drawer: Exclude<RightDrawerId, 'none'>) => void;
  onToggleSplitCompare: () => void;
  onToggleCinemaClean: () => void;
}

const MAP_ORDER: MapId[] = ['atlas', 'nyc', 'dc', 'western', 'canaveral'];

const COMPACT_EN_MAP_LABELS: Record<MapId, string> = {
  atlas: 'Atlas',
  nyc: 'New York',
  dc: 'D.C.',
  western: 'West',
  canaveral: 'Canaveral',
};

const COMPACT_EN_MODE_LABELS: Record<DirectorMode, string> = {
  saga: 'Saga',
  single_city: 'City',
  explorer: 'Explore',
};

export const TopBar: React.FC<TopBarProps> = ({
  lang,
  activeMap,
  mode,
  allDescriptors,
  activeDrawer,
  splitCompareEnabled,
  cinemaClean,
  muted,
  volume,
  onSelectMap,
  onSelectMode,
  onToggleLang,
  onToggleMute,
  onVolumeChange,
  onToggleDrawer,
  onToggleSplitCompare,
  onToggleCinemaClean,
}) => {
  const [audioPopoverOpen, setAudioPopoverOpen] = useState(false);
  const audioRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!audioPopoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (audioRef.current && !audioRef.current.contains(e.target as Node)) {
        setAudioPopoverOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    return () => window.removeEventListener('pointerdown', handleOutside);
  }, [audioPopoverOpen]);

  const activeChapterLabel =
    activeMap === 'atlas'
      ? uiText('grandAtlas', lang)
      : t(allDescriptors[activeMap]?.name, lang) || t(MAP_SHORT_LABELS[activeMap], lang);

  return (
    <>
      <header className="topbar hud-chrome">
        {/* Top-Left Brand + Grand Atlas Home */}
        <div className="topbar-left hud-interactive">
          <button
            type="button"
            className={`topbar-brand-btn glass-panel ${activeMap === 'atlas' ? 'is-active' : ''}`}
            onClick={() => onSelectMap('atlas')}
            title={uiText('returnToAtlas', lang)}
          >
            <span className="brand-star">✦</span>
            <span className="brand-title">{uiText('appTitle', lang)}</span>
            {activeMap !== 'atlas' && (
              <>
                <span className="brand-divider" />
                <span className="brand-chapter-tag">{activeChapterLabel}</span>
              </>
            )}
          </button>
        </div>

        {/* Top-Center 5-Pill Chapter Switcher Dock */}
        <nav
          className="topbar-center hud-interactive"
          aria-label={lang === 'zh' ? '场景切换' : 'Scene Navigation'}
        >
          <div className="chapter-dock glass-panel">
            {MAP_ORDER.map((id, idx) => {
              const label =
                lang === 'zh' ? t(MAP_SHORT_LABELS[id], 'zh') : COMPACT_EN_MAP_LABELS[id];
              const fullLabel = t(MAP_SHORT_LABELS[id], lang);
              const isActive = activeMap === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={`chapter-pill ${isActive ? 'is-active' : ''}`}
                  onClick={() => onSelectMap(id)}
                  title={`${fullLabel} (${idx + 1})`}
                >
                  <span className="chapter-pill-dot" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Top-Right Mode Toggle + Museum Controls (NO REC/Export button!) */}
        <div className="topbar-right hud-interactive">
          <div className="mode-segment glass-panel" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'saga'}
              className={`mode-btn ${mode === 'saga' ? 'is-active' : ''}`}
              onClick={() => onSelectMode('saga')}
              title={
                lang === 'zh'
                  ? '编年跨洲跳动史诗 (1776→2026)'
                  : 'Chronological Cross-Continental Saga (1776→2026)'
              }
            >
              <Sparkles size={11} />
              <span>
                {lang === 'zh' ? t(DIRECTOR_MODE_LABELS.saga, 'zh') : COMPACT_EN_MODE_LABELS.saga}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'single_city'}
              className={`mode-btn ${mode === 'single_city' ? 'is-active' : ''}`}
              onClick={() => onSelectMode('single_city')}
              title={
                lang === 'zh'
                  ? '单城 5 年代一镜到底 (C)'
                  : 'Single-City 5-Era One-Take Film (C)'
              }
            >
              <Film size={11} />
              <span>
                {lang === 'zh'
                  ? t(DIRECTOR_MODE_LABELS.single_city, 'zh')
                  : COMPACT_EN_MODE_LABELS.single_city}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'explorer'}
              className={`mode-btn ${mode === 'explorer' ? 'is-active' : ''}`}
              onClick={() => onSelectMode('explorer')}
              title={lang === 'zh' ? '自由交互沙盘探索 (C)' : 'Free Interactive Sandbox Explorer (C)'}
            >
              <Compass size={11} />
              <span>
                {lang === 'zh'
                  ? t(DIRECTOR_MODE_LABELS.explorer, 'zh')
                  : COMPACT_EN_MODE_LABELS.explorer}
              </span>
            </button>
          </div>

          <div className="icon-pill-group glass-panel">
            {/* Bilingual ZH / EN 1-Click Toggle */}
            <button
              type="button"
              className="hud-icon-btn lang-toggle-btn"
              onClick={onToggleLang}
              title={lang === 'zh' ? 'Switch to English' : '切换为中文'}
            >
              {lang === 'zh' ? '中/EN' : 'EN/中'}
            </button>

            {/* Procedural Audio Control */}
            <div
              className="audio-control-wrap"
              ref={audioRef}
              onMouseEnter={() => setAudioPopoverOpen(true)}
              onMouseLeave={() => setAudioPopoverOpen(false)}
            >
              <button
                type="button"
                className={`hud-icon-btn ${!muted ? 'is-active' : ''}`}
                onClick={onToggleMute}
                title={
                  muted
                    ? lang === 'zh'
                      ? '开启时代环境音景 (M)'
                      : 'Unmute Era Soundscape (M)'
                    : lang === 'zh'
                      ? '静音 (M)'
                      : 'Mute Soundscape (M)'
                }
              >
                {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>

              {audioPopoverOpen && (
                <div className="audio-popover glass-panel-deep">
                  <div className="audio-popover-row">
                    <span>{lang === 'zh' ? '时代音景音量' : 'Soundscape'}</span>
                    <span className="studio-val">{Math.round((muted ? 0 : volume) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    className="museum-range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={muted ? 0 : volume}
                    onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                  />
                </div>
              )}
            </div>

            {/* Split-Screen Era Comparator (Micro-Dioramas Only) */}
            {activeMap !== 'atlas' && (
              <button
                type="button"
                className={`hud-icon-btn ${splitCompareEnabled ? 'is-active' : ''}`}
                onClick={onToggleSplitCompare}
                title={
                  lang === 'zh'
                    ? '新旧年代实时分屏对比 (B)'
                    : 'Live Before/After Split-Screen Compare (B)'
                }
              >
                <Columns2 size={14} />
                <span>{lang === 'zh' ? '分屏' : 'Split'}</span>
              </button>
            )}

            {/* Atmosphere & Tilt-Shift Studio Drawer */}
            <button
              type="button"
              className={`hud-icon-btn ${activeDrawer === 'studio' ? 'is-active' : ''}`}
              onClick={() => onToggleDrawer('studio')}
              title={
                lang === 'zh'
                  ? '气候、移轴与展台摄影棚'
                  : 'Atmosphere, Tilt-Shift & Plinth Studio'
              }
            >
              <SlidersHorizontal size={14} />
            </button>

            {/* Historical Almanac & Charts Drawer */}
            <button
              type="button"
              className={`hud-icon-btn ${activeDrawer === 'almanac' ? 'is-active' : ''}`}
              onClick={() => onToggleDrawer('almanac')}
              title={
                lang === 'zh'
                  ? '《美国历史年鉴》统计图表与史料 (I)'
                  : 'American Historical Almanac & Charts (I)'
              }
            >
              <BookOpen size={14} />
              <span>{lang === 'zh' ? '年鉴' : 'Almanac'}</span>
            </button>

            {/* Cinema Clean Mode Toggle */}
            <button
              type="button"
              className={`hud-icon-btn ${cinemaClean ? 'is-active' : ''}`}
              onClick={onToggleCinemaClean}
              title={lang === 'zh' ? '电影纯净模式 (H)' : 'Cinema Clean Mode (H)'}
            >
              <EyeOff size={14} />
            </button>
          </div>
        </div>
      </header>

      {/* Subtle Hover Pill to Exit Cinema Clean Mode */}
      {cinemaClean && (
        <button
          type="button"
          className="clean-mode-exit glass-panel hud-interactive"
          onClick={onToggleCinemaClean}
          title={lang === 'zh' ? '退出电影纯净模式 (H)' : 'Exit Cinema Clean Mode (H)'}
        >
          <Eye size={13} />
          <span>{lang === 'zh' ? '显示界面 (H)' : 'Show HUD (H)'}</span>
        </button>
      )}
    </>
  );
};
