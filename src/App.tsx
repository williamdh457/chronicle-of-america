import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_STUDIO_OVERRIDES,
  type AtlasLensId,
  type CameraPresetId,
  type DirectorMode,
  type EngineSnapshot,
  type HotspotDef,
  type Lang,
  type MapId,
  type MicroMapId,
  type SplitCompareState,
  type StudioOverrides,
  type TurningPointDef,
} from './core/contracts';
import { SceneTransitionDirector } from './core/SceneTransitionDirector';
import { SoundscapeEngine } from './audio/SoundscapeEngine';
import { createAtlasScene, createMicroMapRegistry } from './scenes/registry';
import { US_CITIES_DATA } from './data/usCitiesData';
import {
  ATLAS_LENSES,
  PRIMARY_SOURCES_ALMANAC,
  US_MACRO_SERIES,
  US_MEAN_POP_CENTER,
  US_TURNING_POINTS,
  interpolateMacroPoint,
} from './data/usMacroSeries';
import { latLonToAtlasXZ } from './data/usReliefData';
import { TopBar, type RightDrawerId } from './ui/TopBar';
import { OdometerHUD } from './ui/OdometerHUD';
import { AtlasLensBar } from './ui/AtlasLensBar';
import { AlmanacDrawer, type AlmanacTabId } from './ui/AlmanacDrawer';
import { CityInspectorOverlays } from './ui/CityInspectorOverlays';
import { MicroTimelineBar } from './ui/MicroTimelineBar';

const PLAYBACK_SPEEDS = [0.75, 1.0, 1.5] as const;
const ATLAS_CHAPTER_HOTKEYS: MapId[] = ['atlas', 'nyc', 'dc', 'western', 'canaveral'];

export const App: React.FC = () => {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const directorRef = useRef<SceneTransitionDirector | null>(null);
  const audioRef = useRef<SoundscapeEngine | null>(null);

  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [lang, setLang] = useState<Lang>('zh');
  const [activeDrawer, setActiveDrawer] = useState<RightDrawerId>('none');
  const [almanacTab, setAlmanacTab] = useState<AlmanacTabId>('charts');
  const [manualClean, setManualClean] = useState(false);
  const [autoClean, setAutoClean] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.72);
  const [handoffNoticeVisible, setHandoffNoticeVisible] = useState(false);

  const prevModeRef = useRef<DirectorMode>('saga');
  const prevSelectedCityRef = useRef<string | null>(null);
  const prevSelectedHotspotRef = useRef<string | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const handoffTimerRef = useRef<number | null>(null);

  // Keep <html lang> aligned with bilingual toggle
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  // Mount Three.js Director + Procedural WebAudio Soundscape
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    const audio = new SoundscapeEngine();
    audio.setVolume(0.72);
    audioRef.current = audio;

    const director = new SceneTransitionDirector({
      container,
      atlasFactory: createAtlasScene,
      microRegistry: createMicroMapRegistry(),
      audio,
      onSnapshot: (next) => {
        setSnapshot(next);
      },
      onCinemaCleanRequest: (clean) => {
        setManualClean(clean);
      },
      onLangRequest: (requestedLang) => {
        setLang(requestedLang);
      },
    });
    directorRef.current = director;
    setSnapshot(director.getSnapshot());

    // Autoplay-safe lazy audio unlock on first user interaction
    const unlockOnce = () => {
      audio.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });

    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
      director.dispose();
      audio.dispose();
      directorRef.current = null;
      audioRef.current = null;
    };
  }, []);

  // Sync canvas clicks on 3D cities / hotspots & live handoff toast
  useEffect(() => {
    if (!snapshot) return;

    // Detect live handoff from Saga/Single-City -> Explorer (user dragged canvas)
    if (
      (prevModeRef.current === 'saga' || prevModeRef.current === 'single_city') &&
      snapshot.mode === 'explorer' &&
      !snapshot.isTransitioning
    ) {
      setHandoffNoticeVisible(true);
      if (handoffTimerRef.current !== null) window.clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = window.setTimeout(() => {
        setHandoffNoticeVisible(false);
      }, 4500);
    } else if (snapshot.mode !== 'explorer') {
      setHandoffNoticeVisible(false);
    }
    prevModeRef.current = snapshot.mode;

    // When user clicks a 3D city spire on the Atlas, open its City Dossier tab cleanly
    if (
      snapshot.selectedCityId &&
      snapshot.selectedCityId !== prevSelectedCityRef.current &&
      snapshot.activeMap === 'atlas'
    ) {
      setAlmanacTab('city');
      setActiveDrawer('almanac');
    }
    prevSelectedCityRef.current = snapshot.selectedCityId;

    // When user selects a 3D story hotspot, close right drawers so vignette card is unobstructed
    if (
      snapshot.selectedHotspotId &&
      snapshot.selectedHotspotId !== prevSelectedHotspotRef.current
    ) {
      setActiveDrawer('none');
    }
    prevSelectedHotspotRef.current = snapshot.selectedHotspotId;
  }, [snapshot]);

  // Auto-fade chrome in Cinema playback (Saga / Single-City) after 3s pointer idle
  useEffect(() => {
    const isCinemaPlaying =
      snapshot !== null &&
      (snapshot.mode === 'saga' || snapshot.mode === 'single_city') &&
      snapshot.playing &&
      activeDrawer === 'none' &&
      !snapshot.selectedHotspotId;

    if (!isCinemaPlaying) {
      setAutoClean(false);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }

    const resetIdle = () => {
      setAutoClean(false);
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => {
        setAutoClean(true);
      }, 3200);
    };

    resetIdle();
    window.addEventListener('pointermove', resetIdle, { passive: true });
    window.addEventListener('pointerdown', resetIdle, { passive: true });
    return () => {
      window.removeEventListener('pointermove', resetIdle);
      window.removeEventListener('pointerdown', resetIdle);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [
    snapshot?.mode,
    snapshot?.playing,
    snapshot?.selectedHotspotId,
    activeDrawer,
  ]);

  // Cleanup handoff timer on unmount
  useEffect(() => {
    return () => {
      if (handoffTimerRef.current !== null) window.clearTimeout(handoffTimerRef.current);
    };
  }, []);

  const cinemaClean = manualClean || autoClean;

  // Interpolated verified macro data for the exact live odometer year
  const currentMacroPoint = useMemo(() => {
    const y = snapshot?.displayYear ?? 1776;
    return interpolateMacroPoint(y);
  }, [snapshot?.displayYear]);

  // ============================================================================
  // UI Action Callbacks
  // ============================================================================

  const handleSelectMap = useCallback((mapId: MapId) => {
    const dir = directorRef.current;
    if (!dir) return;
    if (mapId !== 'atlas') {
      // Unobstructed 3D dive into micro-diorama
      setActiveDrawer('none');
    }
    dir.hopToMap(mapId);
  }, []);

  const handleSelectMode = useCallback((mode: DirectorMode) => {
    const dir = directorRef.current;
    if (!dir) return;
    if (mode === 'saga' || mode === 'single_city') {
      setActiveDrawer('none');
      dir.selectHotspot(null);
    }
    dir.setMode(mode);
  }, []);

  const handleToggleLang = useCallback(() => {
    setLang((prev) => (prev === 'zh' ? 'en' : 'zh'));
  }, []);

  const handleToggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.unlock();
    setMuted((prev) => {
      const next = !prev;
      audio.setMuted(next);
      return next;
    });
  }, []);

  const handleVolumeChange = useCallback((nextVol: number) => {
    const audio = audioRef.current;
    setVolume(nextVol);
    if (!audio) return;
    audio.unlock();
    if (nextVol > 0 && muted) {
      setMuted(false);
      audio.setMuted(false);
    } else if (nextVol === 0 && !muted) {
      setMuted(true);
      audio.setMuted(true);
    }
    audio.setVolume(nextVol);
  }, [muted]);

  const handleToggleDrawer = useCallback((drawer: Exclude<RightDrawerId, 'none'>) => {
    setManualClean(false);
    setAutoClean(false);
    setActiveDrawer((prev) => {
      const next = prev === drawer ? 'none' : drawer;
      if (next !== 'none') {
        directorRef.current?.selectHotspot(null);
      }
      return next;
    });
  }, []);

  const handleToggleSplitCompare = useCallback(() => {
    const dir = directorRef.current;
    const snap = dir?.getSnapshot();
    if (!dir || !snap || snap.activeMap === 'atlas') return;
    const nextEnabled = !snap.splitCompare.enabled;
    if (nextEnabled) {
      setActiveDrawer('none');
      dir.selectHotspot(null);
    }
    dir.setSplitCompare({ enabled: nextEnabled });
  }, []);

  const handleToggleCinemaClean = useCallback(() => {
    setManualClean((prev) => {
      const next = !prev;
      if (!next) setAutoClean(false);
      return next;
    });
  }, []);

  const handleSelectLens = useCallback((lensId: AtlasLensId) => {
    directorRef.current?.setAtlasLens(lensId);
  }, []);

  const handleScrubYear = useCallback((year: number) => {
    directorRef.current?.setYear(year);
  }, []);

  const handleTogglePlay = useCallback(() => {
    directorRef.current?.togglePlay();
  }, []);

  const handleStartSaga = useCallback(() => {
    setActiveDrawer('none');
    directorRef.current?.selectHotspot(null);
    directorRef.current?.setMode('saga', 'atlas');
  }, []);

  const handleSelectCity = useCallback((cityId: string) => {
    directorRef.current?.selectCity(cityId, true);
    setAlmanacTab('city');
    setActiveDrawer('almanac');
  }, []);

  const handleEnterDiorama = useCallback((mapId: MicroMapId) => {
    setActiveDrawer('none');
    directorRef.current?.hopToMap(mapId);
  }, []);

  const handleJumpTurningPoint = useCallback((tp: TurningPointDef) => {
    const dir = directorRef.current;
    if (!dir) return;
    dir.setYear(tp.year);
    const snap = dir.getSnapshot();
    if (snap.activeMap === 'atlas') {
      const [wx, wz] = latLonToAtlasXZ(tp.lat, tp.lon);
      dir.focusAtlasWorldPos(wx, wz);
      if (tp.relatedCityId) {
        dir.selectCity(tp.relatedCityId, false);
      }
    } else if (tp.relatedMapId && tp.relatedMapId !== snap.activeMap) {
      dir.hopToMap(tp.relatedMapId, { targetYear: tp.year });
    }
  }, []);

  const handleSelectHotspot = useCallback((hotspot: HotspotDef | null) => {
    if (hotspot) {
      setActiveDrawer('none');
    }
    directorRef.current?.selectHotspot(hotspot ? hotspot.id : null);
  }, []);

  const handleJumpEraIndex = useCallback((eraIndex: number) => {
    directorRef.current?.jumpToEra(eraIndex);
  }, []);

  const handleUpdateOverrides = useCallback((partial: Partial<StudioOverrides>) => {
    directorRef.current?.setStudioOverrides(partial);
  }, []);

  const handleResetOverrides = useCallback(() => {
    directorRef.current?.setStudioOverrides({ ...DEFAULT_STUDIO_OVERRIDES });
  }, []);

  const handleUpdateSplitCompare = useCallback((partial: Partial<SplitCompareState>) => {
    directorRef.current?.setSplitCompare(partial);
  }, []);

  const handleResumeCinema = useCallback(() => {
    const dir = directorRef.current;
    const snap = dir?.getSnapshot();
    if (!dir || !snap) return;
    setHandoffNoticeVisible(false);
    dir.setMode(snap.activeMap === 'atlas' ? 'saga' : 'single_city');
  }, []);

  const handleScrubNormalizedT = useCallback((t: number) => {
    directorRef.current?.setNormalizedT(t);
  }, []);

  const handleCycleSpeed = useCallback(() => {
    const dir = directorRef.current;
    const snap = dir?.getSnapshot();
    if (!dir || !snap) return;
    const cur = snap.overrides.playbackSpeed;
    const idx = PLAYBACK_SPEEDS.findIndex((s) => Math.abs(s - cur) < 0.05);
    const next = PLAYBACK_SPEEDS[(idx + 1) % PLAYBACK_SPEEDS.length];
    dir.setStudioOverrides({ playbackSpeed: next });
  }, []);

  const handleSelectPreset = useCallback((preset: CameraPresetId) => {
    directorRef.current?.setCameraPreset(preset);
  }, []);

  const handleToggleHotspots = useCallback(() => {
    const dir = directorRef.current;
    const snap = dir?.getSnapshot();
    if (!dir || !snap) return;
    dir.setStudioOverrides({ showHotspots: !snap.overrides.showHotspots });
  }, []);

  // ============================================================================
  // Global Keyboard Shortcuts
  // Space, C, A/Esc, 1-5, [ ], L, I, P, B, M, H
  // ============================================================================

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const dir = directorRef.current;
      const snap = dir?.getSnapshot();
      if (!dir || !snap) return;

      const key = e.key;
      const lower = key.toLowerCase();

      if (key === ' ') {
        e.preventDefault();
        dir.togglePlay();
        return;
      }

      if (lower === 'c') {
        e.preventDefault();
        if (snap.mode === 'explorer') {
          dir.setMode(snap.activeMap === 'atlas' ? 'saga' : 'single_city');
        } else {
          dir.setMode('explorer');
        }
        return;
      }

      if (lower === 'a') {
        e.preventDefault();
        setActiveDrawer('none');
        dir.hopToMap('atlas');
        return;
      }

      if (key === 'Escape') {
        e.preventDefault();
        if (manualClean) {
          setManualClean(false);
          setAutoClean(false);
        } else if (snap.splitCompare.enabled) {
          dir.setSplitCompare({ enabled: false });
        } else if (snap.selectedHotspotId) {
          dir.selectHotspot(null);
        } else if (activeDrawer !== 'none') {
          setActiveDrawer('none');
        } else if (snap.activeMap !== 'atlas') {
          dir.hopToMap('atlas');
        }
        return;
      }

      if (key >= '1' && key <= '5') {
        e.preventDefault();
        const num = Number(key);
        if (snap.activeMap === 'atlas') {
          const targetMap = ATLAS_CHAPTER_HOTKEYS[num - 1];
          if (targetMap) {
            if (targetMap !== 'atlas') setActiveDrawer('none');
            dir.hopToMap(targetMap);
          }
        } else {
          dir.jumpToEra(num - 1);
        }
        return;
      }

      if (key === '[') {
        e.preventDefault();
        dir.hopToPrevMap();
        return;
      }

      if (key === ']') {
        e.preventDefault();
        dir.hopToNextMap();
        return;
      }

      if (lower === 'l') {
        e.preventDefault();
        dir.cycleAtlasLens(e.shiftKey ? -1 : 1);
        return;
      }

      if (lower === 'i') {
        e.preventDefault();
        handleToggleDrawer('almanac');
        return;
      }

      if (lower === 'p') {
        e.preventDefault();
        if (snap.activeMap === 'atlas') {
          handleToggleDrawer('studio');
        } else {
          dir.setStudioOverrides({ showHotspots: !snap.overrides.showHotspots });
        }
        return;
      }

      if (lower === 'b') {
        e.preventDefault();
        handleToggleSplitCompare();
        return;
      }

      if (lower === 'm') {
        e.preventDefault();
        handleToggleMute();
        return;
      }

      if (lower === 'h') {
        e.preventDefault();
        handleToggleCinemaClean();
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeDrawer,
    manualClean,
    handleToggleDrawer,
    handleToggleSplitCompare,
    handleToggleMute,
    handleToggleCinemaClean,
  ]);

  return (
    <main
      className={`app-stage ${cinemaClean ? 'cinema-clean' : ''} ${
        activeDrawer !== 'none' ? 'drawer-open' : ''
      }`}
    >
      {/* Pure Full-Viewport Three.js WebGL2 Canvas */}
      <div className="canvas-mount" ref={canvasMountRef} />

      {/* Smithsonian Museum Glass HUD Layer (keeps >=85% canvas unobstructed) */}
      {snapshot && (
        <div className="hud-layer">
          <TopBar
            lang={lang}
            activeMap={snapshot.activeMap}
            mode={snapshot.mode}
            allDescriptors={snapshot.allDescriptors}
            activeDrawer={activeDrawer}
            splitCompareEnabled={snapshot.splitCompare.enabled}
            cinemaClean={cinemaClean}
            muted={muted}
            volume={volume}
            onSelectMap={handleSelectMap}
            onSelectMode={handleSelectMode}
            onToggleLang={handleToggleLang}
            onToggleMute={handleToggleMute}
            onVolumeChange={handleVolumeChange}
            onToggleDrawer={handleToggleDrawer}
            onToggleSplitCompare={handleToggleSplitCompare}
            onToggleCinemaClean={handleToggleCinemaClean}
          />

          {/* Iconic Bottom-Left Mechanical Rolling Year Odometer (persists in Cinema Clean Mode) */}
          <OdometerHUD
            lang={lang}
            displayYear={snapshot.displayYear}
            activeMap={snapshot.activeMap}
            activeMapName={snapshot.activeMapName}
            eraTitle={snapshot.eraTitle}
            eraSubtitle={snapshot.eraSubtitle}
            macroPoint={currentMacroPoint}
            sagaAct={snapshot.sagaAct}
            cinemaClean={cinemaClean}
          />

          {/* Macro US Atlas: 9-Lens Floating Dial Bar + 34-City Search + 1776-2026 Scrubber */}
          {snapshot.activeMap === 'atlas' && !snapshot.isTransitioning && (
            <AtlasLensBar
              lang={lang}
              year={snapshot.year}
              playing={snapshot.playing}
              activeLens={snapshot.activeLens}
              lenses={ATLAS_LENSES}
              cities={US_CITIES_DATA}
              selectedCityId={snapshot.selectedCityId}
              onSelectLens={handleSelectLens}
              onScrubYear={handleScrubYear}
              onTogglePlay={handleTogglePlay}
              onStartSaga={handleStartSaga}
              onSelectCity={handleSelectCity}
              onEnterDiorama={handleEnterDiorama}
            />
          )}

          {/* Micro-Diorama Explorer: Compact Scrubber + 5 Magnetic Era Nodes + 4 Camera Presets */}
          {snapshot.activeMap !== 'atlas' &&
            snapshot.mode === 'explorer' &&
            snapshot.activeDescriptor &&
            !snapshot.splitCompare.enabled &&
            !snapshot.isTransitioning && (
              <MicroTimelineBar
                lang={lang}
                descriptor={snapshot.activeDescriptor}
                normalizedT={snapshot.normalizedT}
                eraFloat={snapshot.eraFloat}
                playing={snapshot.playing}
                playbackSpeed={snapshot.overrides.playbackSpeed}
                activePreset={snapshot.activePreset}
                showHotspots={snapshot.overrides.showHotspots}
                onScrubNormalizedT={handleScrubNormalizedT}
                onSelectEraIndex={handleJumpEraIndex}
                onTogglePlay={handleTogglePlay}
                onCycleSpeed={handleCycleSpeed}
                onSelectPreset={handleSelectPreset}
                onToggleHotspots={handleToggleHotspots}
              />
            )}

          {/* 3D Story Hotspots, Vignette Card, Split-Era Curtain, Studio Drawer, Minimap & Telemetry */}
          <CityInspectorOverlays
            lang={lang}
            mode={snapshot.mode}
            activeMap={snapshot.activeMap}
            year={snapshot.displayYear}
            activeDescriptor={snapshot.activeDescriptor}
            allDescriptors={snapshot.allDescriptors}
            overrides={snapshot.overrides}
            splitCompare={snapshot.splitCompare}
            projectedHotspots={snapshot.projectedHotspots}
            projectedCities={snapshot.projectedCities}
            selectedHotspotId={snapshot.selectedHotspotId}
            hoveredBeaconId={snapshot.hoveredBeaconId}
            studioOpen={activeDrawer === 'studio'}
            rightDrawerOpen={activeDrawer !== 'none'}
            cinemaClean={cinemaClean}
            routeTelemetry={snapshot.routeTelemetry}
            currentMacroPoint={currentMacroPoint}
            popCenters={US_MEAN_POP_CENTER}
            cities={US_CITIES_DATA}
            handoffNoticeVisible={handoffNoticeVisible}
            onSelectHotspot={handleSelectHotspot}
            onJumpEraIndex={handleJumpEraIndex}
            onSelectCity={handleSelectCity}
            onEnterDiorama={handleEnterDiorama}
            onUpdateOverrides={handleUpdateOverrides}
            onResetOverrides={handleResetOverrides}
            onUpdateSplitCompare={handleUpdateSplitCompare}
            onCloseStudio={() => setActiveDrawer('none')}
            onResumeCinema={handleResumeCinema}
          />

          {/* Right Collapsible Almanac & Bidirectional Data Charts Drawer (rendered last + z-index 40) */}
          {activeDrawer === 'almanac' && !cinemaClean && (
            <AlmanacDrawer
              lang={lang}
              year={snapshot.displayYear}
              activeTab={almanacTab}
              macroSeries={US_MACRO_SERIES}
              currentMacroPoint={currentMacroPoint}
              cities={US_CITIES_DATA}
              selectedCityId={snapshot.selectedCityId}
              turningPoints={US_TURNING_POINTS}
              sources={PRIMARY_SOURCES_ALMANAC}
              onChangeTab={setAlmanacTab}
              onScrubYear={handleScrubYear}
              onSelectCity={handleSelectCity}
              onEnterDiorama={handleEnterDiorama}
              onJumpTurningPoint={handleJumpTurningPoint}
              onClose={() => setActiveDrawer('none')}
            />
          )}
        </div>
      )}
    </main>
  );
};

export default App;
