import React from 'react';
import { Play, Pause, MapPin } from 'lucide-react';
import type {
  CameraPresetId,
  Lang,
  MicroMapDescriptor,
} from '../core/contracts';
import { CAMERA_PRESET_LABELS, t } from '../i18n/translations';

export interface MicroTimelineBarProps {
  lang: Lang;
  descriptor: MicroMapDescriptor;
  normalizedT: number;
  eraFloat: number;
  playing: boolean;
  playbackSpeed: number;
  activePreset: CameraPresetId;
  showHotspots: boolean;
  onScrubNormalizedT: (t: number) => void;
  onSelectEraIndex: (eraIndex: number) => void;
  onTogglePlay: () => void;
  onCycleSpeed: () => void;
  onSelectPreset: (preset: CameraPresetId) => void;
  onToggleHotspots: () => void;
}

const CAMERA_PRESETS: CameraPresetId[] = ['overview', 'anchor', 'street', 'landmark'];

export const MicroTimelineBar: React.FC<MicroTimelineBarProps> = ({
  lang,
  descriptor,
  normalizedT,
  eraFloat,
  playing,
  playbackSpeed,
  activePreset,
  showHotspots,
  onScrubNormalizedT,
  onSelectEraIndex,
  onTogglePlay,
  onCycleSpeed,
  onSelectPreset,
  onToggleHotspots,
}) => {
  const nearestEraIndex = Math.max(0, Math.min(4, Math.round(eraFloat)));

  // Soft magnetic snap near the 5 era center points (0.1, 0.3, 0.5, 0.7, 0.9 or 0..1 evenly)
  const handleScrub = (rawT: number) => {
    const eraStops = [0.06, 0.28, 0.5, 0.72, 0.94];
    for (const stop of eraStops) {
      if (Math.abs(rawT - stop) < 0.018) {
        onScrubNormalizedT(stop);
        return;
      }
    }
    onScrubNormalizedT(rawT);
  };

  return (
    <div className="micro-timeline-bar glass-panel hud-chrome hud-chrome-bottom hud-interactive">
      {/* Continuous Scrubber + 5 Magnetic Era Nodes */}
      <div className="atlas-scrubber-row">
        <button
          type="button"
          className="play-circle-btn"
          onClick={onTogglePlay}
          title={playing ? (lang === 'zh' ? '暂停 (Space)' : 'Pause (Space)') : lang === 'zh' ? '播放演进 (Space)' : 'Play Evolution (Space)'}
        >
          {playing ? <Pause size={13} /> : <Play size={13} style={{ marginLeft: 1 }} />}
        </button>

        <div className="scrubber-track-wrap">
          <input
            type="range"
            className="museum-range"
            min={0}
            max={1}
            step={0.002}
            value={Math.max(0, Math.min(1, normalizedT))}
            onChange={(e) => handleScrub(parseFloat(e.target.value))}
            aria-label={lang === 'zh' ? '单城五年代演进时间轴' : '5-Era Diorama Timeline'}
          />

          <div className="micro-era-nodes">
            {descriptor.eras.map((era) => {
              const isActive = era.index === nearestEraIndex;
              return (
                <button
                  key={era.index}
                  type="button"
                  className={`micro-era-dot-btn ${isActive ? 'is-active' : ''}`}
                  onClick={() => onSelectEraIndex(era.index)}
                  title={`${era.year} · ${era.title[lang]}`}
                >
                  <span className="micro-era-pip" />
                  <span>{era.year}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Camera Preset Pills + Speed + Hotspots Toggle */}
      <div className="micro-controls-footer">
        <div className="camera-preset-group">
          {CAMERA_PRESETS.map((presetId) => (
            <button
              key={presetId}
              type="button"
              className={`preset-pill ${activePreset === presetId ? 'is-active' : ''}`}
              onClick={() => onSelectPreset(presetId)}
            >
              {t(CAMERA_PRESET_LABELS[presetId], lang)}
            </button>
          ))}
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className={`preset-pill ${showHotspots ? 'is-active' : ''}`}
            onClick={onToggleHotspots}
            title={lang === 'zh' ? '显示/隐藏 3D 历史故事锚点 (P)' : 'Toggle 3D Story Hotspots (P)'}
          >
            <MapPin size={10} style={{ marginRight: 3, verticalAlign: -1 }} />
            {lang === 'zh' ? '锚点' : 'Pins'}
          </button>

          <button
            type="button"
            className="speed-pill"
            onClick={onCycleSpeed}
            title={lang === 'zh' ? '切换播放速度' : 'Cycle Playback Speed'}
          >
            {playbackSpeed.toFixed(playbackSpeed === 1 ? 1 : 2)}×
          </button>
        </div>
      </div>
    </div>
  );
};
