import type { MapFactoryRegistry } from '../core/contracts';
import { createAtlasScene } from './MacroUSAtlasScene';
import { createNewYorkHarborMap } from './maps/NewYorkHarborMap';
import { createWashingtonMallMap } from './maps/WashingtonMallMap';
import { createWesternCrossingMap } from './maps/WesternCrossingMap';
import { createCapeCanaveralMap } from './maps/CapeCanaveralMap';

export { createAtlasScene };

/**
 * Central 4-Flagship Micro-Diorama Registry for Chronicle of America: 1776–2026.
 * Matched 1:1 with SceneTransitionDirector & App.tsx.
 */
export function createMicroMapRegistry(): MapFactoryRegistry {
  return {
    nyc: createNewYorkHarborMap,
    dc: createWashingtonMallMap,
    western: createWesternCrossingMap,
    canaveral: createCapeCanaveralMap,
  };
}
