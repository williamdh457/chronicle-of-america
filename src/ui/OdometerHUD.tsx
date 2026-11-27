import React, { useEffect, useMemo, useRef } from 'react';
import type {
  BilingualText,
  Lang,
  MacroYearPoint,
  MapId,
  SagaActInfo,
} from '../core/contracts';
import { formatPopulation, t, uiText } from '../i18n/translations';

export interface OdometerHUDProps {
  lang: Lang;
  displayYear: number;
  activeMap: MapId;
  activeMapName: BilingualText;
  eraTitle: BilingualText;
  eraSubtitle: BilingualText;
  macroPoint: MacroYearPoint | null;
  sagaAct: SagaActInfo | null;
  cinemaClean: boolean;
}

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export const OdometerHUD: React.FC<OdometerHUDProps> = ({
  lang,
  displayYear,
  activeMap,
  activeMapName,
  eraTitle,
  eraSubtitle,
  macroPoint,
  sagaAct,
}) => {
  const clampedYear = Math.max(1776, Math.min(2026, Math.round(displayYear)));
  const prevYearRef = useRef<number | null>(null);
  const yearDelta =
    prevYearRef.current === null ? 999 : Math.abs(clampedYear - prevYearRef.current);
  const instantSnap = yearDelta > 1;

  useEffect(() => {
    prevYearRef.current = clampedYear;
  }, [clampedYear]);

  const yearDigits = useMemo(() => {
    const str = String(clampedYear).padStart(4, '0');
    return [
      Number(str[0]) || 0,
      Number(str[1]) || 0,
      Number(str[2]) || 0,
      Number(str[3]) || 0,
    ];
  }, [clampedYear]);

  const eyebrowText = useMemo(() => {
    const siteName = activeMap === 'atlas'
      ? lang === 'zh'
        ? '美国全景浮雕 · GRAND ATLAS'
        : 'UNITED STATES · GRAND ATLAS'
      : lang === 'zh'
        ? `${activeMapName.zh} · ${activeMapName.en.toUpperCase()}`
        : activeMapName.en.toUpperCase();

    if (sagaAct) {
      const actNum = String(sagaAct.actIndex + 1).padStart(2, '0');
      const total = String(sagaAct.totalActs).padStart(2, '0');
      return `${siteName}  ·  ACT ${actNum}/${total}`;
    }
    return siteName;
  }, [activeMap, activeMapName, lang, sagaAct]);

  return (
    <>
      <div className="odometer-scrim" aria-hidden="true" />
      <section className="odometer-hud" aria-live="polite">
        <div className="odometer-top-eyebrow">{eyebrowText}</div>

        {/* Mechanical Vertical Drum-Roll Year Odometer */}
        <div
          className="odometer-digits-row"
          aria-label={`${lang === 'zh' ? '历史年份' : 'Historical Year'} ${clampedYear}`}
        >
          {yearDigits.map((digit, pos) => (
            <span key={pos} className="odometer-drum">
              <span
                className="odometer-drum-strip"
                style={{
                  transform: `translateY(-${digit * 10}%)`,
                  transition: instantSnap
                    ? 'none'
                    : 'transform 0.14s cubic-bezier(0.2, 0.85, 0.3, 1)',
                }}
              >
                {DIGITS.map((d) => (
                  <span key={d} className="odometer-drum-digit">
                    {d}
                  </span>
                ))}
              </span>
            </span>
          ))}
        </div>

        {/* Crisp 1px Ivory-to-Brass Underline */}
        <div className="odometer-hairline" />

        {/* Editorial Serif Era Title & Subtitle */}
        <div className="odometer-era-title">
          {lang === 'zh' ? eraTitle.zh : eraTitle.en}
        </div>
        <div className="odometer-era-sub">
          {lang === 'zh'
            ? `${eraSubtitle.zh} · ${eraTitle.en}`
            : eraSubtitle.en}
        </div>

        {/* Quiet Real-Data Historical Pulse (auto-fades in Cinema Clean Mode) */}
        {macroPoint && (
          <div className="odometer-pulse">
            <div className="odometer-pulse-stats">
              <span className="pulse-metric">
                {uiText('pulsePopulation', lang)} {formatPopulation(macroPoint.population, lang)}
              </span>
              <span className="pulse-sep">·</span>
              <span className="pulse-metric">
                {macroPoint.statesCount} {uiText('statesUnit', lang)}
              </span>
            </div>
            <span
              className="pulse-milestone"
              title={t(macroPoint.headline, lang)}
            >
              {t(macroPoint.headline, lang)}
            </span>
          </div>
        )}
      </section>
    </>
  );
};
