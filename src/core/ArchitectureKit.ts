import * as THREE from 'three';
import type { DisposableScope } from './DisposableScope';
import type { ResinMaterialKit } from './ResinMaterialKit';
import type { TextureSurfaceId } from './contracts';

// Deterministic lightweight PRNG for procedural building/tree variation
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ColonialHouseOptions {
  width?: number;
  depth?: number;
  height?: number;
  roofStyle?: 'gable' | 'dutch_stepped' | 'gambrel';
  wallSurface?: TextureSurfaceId;
  wallColor?: THREE.ColorRepresentation;
  roofColor?: THREE.ColorRepresentation;
  awningColor?: THREE.ColorRepresentation;
  hasChimney?: boolean;
  hasDormers?: boolean;
  seed?: number;
}

export interface ArtDecoTowerOptions {
  width?: number;
  depth?: number;
  height?: number;
  tiers?: number;
  surface?: TextureSurfaceId;
  color?: THREE.ColorRepresentation;
  crownColor?: THREE.ColorRepresentation;
  hasSpire?: boolean;
  hasWaterTower?: boolean;
  seed?: number;
}

export interface ModernSkyscraperOptions {
  width?: number;
  depth?: number;
  height?: number;
  style?: 'chamfered_spire' | 'twin_fluted' | 'stepped_glass' | 'cantilever';
  glassTint?: THREE.ColorRepresentation;
  frameColor?: THREE.ColorRepresentation;
  spireHeight?: number;
  seed?: number;
}

export interface ClassicalMonumentOptions {
  width?: number;
  depth?: number;
  height?: number;
  columnsX?: number;
  columnsZ?: number;
  hasDome?: boolean;
  domeHeight?: number;
  domeRadius?: number;
  hasPediment?: boolean;
  marbleColor?: THREE.ColorRepresentation;
}

export interface BridgeSpanOptions {
  style: 'suspension' | 'timber_trestle' | 'overpass';
  length: number;
  width: number;
  deckHeight: number;
  towerHeight?: number;
  color?: THREE.ColorRepresentation;
  lightColor?: THREE.ColorRepresentation;
}

export interface AerospaceGantryOptions {
  height: number;
  baseWidth?: number;
  color?: THREE.ColorRepresentation;
  style?: 'red_umbilical' | 'steel_catch' | 'early_gantry';
  armCount?: number;
}

export interface FlockedTreeOptions {
  height?: number;
  canopyRadius?: number;
  trunkColor?: THREE.ColorRepresentation;
  foliageColor?: THREE.ColorRepresentation;
  tipColor?: THREE.ColorRepresentation;
  clusters?: number;
  seed?: number;
  hasLantern?: boolean;
  isPalm?: boolean;
}

export interface ScaffoldingFootprint {
  x: number;
  y?: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  eraTrigger?: number;
}

export interface ScaffoldingRigHandle {
  group: THREE.Group;
  update(scaffoldProgress: number, buildProgress: number, activeMask?: number): void;
}

export interface TowerCraneHandle {
  group: THREE.Group;
  update(wallTime: number, activeFactor: number): void;
}

export type VehicleKind =
  | 'sailing_ship'
  | 'steam_locomotive'
  | 'wagon'
  | 'yellow_cab'
  | 'model_t'
  | 'streamliner_car'
  | 'electric_ferry'
  | 'bus';

export interface WeatherParticleRigHandle {
  group: THREE.Group;
  update(
    wallTime: number,
    dt: number,
    mode: 'none' | 'rain' | 'snow' | 'blossom' | 'dust',
    intensity: number,
    center?: THREE.Vector3
  ): void;
}

export interface DroneConstellationHandle {
  group: THREE.Group;
  update(wallTime: number, visibility: number): void;
}

export interface FireworksRigHandle {
  group: THREE.Group;
  update(wallTime: number, intensity: number, onBurst?: (intensity: number) => void): void;
}

/**
 * Rich procedural compound geometry kit ("No Plain Boxes").
 * Every architectural builder produces beveled sills, cornices, recessed glowing bays,
 * roof gables/setbacks/domes, flocked multi-cluster trees, instanced golden scaffolding,
 * animated cranes, contact AO footprints, and miniature vehicles — all strictly tracked
 * in the caller's DisposableScope.
 */
export class ArchitectureKit {
  public readonly materials: ResinMaterialKit;

  constructor(materials: ResinMaterialKit) {
    this.materials = materials;
  }

  // --------------------------------------------------------------------------
  // Contact Shadow & Ground Light Pool Helpers
  // --------------------------------------------------------------------------

  public createContactShadow(
    width: number,
    depth: number,
    opacity = 0.62,
    scope?: DisposableScope
  ): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(width * 1.24, depth * 1.24);
    geo.rotateX(-Math.PI / 2);
    scope?.trackGeometry(geo);
    const mat = this.materials.createContactAOMaterial(opacity, scope);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.02;
    mesh.renderOrder = 1;
    return mesh;
  }

  public createLightPool(
    radius: number,
    color: THREE.ColorRepresentation = '#ffc670',
    opacity = 0.55,
    scope?: DisposableScope
  ): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(radius * 2, radius * 2);
    geo.rotateX(-Math.PI / 2);
    scope?.trackGeometry(geo);
    const mat = this.materials.createLightPoolMaterial(color, opacity, scope);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.035;
    mesh.renderOrder = 2;
    return mesh;
  }

  // --------------------------------------------------------------------------
  // 1. Colonial & Historic American House (Gable / Dutch Stepped / Gambrel)
  // --------------------------------------------------------------------------

  public createColonialHouse(
    opts: ColonialHouseOptions = {},
    scope?: DisposableScope
  ): THREE.Group {
    const w = opts.width ?? 2.2;
    const d = opts.depth ?? 2.8;
    const h = opts.height ?? 2.1;
    const roofStyle = opts.roofStyle ?? 'gable';
    const surface = opts.wallSurface ?? 'colonial_brick';
    const rng = mulberry32(opts.seed ?? 1776);

    const group = new THREE.Group();

    const plinthMat = this.materials.createSurfaceMaterial('limestone', { color: '#9c9284' }, scope);
    const wallMat = this.materials.createSurfaceMaterial(
      surface,
      {
        color: opts.wallColor ?? (surface === 'colonial_brick' ? '#c86e52' : '#ded4c2'),
        repeat: [Math.max(1, Math.round(w * 0.7)), Math.max(1, Math.round(h * 0.7))],
      },
      scope
    );
    const trimMat = this.materials.createResinMaterial({ color: '#e6dcc8', dryBrushStrength: 0.16 }, scope);
    const roofMat = this.materials.createResinMaterial(
      {
        surface: 'timber_plank',
        color: opts.roofColor ?? (roofStyle === 'dutch_stepped' ? '#6c4234' : '#4a433e'),
        roughness: 0.86,
        rimStrength: 0.28,
      },
      scope
    );
    const winMat = this.materials.createWindowMaterial('colonial', '#fff6e4', 2.2, scope);

    // Stone foundation plinth
    const plinthH = 0.22;
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, plinthH, d + 0.14), plinthMat);
    plinth.position.y = plinthH * 0.5;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);

    // Main masonry/clapboard body
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    body.position.y = plinthH + h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Dentil cornice band beneath eaves
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, 0.12, d + 0.22), trimMat);
    cornice.position.y = plinthH + h + 0.04;
    cornice.castShadow = true;
    group.add(cornice);

    // Pitched Roof (Extruded triangular prism + optional Dutch stepped gable parapet)
    const roofH = h * (roofStyle === 'gambrel' ? 0.58 : 0.52);
    const roofShape = new THREE.Shape();
    const hw = w * 0.5 + 0.16;
    if (roofStyle === 'gambrel') {
      roofShape.moveTo(-hw, 0);
      roofShape.lineTo(-hw * 0.72, roofH * 0.65);
      roofShape.lineTo(0, roofH);
      roofShape.lineTo(hw * 0.72, roofH * 0.65);
      roofShape.lineTo(hw, 0);
    } else {
      roofShape.moveTo(-hw, 0);
      roofShape.lineTo(0, roofH);
      roofShape.lineTo(hw, 0);
    }
    roofShape.closePath();

    const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
      depth: d + 0.28,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 2,
    });
    roofGeo.translate(0, plinthH + h + 0.08, -(d + 0.28) * 0.5);
    const roofMesh = new THREE.Mesh(roofGeo, roofMat);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    group.add(roofMesh);

    // Iconic Dutch stepped brick gable ends (1776 Lower Manhattan signature)
    if (roofStyle === 'dutch_stepped') {
      const steps = 4;
      for (const zSign of [-1, 1]) {
        for (let s = 0; s < steps; s++) {
          const frac = s / steps;
          const sw = w * (1 - frac * 0.78);
          const sh = (roofH / steps) * 1.15;
          const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, 0.14), wallMat);
          stepMesh.position.set(0, plinthH + h + 0.08 + frac * roofH + sh * 0.45, zSign * (d * 0.5 + 0.05));
          stepMesh.castShadow = true;
          group.add(stepMesh);

          const cap = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.08, 0.05, 0.18), trimMat);
          cap.position.set(0, stepMesh.position.y + sh * 0.5 + 0.02, stepMesh.position.z);
          group.add(cap);
        }
      }
    }

    // Recessed glowing windows with projecting lintels & sills on front & back
    const winCols = Math.max(2, Math.round(w / 0.85));
    const winRows = Math.max(1, Math.round(h / 1.05));
    const winW = Math.min(0.42, (w * 0.62) / winCols);
    const winH = Math.min(0.56, (h * 0.56) / winRows);

    const frameGeo = new THREE.BoxGeometry(winW + 0.08, winH + 0.08, 0.07);
    const paneGeo = new THREE.PlaneGeometry(winW, winH);
    const sillGeo = new THREE.BoxGeometry(winW + 0.14, 0.06, 0.12);

    for (const zSign of [-1, 1]) {
      for (let r = 0; r < winRows; r++) {
        const wy = plinthH + (r + 0.55) * (h / winRows);
        for (let c = 0; c < winCols; c++) {
          const wx = ((c + 0.5) / winCols - 0.5) * (w * 0.76);
          if (r === 0 && zSign === 1 && c === Math.floor(winCols / 2)) {
            // Paneled front doorway with warm fanlight
            const door = new THREE.Mesh(new THREE.BoxGeometry(winW * 1.15, winH * 1.35, 0.09), roofMat);
            door.position.set(wx, plinthH + winH * 0.68, zSign * (d * 0.5 + 0.02));
            group.add(door);
            continue;
          }
          const frame = new THREE.Mesh(frameGeo, trimMat);
          frame.position.set(wx, wy, zSign * (d * 0.5 + 0.01));
          group.add(frame);

          const pane = new THREE.Mesh(paneGeo, winMat);
          pane.position.set(wx, wy, zSign * (d * 0.5 + 0.05));
          if (zSign < 0) pane.rotation.y = Math.PI;
          group.add(pane);

          const sill = new THREE.Mesh(sillGeo, plinthMat);
          sill.position.set(wx, wy - winH * 0.52, zSign * (d * 0.5 + 0.05));
          group.add(sill);
        }
      }
    }

    // Optional striped colonial shop awning & glowing storefront transom
    if (opts.awningColor) {
      const awningMat = this.materials.createResinMaterial({ color: opts.awningColor, roughness: 0.85 }, scope);
      const awning = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.08, 0.52), awningMat);
      awning.position.set(0, plinthH + h * 0.42, d * 0.5 + 0.24);
      awning.rotation.x = 0.28;
      awning.castShadow = true;
      group.add(awning);

      const shopGlowMat = this.materials.createEmissiveMaterial('#ffca72', 1.85, scope);
      const shopBay = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.72, Math.min(0.62, h * 0.30)), shopGlowMat);
      shopBay.position.set(0, plinthH + Math.min(0.36, h * 0.19), d * 0.5 + 0.055);
      group.add(shopBay);
    }

    // Optional dormer windows piercing roof
    if (opts.hasDormers ?? rng() > 0.4) {
      for (const xOff of [-w * 0.22, w * 0.22]) {
        const dormer = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.48), trimMat);
        dormer.position.set(xOff, plinthH + h + roofH * 0.44, d * 0.25);
        dormer.castShadow = true;
        group.add(dormer);
        const dPane = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.30), winMat);
        dPane.position.set(xOff, dormer.position.y, d * 0.25 + 0.25);
        group.add(dPane);
      }
    }

    // Brick chimney with clay flue cap
    if (opts.hasChimney ?? true) {
      const chH = roofH + 0.55;
      const chim = new THREE.Mesh(new THREE.BoxGeometry(0.36, chH, 0.36), wallMat);
      chim.position.set(w * 0.28, plinthH + h + chH * 0.42, -d * 0.22);
      chim.castShadow = true;
      group.add(chim);
      const flue = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.16, 8), plinthMat);
      flue.position.set(chim.position.x, chim.position.y + chH * 0.5 + 0.08, chim.position.z);
      group.add(flue);
    }

    group.add(this.createContactShadow(w, d, 0.58, scope));
    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // 2. Art Deco Setback Skyscraper (1920s-1930s)
  // --------------------------------------------------------------------------

  public createArtDecoTower(
    opts: ArtDecoTowerOptions = {},
    scope?: DisposableScope
  ): THREE.Group {
    const w = opts.width ?? 3.4;
    const d = opts.depth ?? 3.4;
    const totalH = opts.height ?? 11.5;
    const tiers = opts.tiers ?? 3;

    const group = new THREE.Group();
    const stoneMat = this.materials.createSurfaceMaterial(
      opts.surface ?? 'deco_terracotta',
      { color: opts.color ?? '#d4c3a4', repeat: [2, 3] },
      scope
    );
    const brassMat = this.materials.createBrassMaterial(scope);
    const winMat = this.materials.createWindowMaterial('deco', '#ffe9c2', 1.65, scope);
    const crownGlowMat = this.materials.createEmissiveMaterial(opts.crownColor ?? '#ffd17a', 1.48, scope);
    const hvacMat = this.materials.createResinMaterial({ color: '#646970', roughness: 0.72, metalness: 0.28 }, scope);

    // Monumental lobby podium with recessed arched entryway & warm lobby transom glow
    const podiumH = Math.min(2.2, totalH * 0.22);
    const podium = new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, podiumH, d * 1.06), stoneMat);
    podium.position.y = podiumH * 0.5;
    podium.castShadow = true;
    podium.receiveShadow = true;
    group.add(podium);

    // Warm recessed bronze-framed Art Deco lobby bays on front & back
    const lobbyGlowMat = this.materials.createEmissiveMaterial('#ffd082', 1.65, scope);
    for (const sz of [-1, 1]) {
      const lobbyBay = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.58, podiumH * 0.56), lobbyGlowMat);
      lobbyBay.position.set(0, podiumH * 0.42, sz * (d * 0.532));
      if (sz < 0) lobbyBay.rotation.y = Math.PI;
      group.add(lobbyBay);
    }

    const brassBand = new THREE.Mesh(new THREE.BoxGeometry(w * 1.1, 0.14, d * 1.1), brassMat);
    brassBand.position.y = podiumH + 0.04;
    group.add(brassBand);

    // Stepped Ziggurat Tiers with vertical corner pilasters + glowing window ribbons
    let curY = podiumH;
    const remH = totalH - podiumH;
    let topW = w;
    let topD = d;

    for (let t = 0; t < tiers; t++) {
      const shrink = Math.pow(0.76, t);
      const tw = w * shrink;
      const td = d * shrink;
      const th = remH * (t === 0 ? 0.48 : t === tiers - 1 ? 0.22 : 0.30 / Math.max(1, tiers - 2));
      topW = tw;
      topD = td;

      // Recessed glowing window core
      const winCore = new THREE.Mesh(new THREE.BoxGeometry(tw * 0.96, th * 0.92, td * 0.96), winMat);
      winCore.position.y = curY + th * 0.5;
      group.add(winCore);

      // Vertical masonry pilasters framing window bays (eliminates flat box look!)
      const pilasterCount = Math.max(3, Math.round(tw * 1.2));
      const pW = Math.min(0.24, tw * 0.12);
      for (let i = 0; i < pilasterCount; i++) {
        const frac = pilasterCount === 1 ? 0 : i / (pilasterCount - 1) - 0.5;
        const px = frac * (tw - pW);
        const pz = frac * (td - pW);

        // Front/Back pilasters
        for (const sz of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.BoxGeometry(pW, th + 0.14, 0.18), stoneMat);
          p.position.set(px, curY + th * 0.5 + 0.05, sz * (td * 0.5 - 0.04));
          p.castShadow = true;
          group.add(p);
        }
        // Left/Right pilasters
        for (const sx of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.BoxGeometry(0.18, th + 0.14, pW), stoneMat);
          p.position.set(sx * (tw * 0.5 - 0.04), curY + th * 0.5 + 0.05, pz);
          p.castShadow = true;
          group.add(p);
        }
      }

      // Stepped brass & terracotta cornice collar at each setback
      const cap = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.16, 0.16, td + 0.16), stoneMat);
      cap.position.y = curY + th + 0.06;
      cap.castShadow = true;
      group.add(cap);

      const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.04, 0.08, td + 0.04), crownGlowMat);
      glowStrip.position.y = curY + th - 0.06;
      group.add(glowStrip);

      curY += th;
    }

    // Art Deco stepped brass crown + illuminated needle spire
    const crownH = Math.min(1.6, totalH * 0.14);
    const crown = new THREE.Mesh(
      new THREE.CylinderGeometry(topW * 0.18, topW * 0.52, crownH, 4),
      brassMat
    );
    crown.rotation.y = Math.PI / 4;
    crown.position.y = curY + crownH * 0.5;
    crown.castShadow = true;
    group.add(crown);

    if (opts.hasSpire ?? true) {
      const spireH = totalH * 0.24;
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.16, spireH, 8), brassMat);
      spire.position.y = curY + crownH + spireH * 0.5;
      group.add(spire);

      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 10), crownGlowMat);
      beacon.position.y = curY + crownH + spireH + 0.06;
      group.add(beacon);
    }

    if (opts.hasWaterTower) {
      const wt = this.createWaterTower(scope);
      wt.position.set(w * 0.28, podiumH + remH * 0.48 + 0.1, d * 0.26);
      wt.scale.setScalar(0.65);
      group.add(wt);
    }

    // Miniature rooftop mechanical penthouse / HVAC units on primary setback terrace
    const terraceY = podiumH + remH * 0.48 + 0.14;
    const hvacA = new THREE.Mesh(new THREE.BoxGeometry(w * 0.18, 0.26, d * 0.16), hvacMat);
    hvacA.position.set(-w * 0.32, terraceY + 0.13, -d * 0.26);
    hvacA.castShadow = true;
    group.add(hvacA);
    const hvacB = new THREE.Mesh(new THREE.BoxGeometry(w * 0.12, 0.18, d * 0.14), hvacMat);
    hvacB.position.set(-w * 0.16, terraceY + 0.09, -d * 0.32);
    group.add(hvacB);

    group.add(this.createContactShadow(w * 1.1, d * 1.1, 0.65, scope));
    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // 3. Modern Glass & Steel Skyscraper (One WTC / Twin Towers / Contemporary)
  // --------------------------------------------------------------------------

  public createModernSkyscraper(
    opts: ModernSkyscraperOptions = {},
    scope?: DisposableScope
  ): THREE.Group {
    const w = opts.width ?? 3.0;
    const d = opts.depth ?? 3.0;
    const h = opts.height ?? 14.0;
    const style = opts.style ?? 'chamfered_spire';

    const group = new THREE.Group();
    const glassMat = this.materials.createWindowMaterial(
      'modern',
      opts.glassTint ?? '#b8d4e8',
      1.42,
      scope
    );
    const frameMat = this.materials.createResinMaterial(
      {
        color: opts.frameColor ?? '#92a3b4',
        roughness: 0.38,
        metalness: 0.64,
        dryBrushStrength: 0.12,
      },
      scope
    );
    const roofDeckMat = this.materials.createResinMaterial(
      { color: '#39414a', roughness: 0.82, metalness: 0.18 },
      scope
    );
    const hvacMat = this.materials.createResinMaterial(
      { color: '#6b7580', roughness: 0.64, metalness: 0.36 },
      scope
    );
    const beaconMat = this.materials.createEmissiveMaterial('#ffebc4', 1.38, scope);
    const redBeaconMat = this.materials.createEmissiveMaterial('#ff4842', 2.4, scope);

    // Podium base with warm architectural glass lobby strip
    const baseH = Math.min(1.8, h * 0.14);
    const podium = new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, baseH, d * 1.06), frameMat);
    podium.position.y = baseH * 0.5;
    podium.castShadow = true;
    podium.receiveShadow = true;
    group.add(podium);

    const lobbyStripMat = this.materials.createEmissiveMaterial('#ffe2ad', 1.45, scope);
    const lobbyBand = new THREE.Mesh(new THREE.BoxGeometry(w * 1.07, baseH * 0.42, d * 1.07), lobbyStripMat);
    lobbyBand.position.y = baseH * 0.36;
    group.add(lobbyBand);

    const shaftH = h - baseH;

    if (style === 'chamfered_spire') {
      // Faceted chamfered octagonal-prism shaft (evocative of One WTC)
      const geo = new THREE.CylinderGeometry(
        Math.min(w, d) * 0.52,
        Math.min(w, d) * 0.68,
        shaftH,
        8,
        1
      );
      geo.rotateY(Math.PI / 8);
      const shaft = new THREE.Mesh(geo, glassMat);
      shaft.position.y = baseH + shaftH * 0.5;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      // Glowing parapet ring + communication spire
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(Math.min(w, d) * 0.55, Math.min(w, d) * 0.55, 0.22, 8),
        frameMat
      );
      ring.rotation.y = Math.PI / 8;
      ring.position.y = h + 0.08;
      group.add(ring);

      const ringGlow = new THREE.Mesh(
        new THREE.TorusGeometry(Math.min(w, d) * 0.42, 0.06, 8, 16),
        beaconMat
      );
      ringGlow.rotation.x = Math.PI / 2;
      ringGlow.position.y = h + 0.24;
      group.add(ringGlow);

      const spireH = opts.spireHeight ?? h * 0.28;
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.14, spireH, 8), frameMat);
      spire.position.y = h + 0.22 + spireH * 0.5;
      group.add(spire);

      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), beaconMat);
      tip.position.y = h + 0.22 + spireH + 0.08;
      group.add(tip);
    } else if (style === 'twin_fluted') {
      // Fluted modernist aluminum tridents + mechanical floor dark bands (1976 tribute)
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(w, shaftH, d), glassMat);
      shaft.position.y = baseH + shaftH * 0.5;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      // Fine vertical aluminum fins
      const finCount = 6;
      for (let i = 0; i < finCount; i++) {
        const f = (i / (finCount - 1) - 0.5) * (w * 0.92);
        for (const sz of [-1, 1]) {
          const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, shaftH, 0.08), frameMat);
          fin.position.set(f, baseH + shaftH * 0.5, sz * (d * 0.5 + 0.02));
          group.add(fin);
        }
      }
      // Mechanical floor sky-lobby bands at 38% and 74%
      for (const frac of [0.38, 0.74, 0.98]) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.28, d + 0.08), frameMat);
        band.position.y = baseH + shaftH * frac;
        group.add(band);
      }
      if (opts.spireHeight && opts.spireHeight > 0) {
        const ant = new THREE.Mesh(
          new THREE.CylinderGeometry(0.03, 0.11, opts.spireHeight, 8),
          frameMat
        );
        ant.position.y = h + opts.spireHeight * 0.5;
        group.add(ant);
        const redTip = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), redBeaconMat);
        redTip.position.y = h + opts.spireHeight + 0.05;
        group.add(redTip);
      }
    } else {
      // Stepped or cantilevered modern glass tower with mullion frames
      const segs = 2;
      let y = baseH;
      for (let s = 0; s < segs; s++) {
        const sw = w * (s === 0 ? 1.0 : 0.78);
        const sd = d * (s === 0 ? 1.0 : 0.78);
        const sh = shaftH * (s === 0 ? 0.62 : 0.38);
        const offsetX = style === 'cantilever' && s === 1 ? w * 0.1 : 0;
        const box = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sd), glassMat);
        box.position.set(offsetX, y + sh * 0.5, 0);
        box.castShadow = true;
        box.receiveShadow = true;
        group.add(box);

        // Floor slab horizontal louvers
        const slabCount = Math.max(3, Math.round(sh / 1.5));
        for (let k = 1; k <= slabCount; k++) {
          const slab = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.08, 0.09, sd + 0.08), frameMat);
          slab.position.set(offsetX, y + (k / slabCount) * sh, 0);
          group.add(slab);
        }
        y += sh;
      }
      // Architectural recessed dark roof deck + penthouse bulkhead + HVAC chillers (no blown-out white roof!)
      const topW = w * 0.78;
      const topD = d * 0.78;
      const topOffX = style === 'cantilever' ? w * 0.1 : 0;
      const roofPad = new THREE.Mesh(new THREE.BoxGeometry(topW * 0.94, 0.12, topD * 0.94), roofDeckMat);
      roofPad.position.set(topOffX, y + 0.06, 0);
      group.add(roofPad);

      const penthouse = new THREE.Mesh(new THREE.BoxGeometry(topW * 0.44, 0.42, topD * 0.42), frameMat);
      penthouse.position.set(topOffX - topW * 0.12, y + 0.31, -topD * 0.08);
      penthouse.castShadow = true;
      group.add(penthouse);

      const hvacUnit1 = new THREE.Mesh(new THREE.BoxGeometry(topW * 0.22, 0.22, topD * 0.18), hvacMat);
      hvacUnit1.position.set(topOffX + topW * 0.22, y + 0.21, topD * 0.18);
      group.add(hvacUnit1);

      const hvacUnit2 = new THREE.Mesh(new THREE.BoxGeometry(topW * 0.16, 0.18, topD * 0.20), hvacMat);
      hvacUnit2.position.set(topOffX + topW * 0.20, y + 0.19, -topD * 0.18);
      group.add(hvacUnit2);

      // Subtle architectural perimeter crown accent rim
      const crownTrim = new THREE.Mesh(new THREE.BoxGeometry(topW * 0.98, 0.05, topD * 0.98), beaconMat);
      crownTrim.position.set(topOffX, y + 0.02, 0);
      group.add(crownTrim);
    }

    group.add(this.createContactShadow(w * 1.15, d * 1.15, 0.65, scope));
    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // 4. Classical Marble Monument / Capitol / Temple Colonnade
  // --------------------------------------------------------------------------

  public createClassicalMonument(
    opts: ClassicalMonumentOptions = {},
    scope?: DisposableScope
  ): THREE.Group {
    const w = opts.width ?? 6.5;
    const d = opts.depth ?? 4.2;
    const h = opts.height ?? 2.8;
    const colsX = opts.columnsX ?? 8;
    const colsZ = opts.columnsZ ?? 5;

    const group = new THREE.Group();
    const marbleMat = this.materials.createSurfaceMaterial(
      'marble',
      { color: opts.marbleColor ?? '#ede7dc', roughness: 0.62 },
      scope
    );
    const cellaGlowMat = this.materials.createEmissiveMaterial('#ffdfb0', 1.45, scope);

    // 3-step marble stylobate podium
    const stepH = 0.22;
    for (let s = 0; s < 3; s++) {
      const shrink = s * 0.28;
      const step = new THREE.Mesh(
        new THREE.BoxGeometry(w + 1.0 - shrink, stepH, d + 1.0 - shrink),
        marbleMat
      );
      step.position.y = s * stepH + stepH * 0.5;
      step.castShadow = true;
      step.receiveShadow = true;
      group.add(step);
    }
    const floorY = stepH * 3;

    // Inner sanctum / cella bathed in warm interior museum light
    const cella = new THREE.Mesh(new THREE.BoxGeometry(w * 0.74, h * 0.88, d * 0.68), marbleMat);
    cella.position.y = floorY + h * 0.44;
    cella.castShadow = true;
    cella.receiveShadow = true;
    group.add(cella);

    const innerGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(w * 0.54, h * 0.56),
      cellaGlowMat
    );
    innerGlow.position.set(0, floorY + h * 0.42, d * 0.345);
    group.add(innerGlow);

    // Perimeter fluted Doric colonnade
    const colGeo = new THREE.CylinderGeometry(0.11, 0.135, h * 0.88, 10);
    const capGeo = new THREE.BoxGeometry(0.32, 0.10, 0.32);

    const placeColumn = (x: number, z: number) => {
      const col = new THREE.Mesh(colGeo, marbleMat);
      col.position.set(x, floorY + h * 0.44, z);
      col.castShadow = true;
      group.add(col);
      const cap = new THREE.Mesh(capGeo, marbleMat);
      cap.position.set(x, floorY + h * 0.88 + 0.04, z);
      group.add(cap);
    };

    for (let i = 0; i < colsX; i++) {
      const x = (i / (colsX - 1) - 0.5) * (w - 0.3);
      placeColumn(x, d * 0.5 - 0.16);
      placeColumn(x, -(d * 0.5 - 0.16));
    }
    for (let j = 1; j < colsZ - 1; j++) {
      const z = (j / (colsZ - 1) - 0.5) * (d - 0.32);
      placeColumn(w * 0.5 - 0.16, z);
      placeColumn(-(w * 0.5 - 0.16), z);
    }

    // Entablature & stepped cornice attic
    const entH = 0.44;
    const ent = new THREE.Mesh(new THREE.BoxGeometry(w + 0.36, entH, d + 0.36), marbleMat);
    ent.position.y = floorY + h * 0.90 + entH * 0.5;
    ent.castShadow = true;
    group.add(ent);

    const attic = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, 0.34, d * 0.86), marbleMat);
    attic.position.y = ent.position.y + entH * 0.5 + 0.17;
    attic.castShadow = true;
    group.add(attic);

    // Optional triangular Greek pediment on front facade
    if (opts.hasPediment) {
      const pedShape = new THREE.Shape();
      pedShape.moveTo(-w * 0.44, 0);
      pedShape.lineTo(0, h * 0.36);
      pedShape.lineTo(w * 0.44, 0);
      pedShape.closePath();
      const pedGeo = new THREE.ExtrudeGeometry(pedShape, {
        depth: 0.42,
        bevelEnabled: true,
        bevelSize: 0.04,
        bevelThickness: 0.04,
      });
      const ped = new THREE.Mesh(pedGeo, marbleMat);
      ped.position.set(0, ent.position.y + entH * 0.5, d * 0.5 - 0.22);
      ped.castShadow = true;
      group.add(ped);
    }

    // Optional ribbed neoclassical cast-iron dome (U.S. Capitol)
    if (opts.hasDome) {
      const dR = opts.domeRadius ?? Math.min(w, d) * 0.36;
      const dH = opts.domeHeight ?? h * 1.45;
      const drumY = attic.position.y + 0.17;

      // Peristyle drum
      const drumH = dH * 0.38;
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(dR, dR * 1.04, drumH, 20), marbleMat);
      drum.position.y = drumY + drumH * 0.5;
      drum.castShadow = true;
      group.add(drum);

      // Warm lit drum colonnade ring
      const drumGlow = new THREE.Mesh(
        new THREE.CylinderGeometry(dR * 0.92, dR * 0.92, drumH * 0.55, 16),
        cellaGlowMat
      );
      drumGlow.position.y = drumY + drumH * 0.52;
      group.add(drumGlow);

      // Ribbed hemispherical cupola
      const domeMesh = new THREE.Mesh(
        new THREE.SphereGeometry(dR * 0.96, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
        marbleMat
      );
      domeMesh.scale.y = (dH * 0.52) / dR;
      domeMesh.position.y = drumY + drumH;
      domeMesh.castShadow = true;
      group.add(domeMesh);

      // Tholos lantern + Statue of Freedom pinnacle
      const lanternY = drumY + drumH + dH * 0.50;
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(dR * 0.22, dR * 0.24, dH * 0.22, 10), cellaGlowMat);
      lantern.position.y = lanternY + dH * 0.11;
      group.add(lantern);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(dR * 0.26, dH * 0.18, 10), marbleMat);
      cap.position.y = lanternY + dH * 0.22 + dH * 0.09;
      group.add(cap);
    }

    group.add(this.createContactShadow(w + 1.2, d + 1.2, 0.56, scope));
    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // 5. Iconic Detail Props: Rooftop Water Tower, Fire Escape, Pier, Streetlamp
  // --------------------------------------------------------------------------

  public createWaterTower(scope?: DisposableScope): THREE.Group {
    const group = new THREE.Group();
    const woodMat = this.materials.createSurfaceMaterial('timber_plank', { color: '#9c7858' }, scope);
    const steelMat = this.materials.createResinMaterial({ color: '#3b3e42', metalness: 0.65, roughness: 0.45 }, scope);

    const legH = 0.75;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, legH, 6), steelMat);
        leg.position.set(sx * 0.28, legH * 0.5, sz * 0.28);
        group.add(leg);
      }
    }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.72, 14), woodMat);
    tank.position.y = legH + 0.36;
    tank.castShadow = true;
    group.add(tank);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.34, 14), steelMat);
    roof.position.y = legH + 0.72 + 0.17;
    roof.castShadow = true;
    group.add(roof);

    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  public createFireEscape(floors = 3, width = 0.9, scope?: DisposableScope): THREE.Group {
    const group = new THREE.Group();
    const ironMat = this.materials.createResinMaterial({ color: '#26292d', metalness: 0.7, roughness: 0.48 }, scope);
    const floorStep = 0.78;
    for (let f = 0; f < floors; f++) {
      const y = f * floorStep + 0.6;
      const plat = new THREE.Mesh(new THREE.BoxGeometry(width, 0.05, 0.34), ironMat);
      plat.position.set(0, y, 0.18);
      group.add(plat);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(width, 0.03, 0.03), ironMat);
      rail.position.set(0, y + 0.24, 0.34);
      group.add(rail);
      if (f < floors - 1) {
        const ladder = new THREE.Mesh(new THREE.BoxGeometry(0.05, floorStep * 1.15, 0.04), ironMat);
        ladder.position.set(0, y + floorStep * 0.5, 0.24);
        ladder.rotation.z = f % 2 === 0 ? 0.42 : -0.42;
        group.add(ladder);
      }
    }
    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  public createWoodenPier(length = 7.0, width = 2.0, scope?: DisposableScope): THREE.Group {
    const group = new THREE.Group();
    const woodMat = this.materials.createSurfaceMaterial(
      'timber_plank',
      { color: '#8f6c4c', repeat: [1, Math.max(1, Math.round(length * 0.4))] },
      scope
    );
    const darkWood = this.materials.createResinMaterial({ color: '#4d3a2c', roughness: 0.9 }, scope);

    const deck = new THREE.Mesh(new THREE.BoxGeometry(width, 0.18, length), woodMat);
    deck.position.set(0, 0.45, length * 0.5);
    deck.castShadow = true;
    deck.receiveShadow = true;
    group.add(deck);

    const bays = Math.max(3, Math.round(length / 1.5));
    const pileGeo = new THREE.CylinderGeometry(0.10, 0.11, 2.2, 8);
    const bollardGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.26, 8);

    for (let i = 0; i <= bays; i++) {
      const z = (i / bays) * length;
      for (const sx of [-1, 1]) {
        const x = sx * (width * 0.44);
        const pile = new THREE.Mesh(pileGeo, darkWood);
        pile.position.set(x, -0.5, z);
        group.add(pile);
        if (i % 2 === 0 || i === bays) {
          const bol = new THREE.Mesh(bollardGeo, darkWood);
          bol.position.set(x, 0.65, z);
          group.add(bol);
        }
      }
    }

    // Warm harbor lantern post at pier tip
    const lamp = this.createStreetLamp('colonial_lantern', scope);
    lamp.position.set(width * 0.34, 0.54, length - 0.35);
    group.add(lamp);

    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  public createStreetLamp(
    style: 'colonial_lantern' | 'gaslamp' | 'deco_globe' | 'highway_cobra' = 'gaslamp',
    scope?: DisposableScope
  ): THREE.Group {
    const group = new THREE.Group();
    const poleMat = this.materials.createResinMaterial(
      { color: style === 'highway_cobra' ? '#7b848c' : '#2a2d30', metalness: 0.72, roughness: 0.4 },
      scope
    );
    const h = style === 'highway_cobra' ? 2.4 : style === 'colonial_lantern' ? 1.55 : 1.85;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.055, h, 8), poleMat);
    pole.position.y = h * 0.5;
    group.add(pole);

    const glowCol =
      style === 'colonial_lantern'
        ? '#ffb356'
        : style === 'gaslamp'
          ? '#ffc673'
          : style === 'deco_globe'
            ? '#ffe6ad'
            : '#ffdc9e';
    const bulbMat = this.materials.createEmissiveMaterial(glowCol, 3.2, scope);

    if (style === 'highway_cobra') {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.045, 0.045), poleMat);
      arm.position.set(0.35, h - 0.05, 0);
      arm.rotation.z = 0.12;
      group.add(arm);
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.12), bulbMat);
      bulb.position.set(0.68, h - 0.04, 0);
      group.add(bulb);
    } else {
      const bulb = new THREE.Mesh(
        style === 'deco_globe'
          ? new THREE.SphereGeometry(0.12, 10, 10)
          : new THREE.CylinderGeometry(0.11, 0.07, 0.22, 6),
        bulbMat
      );
      bulb.position.y = h + 0.1;
      group.add(bulb);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.12, 6), poleMat);
      cap.position.y = h + 0.26;
      group.add(cap);
    }

    const pool = this.createLightPool(h * 1.05, glowCol, 0.28, scope);
    pool.position.set(style === 'highway_cobra' ? 0.65 : 0, 0.03, 0);
    group.add(pool);

    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // 6. Bridges: Suspension (Brooklyn), Timber Trestle (1869), Highway Overpass
  // --------------------------------------------------------------------------

  public createBridgeSpan(opts: BridgeSpanOptions, scope?: DisposableScope): THREE.Group {
    const group = new THREE.Group();
    const { style, length, width, deckHeight } = opts;

    if (style === 'suspension') {
      const towerH = opts.towerHeight ?? deckHeight + 5.8;
      const stoneMat = this.materials.createSurfaceMaterial('limestone', { color: opts.color ?? '#9d9385' }, scope);
      const steelMat = this.materials.createResinMaterial({ color: '#58626b', metalness: 0.65, roughness: 0.42 }, scope);
      const roadMat = this.materials.createSurfaceMaterial('asphalt', { color: '#464a50' }, scope);
      const lampMat = this.materials.createEmissiveMaterial(opts.lightColor ?? '#ffd382', 3.0, scope);

      // Deck
      const deck = new THREE.Mesh(new THREE.BoxGeometry(length, 0.34, width), roadMat);
      deck.position.y = deckHeight;
      deck.castShadow = true;
      deck.receiveShadow = true;
      group.add(deck);

      // Twin Gothic Masonry Towers (Brooklyn Bridge silhouette)
      const towerXs = [-length * 0.24, length * 0.24];
      for (const tx of towerXs) {
        // Three vertical stone piers creating double pointed gothic arches
        for (const tz of [-width * 0.42, 0, width * 0.42]) {
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.85, towerH, 0.48), stoneMat);
          pier.position.set(tx, towerH * 0.5, tz);
          pier.castShadow = true;
          group.add(pier);
        }
        // Upper gothic lintel & crown cornice
        const upper = new THREE.Mesh(new THREE.BoxGeometry(0.92, towerH * 0.24, width * 1.04), stoneMat);
        upper.position.set(tx, towerH * 0.86, 0);
        upper.castShadow = true;
        group.add(upper);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.24, width * 1.12), stoneMat);
        cap.position.set(tx, towerH + 0.12, 0);
        group.add(cap);
      }

      // Catenary Main Cables + Vertical Suspenders + Warm Bridge String Lights
      for (const sz of [-width * 0.46, width * 0.46]) {
        const pts: THREE.Vector3[] = [];
        const samples = 28;
        for (let i = 0; i <= samples; i++) {
          const u = i / samples;
          const x = (u - 0.5) * length;
          let y: number;
          if (x < towerXs[0]) {
            const p = (x + length * 0.5) / (towerXs[0] + length * 0.5);
            y = deckHeight + 0.3 + Math.pow(p, 1.5) * (towerH - deckHeight - 0.2);
          } else if (x > towerXs[1]) {
            const p = (length * 0.5 - x) / (length * 0.5 - towerXs[1]);
            y = deckHeight + 0.3 + Math.pow(p, 1.5) * (towerH - deckHeight - 0.2);
          } else {
            const m = (x - towerXs[0]) / (towerXs[1] - towerXs[0]) - 0.5;
            y = deckHeight + 0.65 + (m * m * 4.0) * (towerH - deckHeight - 0.55);
          }
          pts.push(new THREE.Vector3(x, y, sz));
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        const cableGeo = new THREE.TubeGeometry(curve, 36, 0.065, 6, false);
        group.add(new THREE.Mesh(cableGeo, steelMat));

        // Vertical suspenders + glowing necklace lamps
        for (let i = 2; i < samples - 1; i += 2) {
          const p = pts[i];
          const suspH = Math.max(0.2, p.y - deckHeight);
          const susp = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, suspH, 4), steelMat);
          susp.position.set(p.x, deckHeight + suspH * 0.5, sz);
          group.add(susp);

          const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 6), lampMat);
          bulb.position.set(p.x, p.y - 0.04, sz);
          group.add(bulb);
        }
      }
    } else if (style === 'timber_trestle') {
      // 1869 Frontier Cross-Braced Timber Canyon Trestle
      const woodMat = this.materials.createSurfaceMaterial('timber_plank', { color: opts.color ?? '#845d3c' }, scope);
      const railMat = this.materials.createResinMaterial({ color: '#5b6168', metalness: 0.78, roughness: 0.36 }, scope);

      const deck = new THREE.Mesh(new THREE.BoxGeometry(length, 0.26, width), woodMat);
      deck.position.y = deckHeight;
      deck.castShadow = true;
      group.add(deck);

      // Steel rails
      for (const rz of [-width * 0.28, width * 0.28]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.08, 0.08), railMat);
        rail.position.set(0, deckHeight + 0.16, rz);
        group.add(rail);
      }

      // Timber bents & X-bracing down into canyon
      const bents = Math.max(4, Math.round(length / 2.2));
      for (let i = 0; i <= bents; i++) {
        const x = (i / bents - 0.5) * (length * 0.92);
        for (const sz of [-1, 1]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, deckHeight + 0.8, 0.18), woodMat);
          post.position.set(x, deckHeight * 0.5 - 0.3, sz * width * 0.42);
          post.rotation.x = sz * 0.08;
          post.castShadow = true;
          group.add(post);
        }
        const cross = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, width * 1.15), woodMat);
        cross.position.set(x, deckHeight * 0.52, 0);
        group.add(cross);
      }
    } else {
      // Modern Sweeping Concrete Interstate Overpass Viaduct
      const concMat = this.materials.createSurfaceMaterial('limestone', { color: opts.color ?? '#b8b4aa' }, scope);
      const roadMat = this.materials.createSurfaceMaterial('asphalt', { color: '#3c4046' }, scope);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(length, 0.38, width), concMat);
      deck.position.y = deckHeight;
      deck.castShadow = true;
      deck.receiveShadow = true;
      group.add(deck);

      const top = new THREE.Mesh(new THREE.BoxGeometry(length, 0.06, width * 0.88), roadMat);
      top.position.y = deckHeight + 0.2;
      group.add(top);

      // Sculpted Y-piers
      const piers = Math.max(3, Math.round(length / 4.5));
      for (let i = 0; i < piers; i++) {
        const x = ((i + 0.5) / piers - 0.5) * (length * 0.86);
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, deckHeight, 10), concMat);
        col.position.set(x, deckHeight * 0.5, 0);
        col.castShadow = true;
        group.add(col);
        const hammerhead = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.45, width * 0.82), concMat);
        hammerhead.position.set(x, deckHeight - 0.25, 0);
        group.add(hammerhead);
      }
    }

    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // 7. Aerospace Open-Lattice Launch Gantry / Catch Tower
  // --------------------------------------------------------------------------

  public createAerospaceGantry(
    opts: AerospaceGantryOptions,
    scope?: DisposableScope
  ): THREE.Group {
    const group = new THREE.Group();
    const h = opts.height;
    const w = opts.baseWidth ?? 1.8;
    const style = opts.style ?? 'red_umbilical';

    const col =
      opts.color ??
      (style === 'red_umbilical' ? '#b83c2a' : style === 'steel_catch' ? '#4f5862' : '#8b8f94');
    const steelMat = this.materials.createResinMaterial(
      { color: col, metalness: 0.52, roughness: 0.46, dryBrushStrength: 0.14 },
      scope
    );
    const darkMat = this.materials.createResinMaterial({ color: '#2b3036', metalness: 0.6, roughness: 0.5 }, scope);
    const beaconMat = this.materials.createEmissiveMaterial('#ff4b3a', 3.4, scope);

    // 4 Corner columns
    const colGeo = new THREE.BoxGeometry(0.14, h, 0.14);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const c = new THREE.Mesh(colGeo, steelMat);
        c.position.set(sx * w * 0.5, h * 0.5, sz * w * 0.5);
        c.castShadow = true;
        group.add(c);
      }
    }

    // Horizontal lattice decks & diagonal cross-braces
    const levels = Math.max(4, Math.round(h / 1.5));
    const lvH = h / levels;
    const diagLen = Math.hypot(w, lvH);
    const diagAngle = Math.atan2(lvH, w);

    for (let i = 0; i <= levels; i++) {
      const y = i * lvH;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.08, w + 0.18), darkMat);
      deck.position.y = y;
      group.add(deck);

      if (i < levels) {
        const midY = y + lvH * 0.5;
        for (const sz of [-w * 0.5, w * 0.5]) {
          const brace = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 0.06, 0.06), steelMat);
          brace.position.set(0, midY, sz);
          brace.rotation.z = i % 2 === 0 ? diagAngle : -diagAngle;
          group.add(brace);
        }
        for (const sx of [-w * 0.5, w * 0.5]) {
          const brace = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, diagLen), steelMat);
          brace.position.set(sx, midY, 0);
          brace.rotation.x = i % 2 === 0 ? diagAngle : -diagAngle;
          group.add(brace);
        }
      }
    }

    // Umbilical swing arms or Mechazilla catch chopsticks
    const arms = opts.armCount ?? (style === 'steel_catch' ? 2 : 4);
    if (style === 'steel_catch') {
      // Twin massive catch arms near 78% height
      for (const sz of [-0.55, 0.55]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(w * 1.45, 0.22, 0.24), darkMat);
        arm.position.set(w * 0.95, h * 0.78, sz);
        arm.castShadow = true;
        group.add(arm);
      }
    } else {
      for (let a = 0; a < arms; a++) {
        const ay = h * (0.28 + (a / Math.max(1, arms)) * 0.58);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(w * 1.15, 0.12, 0.18), steelMat);
        arm.position.set(w * 0.85, ay, 0);
        group.add(arm);
      }
    }

    // Lightning mast & red aviation warning beacon
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.06, 2.2, 6), steelMat);
    mast.position.y = h + 1.1;
    group.add(mast);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), beaconMat);
    beacon.position.y = h + 2.25;
    group.add(beacon);

    group.add(this.createContactShadow(w * 1.8, w * 1.8, 0.62, scope));
    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // 8. Flocked Hand-Painted Resin Tree (Curved Trunk + Multi-Cluster Crown)
  // --------------------------------------------------------------------------

  public createFlockedResinTree(
    opts: FlockedTreeOptions = {},
    scope?: DisposableScope
  ): THREE.Group {
    const h = opts.height ?? 3.4;
    const r = opts.canopyRadius ?? 1.7;
    const rng = mulberry32(opts.seed ?? 42);
    const group = new THREE.Group();

    const barkMat = this.materials.createResinMaterial(
      {
        surface: 'timber_plank',
        color: opts.trunkColor ?? '#5b4331',
        roughness: 0.92,
        creviceStrength: 0.42,
      },
      scope
    );

    if (opts.isPalm) {
      // Coastal Florida Sabal / Coconut Palm (Cape Canaveral)
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3((rng() - 0.5) * 0.5, h * 0.35, (rng() - 0.5) * 0.5),
        new THREE.Vector3((rng() - 0.5) * 0.8, h * 0.72, (rng() - 0.5) * 0.8),
        new THREE.Vector3((rng() - 0.5) * 0.6, h, (rng() - 0.5) * 0.6),
      ]);
      const trunkGeo = new THREE.TubeGeometry(curve, 12, 0.14, 7, false);
      const trunk = new THREE.Mesh(trunkGeo, barkMat);
      trunk.castShadow = true;
      group.add(trunk);

      const top = curve.getPoint(1);
      const frondMat = this.materials.createResinMaterial(
        { color: opts.foliageColor ?? '#4d6f42', roughness: 0.82, rimStrength: 0.45, side: THREE.DoubleSide },
        scope
      );
      const frondCount = 7;
      for (let i = 0; i < frondCount; i++) {
        const ang = (i / frondCount) * Math.PI * 2 + rng() * 0.3;
        const frondCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(Math.cos(ang) * r * 0.55, 0.36, Math.sin(ang) * r * 0.55),
          new THREE.Vector3(Math.cos(ang) * r, -0.25, Math.sin(ang) * r),
        ]);
        const frondGeo = new THREE.TubeGeometry(frondCurve, 8, 0.08, 4, false);
        frondGeo.scale(1, 0.35, 1);
        const frond = new THREE.Mesh(frondGeo, frondMat);
        frond.position.copy(top);
        frond.castShadow = true;
        group.add(frond);
      }
      group.add(this.createContactShadow(r * 1.3, r * 1.3, 0.5, scope));
      scope?.trackObject(group, { trackMaterials: true });
      return group;
    }

    // Tapered organic curved trunk with buttress root flare
    const trunkTopY = h * 0.54;
    const leanX = (rng() - 0.5) * 0.35;
    const leanZ = (rng() - 0.5) * 0.35;
    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(leanX * 0.4, trunkTopY * 0.45, leanZ * 0.4),
      new THREE.Vector3(leanX, trunkTopY, leanZ),
    ]);
    const trunkGeo = new THREE.TubeGeometry(trunkCurve, 8, Math.max(0.11, h * 0.065), 7, false);
    // Taper trunk vertices radially from base flare to crown
    const pos = trunkGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const py = pos.getY(i);
      const t = Math.min(1, Math.max(0, py / trunkTopY));
      const flare = t < 0.25 ? 1.55 - t * 2.2 : 1.0 - t * 0.42;
      const center = trunkCurve.getPoint(t);
      pos.setX(i, center.x + (pos.getX(i) - center.x) * flare);
      pos.setZ(i, center.z + (pos.getZ(i) - center.z) * flare);
    }
    trunkGeo.computeVertexNormals();
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    group.add(trunk);

    // Flocked multi-cluster canopy with vertex-colored inner crevice shadow -> warm sunlit outer tips
    const baseCol = new THREE.Color(opts.foliageColor ?? '#4d6d3f');
    const deepCol = baseCol.clone().multiplyScalar(0.45);
    const tipCol = new THREE.Color(opts.tipColor ?? baseCol.clone().offsetHSL(0.03, 0.05, 0.14));
    const canopyMat = this.materials.createFoliageMaterial('#ffffff', scope);

    const clusterCount = opts.clusters ?? 7;
    for (let c = 0; c < clusterCount; c++) {
      const isCrownTop = c === 0;
      const ang = (c / Math.max(1, clusterCount - 1)) * Math.PI * 2 + rng() * 0.5;
      const dist = isCrownTop ? 0 : r * (0.36 + rng() * 0.34);
      const cr = r * (isCrownTop ? 0.68 : 0.44 + rng() * 0.22);
      const cx = leanX + Math.cos(ang) * dist;
      const cz = leanZ + Math.sin(ang) * dist;
      const cy = trunkTopY + (isCrownTop ? r * 0.58 : r * (0.14 + rng() * 0.42));

      const geo = new THREE.IcosahedronGeometry(cr, 2);
      const gPos = geo.attributes.position;
      const colors = new Float32Array(gPos.count * 3);
      const smoothNormals = new Float32Array(gPos.count * 3);
      const tmp = new THREE.Color();

      for (let i = 0; i < gPos.count; i++) {
        const vx = gPos.getX(i);
        const vy = gPos.getY(i);
        const vz = gPos.getZ(i);
        // Sculpt bumpy organic flocked-sponge silhouette
        const s1 = Math.sin(vx * 4.8 + c * 2.1);
        const c1 = Math.cos(vz * 4.4 + vy * 3.2);
        const s2 = Math.sin(vy * 7.2 + vx * 5.4);
        const bump = 1.0 + 0.14 * s1 * c1 + 0.06 * s2;
        const px = vx * bump;
        const py = vy * 0.82 * bump; // slightly flattened broad-canopy silhouette
        const pz = vz * bump;
        gPos.setXYZ(i, px, py, pz);

        // Smooth blended outward spherical/radial normals (eliminates non-indexed crystal faceting!)
        const nx = px + 0.14 * cr * Math.cos(vx * 4.8 + c * 2.1) * c1;
        const ny = py * 1.24 + 0.10 * cr * Math.cos(vy * 7.2 + vx * 5.4);
        const nz = pz - 0.14 * cr * s1 * Math.sin(vz * 4.4 + vy * 3.2);
        const invN = 1.0 / Math.max(1e-5, Math.hypot(nx, ny, nz));
        smoothNormals[i * 3] = nx * invN;
        smoothNormals[i * 3 + 1] = ny * invN;
        smoothNormals[i * 3 + 2] = nz * invN;

        // Dark mossy underside/core -> warm sunlit top edge
        const upFactor = Math.min(1, Math.max(0, (vy / cr + 0.85) * 0.62));
        tmp.copy(deepCol).lerp(baseCol, Math.min(1, upFactor * 1.4));
        if (upFactor > 0.65) {
          tmp.lerp(tipCol, (upFactor - 0.65) / 0.35);
        }
        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(smoothNormals, 3));

      const puff = new THREE.Mesh(geo, canopyMat);
      puff.position.set(cx, cy, cz);
      puff.castShadow = true;
      puff.receiveShadow = true;
      group.add(puff);
    }

    // Optional iconic anchor warm hanging lantern + pool beneath the tree
    if (opts.hasLantern) {
      const lanternMat = this.materials.createEmissiveMaterial('#ffb65c', 3.4, scope, false);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.6, 5), barkMat);
      cord.position.set(leanX + r * 0.45, trunkTopY + 0.1, leanZ + r * 0.35);
      group.add(cord);
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 0.24, 6), lanternMat);
      lantern.position.set(cord.position.x, trunkTopY - 0.25, cord.position.z);
      group.add(lantern);

      const pool = this.createLightPool(r * 1.85, '#ffbe68', 0.65, scope);
      group.add(pool);
    }

    group.add(this.createContactShadow(r * 2.1, r * 2.1, 0.62, scope));
    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  // --------------------------------------------------------------------------
  // 9. Instanced 3D Golden Scaffolding Cages & Slewing Construction Crane
  // --------------------------------------------------------------------------

  public createInstancedScaffoldingRig(
    footprints: ScaffoldingFootprint[],
    scope?: DisposableScope
  ): ScaffoldingRigHandle {
    const group = new THREE.Group();
    if (footprints.length === 0) {
      return { group, update: () => {} };
    }

    // Build a unit 1x1x1 open scaffolding cage geometry (4 corner poles + 2 perimeter ring rails)
    const poleMat = this.materials.createResinMaterial(
      {
        color: '#e5b962',
        emissive: '#946220',
        emissiveIntensity: 0.45,
        metalness: 0.68,
        roughness: 0.34,
        nightEmissive: false,
      },
      scope
    );

    // 12 struts per unit cage via InstancedMesh for minimal draw calls
    const maxInstances = footprints.length * 12;
    const strutGeo = new THREE.BoxGeometry(1, 1, 1);
    scope?.trackGeometry(strutGeo);
    const mesh = new THREE.InstancedMesh(strutGeo, poleMat, maxInstances);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);

    const dummy = new THREE.Object3D();
    const zeroScale = new THREE.Matrix4().makeScale(0, 0, 0);

    const update = (scaffoldProgress: number, _buildProgress: number, activeMask = 1.0) => {
      const visible = scaffoldProgress > 0.01 && activeMask > 0.01;
      group.visible = visible;
      if (!visible) return;

      const t = 0.055; // golden tube thickness
      let idx = 0;

      for (let i = 0; i < footprints.length; i++) {
        const fp = footprints[i];
        // Stagger per footprint slightly so scaffolding ripples organically across the city
        const stagger = (i % 5) * 0.04;
        const localP = Math.max(0, Math.min(1, (scaffoldProgress - stagger) / (1 - stagger)));
        if (localP <= 0.01) {
          for (let k = 0; k < 12; k++) mesh.setMatrixAt(idx++, zeroScale);
          continue;
        }

        const baseY = fp.y ?? 0;
        const curH = fp.height * Math.min(1.06, localP * 1.15);
        const w = fp.width + 0.34;
        const d = fp.depth + 0.34;

        // 4 vertical corner posts
        for (const sx of [-0.5, 0.5]) {
          for (const sz of [-0.5, 0.5]) {
            dummy.position.set(fp.x + sx * w, baseY + curH * 0.5, fp.z + sz * d);
            dummy.scale.set(t, curH, t);
            dummy.rotation.set(0, 0, 0);
            dummy.updateMatrix();
            mesh.setMatrixAt(idx++, dummy.matrix);
          }
        }

        // 2 horizontal perimeter collars (mid + top) = 8 horizontal bars
        for (const frac of [0.5, 0.96]) {
          const hy = baseY + curH * frac;
          for (const sz of [-0.5, 0.5]) {
            dummy.position.set(fp.x, hy, fp.z + sz * d);
            dummy.scale.set(w, t * 0.9, t * 0.9);
            dummy.updateMatrix();
            mesh.setMatrixAt(idx++, dummy.matrix);
          }
          for (const sx of [-0.5, 0.5]) {
            dummy.position.set(fp.x + sx * w, hy, fp.z);
            dummy.scale.set(t * 0.9, t * 0.9, d);
            dummy.updateMatrix();
            mesh.setMatrixAt(idx++, dummy.matrix);
          }
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
    };

    update(0, 0, 0);
    return { group, update };
  }

  public createTowerCrane(height = 9.0, jibLength = 6.0, scope?: DisposableScope): TowerCraneHandle {
    const group = new THREE.Group();
    const yellowMat = this.materials.createResinMaterial(
      { color: '#d89b38', metalness: 0.42, roughness: 0.45, dryBrushStrength: 0.14 },
      scope
    );
    const darkMat = this.materials.createResinMaterial({ color: '#2b2f35', metalness: 0.6, roughness: 0.45 }, scope);
    const warnMat = this.materials.createEmissiveMaterial('#ff5238', 3.0, scope, false);

    // Vertical mast
    const mast = new THREE.Mesh(new THREE.BoxGeometry(0.45, height, 0.45), yellowMat);
    mast.position.y = height * 0.5;
    mast.castShadow = true;
    group.add(mast);

    // Slewing upper assembly
    const slewGroup = new THREE.Group();
    slewGroup.position.y = height;
    group.add(slewGroup);

    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.68, 0.58), darkMat);
    cab.position.set(0.35, 0.2, 0);
    slewGroup.add(cab);

    const jib = new THREE.Mesh(new THREE.BoxGeometry(jibLength, 0.34, 0.34), yellowMat);
    jib.position.set(jibLength * 0.36, 0.45, 0);
    jib.castShadow = true;
    slewGroup.add(jib);

    const counterWeight = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.58, 0.56), darkMat);
    counterWeight.position.set(-jibLength * 0.22, 0.38, 0);
    slewGroup.add(counterWeight);

    const apex = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.2, 4), yellowMat);
    apex.position.y = 1.1;
    slewGroup.add(apex);

    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), warnMat);
    beacon.position.y = 1.78;
    slewGroup.add(beacon);

    // Hanging hoist cable + hook
    const hookGroup = new THREE.Group();
    hookGroup.position.set(jibLength * 0.55, 0.3, 0);
    slewGroup.add(hookGroup);

    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 2.2, 4), darkMat);
    cable.position.y = -1.1;
    hookGroup.add(cable);
    const load = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.42), yellowMat);
    load.position.y = -2.25;
    hookGroup.add(load);

    scope?.trackObject(group, { trackMaterials: true });

    const update = (wallTime: number, activeFactor: number) => {
      group.visible = activeFactor > 0.02;
      if (!group.visible) return;
      const ease = activeFactor * activeFactor * (3 - 2 * activeFactor);
      group.scale.set(1, Math.max(0.05, ease), 1);
      slewGroup.rotation.y = Math.sin(wallTime * 0.55) * 1.15;
      hookGroup.position.x = jibLength * (0.35 + 0.35 * (Math.sin(wallTime * 0.8) * 0.5 + 0.5));
    };

    return { group, update };
  }

  // --------------------------------------------------------------------------
  // 10. Miniature Vehicles & Figurines
  // --------------------------------------------------------------------------

  public createMiniatureVehicle(
    kind: VehicleKind,
    color?: THREE.ColorRepresentation,
    scope?: DisposableScope
  ): THREE.Group {
    const group = new THREE.Group();
    const headMat = this.materials.createEmissiveMaterial('#fff0c8', 3.0, scope);
    const tailMat = this.materials.createEmissiveMaterial('#ff3b30', 2.6, scope);
    const darkMat = this.materials.createResinMaterial({ color: '#1d2024', roughness: 0.72 }, scope);

    if (kind === 'sailing_ship') {
      const hullMat = this.materials.createSurfaceMaterial('timber_plank', { color: color ?? '#6e4a30' }, scope);
      const sailMat = this.materials.createResinMaterial({ color: '#efe5d0', roughness: 0.85, rimStrength: 0.35, side: THREE.DoubleSide }, scope);
      const hull = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.36, 1.9), hullMat);
      hull.position.y = 0.16;
      hull.castShadow = true;
      group.add(hull);
      const bow = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.65, 4), hullMat);
      bow.rotation.x = Math.PI / 2;
      bow.rotation.y = Math.PI / 4;
      bow.position.set(0, 0.18, 1.25);
      group.add(bow);

      for (const mz of [-0.3, 0.45]) {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.8, 6), hullMat);
        mast.position.set(0, 1.05, mz);
        group.add(mast);
        const sail = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.95), sailMat);
        sail.position.set(0, 1.15, mz + 0.08);
        group.add(sail);
      }
      const sternLantern = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), headMat);
      sternLantern.position.set(0, 0.56, -0.95);
      group.add(sternLantern);
    } else if (kind === 'steam_locomotive') {
      const ironMat = this.materials.createResinMaterial({ color: color ?? '#222428', metalness: 0.55, roughness: 0.42 }, scope);
      const brassMat = this.materials.createBrassMaterial(scope);
      const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.45, 12), ironMat);
      boiler.rotation.x = Math.PI / 2;
      boiler.position.set(0, 0.44, 0.15);
      boiler.castShadow = true;
      group.add(boiler);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.72, 0.64), ironMat);
      cab.position.set(0, 0.56, -0.78);
      group.add(cab);
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.08, 0.46, 8), ironMat);
      stack.position.set(0, 0.85, 0.64);
      group.add(stack);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), brassMat);
      dome.position.set(0, 0.74, 0.12);
      group.add(dome);
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.08, 0.12, 8), headMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(0, 0.65, 0.92);
      group.add(lamp);
    } else if (kind === 'wagon') {
      const woodMat = this.materials.createSurfaceMaterial('timber_plank', { color: '#7d593a' }, scope);
      const canvasMat = this.materials.createResinMaterial({ color: '#ece3cf', roughness: 0.9, rimStrength: 0.35 }, scope);
      const bed = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.24, 1.1), woodMat);
      bed.position.y = 0.32;
      group.add(bed);
      const hoop = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.34, 1.05, 10, 1, false, 0, Math.PI),
        canvasMat
      );
      hoop.rotation.z = Math.PI / 2;
      hoop.rotation.y = Math.PI / 2;
      hoop.position.y = 0.46;
      hoop.castShadow = true;
      group.add(hoop);
      for (const sx of [-0.3, 0.3]) {
        for (const sz of [-0.36, 0.36]) {
          const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.05, 10), woodMat);
          wh.rotation.z = Math.PI / 2;
          wh.position.set(sx, 0.20, sz);
          group.add(wh);
        }
      }
    } else if (kind === 'electric_ferry') {
      const whiteMat = this.materials.createResinMaterial({ color: color ?? '#e8edf2', roughness: 0.45 }, scope);
      const winMat = this.materials.createEmissiveMaterial('#ffe9c2', 2.0, scope);
      const hull = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.28, 2.2), darkMat);
      hull.position.y = 0.12;
      group.add(hull);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.42, 1.55), whiteMat);
      cabin.position.y = 0.44;
      cabin.castShadow = true;
      group.add(cabin);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.79, 0.16, 1.38), winMat);
      strip.position.y = 0.48;
      group.add(strip);
    } else {
      // Road vehicles: yellow_cab, model_t, streamliner_car, bus
      const isBus = kind === 'bus';
      const defaultCol =
        kind === 'yellow_cab'
          ? '#e5b232'
          : kind === 'model_t'
            ? '#232528'
            : kind === 'streamliner_car'
              ? '#59a6a8'
              : '#c9ccd1';
      const bodyMat = this.materials.createResinMaterial(
        { color: color ?? defaultCol, roughness: 0.44, metalness: kind === 'streamliner_car' ? 0.35 : 0.15 },
        scope
      );
      const len = isBus ? 1.55 : 0.82;
      const wid = isBus ? 0.46 : 0.38;
      const bodyH = isBus ? 0.46 : 0.20;

      const chassis = new THREE.Mesh(new THREE.BoxGeometry(wid, bodyH, len), bodyMat);
      chassis.position.y = 0.12 + bodyH * 0.5;
      chassis.castShadow = true;
      group.add(chassis);

      if (!isBus) {
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.86, 0.18, len * 0.54), bodyMat);
        cabin.position.set(0, 0.12 + bodyH + 0.08, -0.04);
        group.add(cabin);
      }

      // Glowing headlights + ruby taillights
      for (const sx of [-wid * 0.34, wid * 0.34]) {
        const hl = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), headMat);
        hl.position.set(sx, 0.20, len * 0.5 + 0.02);
        group.add(hl);
        const tl = new THREE.Mesh(new THREE.SphereGeometry(0.038, 6, 6), tailMat);
        tl.position.set(sx, 0.20, -len * 0.5 - 0.02);
        group.add(tl);
      }

      // Wheels
      for (const sx of [-wid * 0.48, wid * 0.48]) {
        for (const sz of [-len * 0.32, len * 0.32]) {
          const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 8), darkMat);
          wh.rotation.z = Math.PI / 2;
          wh.position.set(sx, 0.09, sz);
          group.add(wh);
        }
      }
    }

    scope?.trackObject(group, { trackMaterials: true });
    return group;
  }

  public createMiniatureFigurineInstanced(
    positions: Array<{ x: number; y: number; z: number; rotY?: number; scale?: number; colorHex?: string }>,
    scope?: DisposableScope
  ): THREE.InstancedMesh {
    const geo = new THREE.CapsuleGeometry(0.07, 0.18, 4, 6);
    geo.translate(0, 0.16, 0);
    scope?.trackGeometry(geo);
    const mat = this.materials.createResinMaterial(
      { color: '#ffffff', roughness: 0.78, rimStrength: 0.48 },
      scope
    );
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, positions.length));
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const palette = ['#c99e6e', '#6f8596', '#b55f4a', '#d4c8b2', '#526855', '#8f7254'];

    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rotY ?? 0, 0);
      const sc = p.scale ?? 1.0;
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      color.set(p.colorHex ?? palette[i % palette.length]);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true;
    return mesh;
  }

  // --------------------------------------------------------------------------
  // 11. Silky Pooled Weather Particle Rig (Rain / Snow / Blossoms / Desert Dust)
  // --------------------------------------------------------------------------

  public createWeatherParticleRig(scope?: DisposableScope): WeatherParticleRigHandle {
    const group = new THREE.Group();
    const count = 900;
    const rng = mulberry32(202607);

    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      seeds[i * 3] = (rng() - 0.5) * 62;
      seeds[i * 3 + 1] = rng() * 28;
      seeds[i * 3 + 2] = (rng() - 0.5) * 62;
      positions[i * 3] = seeds[i * 3];
      positions[i * 3 + 1] = seeds[i * 3 + 1];
      positions[i * 3 + 2] = seeds[i * 3 + 2];
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    scope?.trackGeometry(geo);

    const mat = new THREE.PointsMaterial({
      color: '#dce8f6',
      map: this.materials.textures.getSparkleTexture(),
      size: 0.28,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    scope?.trackMaterial(mat);

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    group.add(points);

    const update = (
      wallTime: number,
      _dt: number,
      mode: 'none' | 'rain' | 'snow' | 'blossom' | 'dust',
      intensity: number,
      center?: THREE.Vector3
    ) => {
      const clamped = Math.max(0, Math.min(1, intensity));
      if (mode === 'none' || clamped < 0.01) {
        group.visible = false;
        return;
      }
      group.visible = true;
      const cx = center?.x ?? 0;
      const cz = center?.z ?? 0;

      if (mode === 'rain') {
        mat.color.set('#b8d0e8');
        mat.size = 0.24;
        mat.opacity = clamped * 0.58;
      } else if (mode === 'snow') {
        mat.color.set('#f4f7fc');
        mat.size = 0.34;
        mat.opacity = clamped * 0.72;
      } else if (mode === 'blossom') {
        mat.color.set('#ffc8d8');
        mat.size = 0.36;
        mat.opacity = clamped * 0.78;
      } else {
        mat.color.set('#f2b97e');
        mat.size = 0.28;
        mat.opacity = clamped * 0.44;
      }

      const speedY = mode === 'rain' ? 19.0 : mode === 'snow' ? 2.2 : mode === 'blossom' ? 1.5 : 0.7;
      const driftX = mode === 'rain' ? 2.6 : mode === 'blossom' ? 1.8 : 0.9;
      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;

      for (let i = 0; i < count; i++) {
        const sx = seeds[i * 3];
        const sy = seeds[i * 3 + 1];
        const sz = seeds[i * 3 + 2];
        const yMod = ((sy - wallTime * speedY) % 28 + 28) % 28;
        const sway =
          mode === 'rain'
            ? -yMod * 0.08
            : Math.sin(wallTime * 1.3 + i * 0.37) * driftX;
        arr[i * 3] = cx + sx + sway;
        arr[i * 3 + 1] = yMod + 0.2;
        arr[i * 3 + 2] = cz + sz + (mode === 'rain' ? 0 : Math.cos(wallTime * 0.9 + i * 0.23) * driftX * 0.7);
      }
      posAttr.needsUpdate = true;
    };

    return { group, update };
  }

  // --------------------------------------------------------------------------
  // 12. 2026 America 250 Staggered Drone Constellation & HDR Fireworks Rig
  // --------------------------------------------------------------------------

  public createDroneConstellation(
    points: Array<{ x: number; y: number; z: number; colorHex?: string }>,
    scope?: DisposableScope
  ): DroneConstellationHandle {
    const group = new THREE.Group();
    const n = Math.max(1, points.length);
    const positions = new Float32Array(n * 3);
    const basePos = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const c = new THREE.Color();

    for (let i = 0; i < n; i++) {
      const p = points[i];
      basePos[i * 3] = p.x;
      basePos[i * 3 + 1] = p.y;
      basePos[i * 3 + 2] = p.z;
      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = p.z;
      c.set(p.colorHex ?? (i % 5 === 0 ? '#7ec4ff' : '#ffd27a'));
      // HDR luminance > 1.2 so drones bloom cleanly into miniature star orbs
      colors[i * 3] = c.r * 1.9;
      colors[i * 3 + 1] = c.g * 1.9;
      colors[i * 3 + 2] = c.b * 1.9;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    scope?.trackGeometry(geo);

    const mat = new THREE.PointsMaterial({
      map: this.materials.textures.getSparkleTexture(),
      size: 0.72,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    scope?.trackMaterial(mat);

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    group.add(pts);

    const update = (wallTime: number, visibility: number) => {
      const v = Math.max(0, Math.min(1, visibility));
      group.visible = v > 0.01;
      if (!group.visible) return;

      mat.opacity = v * 0.95;
      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < n; i++) {
        const hover = Math.sin(wallTime * 1.9 + i * 0.61) * 0.16;
        const drift = Math.cos(wallTime * 1.1 + i * 0.43) * 0.09;
        // Staggered rise-in as constellation turns on
        const stagger = Math.max(0, Math.min(1, (v - (i / n) * 0.35) / 0.65));
        const lift = (1 - stagger) * -4.0;
        arr[i * 3] = basePos[i * 3] + drift;
        arr[i * 3 + 1] = basePos[i * 3 + 1] + hover + lift;
        arr[i * 3 + 2] = basePos[i * 3 + 2] - drift * 0.6;
      }
      posAttr.needsUpdate = true;
    };

    return { group, update };
  }

  public createFireworksRig(
    burstCenters: Array<[number, number, number]>,
    scope?: DisposableScope
  ): FireworksRigHandle {
    const group = new THREE.Group();
    const shells = Math.max(1, burstCenters.length);
    const sparksPerShell = 56;
    const total = shells * sparksPerShell;
    const rng = mulberry32(17762026);

    const dirs = new Float32Array(total * 3);
    const speeds = new Float32Array(total);
    const positions = new Float32Array(total * 3);
    const colors = new Float32Array(total * 3);
    const baseColors = new Float32Array(total * 3);
    const palette = ['#ffd479', '#ff7b54', '#7cc8ff', '#fff0c8', '#e66c8c'];
    const c = new THREE.Color();

    for (let s = 0; s < shells; s++) {
      c.set(palette[s % palette.length]);
      for (let k = 0; k < sparksPerShell; k++) {
        const idx = s * sparksPerShell + k;
        const u = rng() * 2 - 1;
        const th = rng() * Math.PI * 2;
        const rad = Math.sqrt(Math.max(0, 1 - u * u));
        dirs[idx * 3] = Math.cos(th) * rad;
        dirs[idx * 3 + 1] = u;
        dirs[idx * 3 + 2] = Math.sin(th) * rad;
        speeds[idx] = 2.6 + rng() * 2.8;
        baseColors[idx * 3] = c.r * 2.4;
        baseColors[idx * 3 + 1] = c.g * 2.4;
        baseColors[idx * 3 + 2] = c.b * 2.4;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    scope?.trackGeometry(geo);

    const mat = new THREE.PointsMaterial({
      map: this.materials.textures.getSparkleTexture(),
      size: 0.65,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    scope?.trackMaterial(mat);

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    group.add(pts);

    const lastCycles = new Int32Array(shells).fill(-1);

    const update = (
      wallTime: number,
      intensity: number,
      onBurst?: (burstIntensity: number) => void
    ) => {
      const clamped = Math.max(0, Math.min(1, intensity));
      group.visible = clamped > 0.02;
      if (!group.visible) return;
      mat.opacity = clamped;

      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const colAttr = geo.attributes.color as THREE.BufferAttribute;
      const pArr = posAttr.array as Float32Array;
      const cArr = colAttr.array as Float32Array;

      const period = 3.2;
      for (let s = 0; s < shells; s++) {
        const offsetT = wallTime + s * (period / shells);
        const cycle = Math.floor(offsetT / period);
        const age = offsetT - cycle * period; // 0..period
        const [cx, cy, cz] = burstCenters[s];

        if (cycle !== lastCycles[s] && age < 0.15) {
          lastCycles[s] = cycle;
          onBurst?.(clamped);
        }

        const life = Math.min(1, age / 2.2);
        const expand = 1 - Math.pow(1 - life, 2.4);
        const fade = life < 0.08 ? life / 0.08 : Math.max(0, 1 - Math.pow((life - 0.08) / 0.92, 1.8));
        const gravity = -1.6 * age * age * 0.35;

        for (let k = 0; k < sparksPerShell; k++) {
          const idx = s * sparksPerShell + k;
          const sp = speeds[idx] * expand;
          pArr[idx * 3] = cx + dirs[idx * 3] * sp;
          pArr[idx * 3 + 1] = cy + dirs[idx * 3 + 1] * sp + gravity;
          pArr[idx * 3 + 2] = cz + dirs[idx * 3 + 2] * sp;

          const twinkle = 0.72 + 0.28 * Math.sin(wallTime * 18.0 + idx);
          const b = fade * twinkle * clamped;
          cArr[idx * 3] = baseColors[idx * 3] * b;
          cArr[idx * 3 + 1] = baseColors[idx * 3 + 1] * b;
          cArr[idx * 3 + 2] = baseColors[idx * 3 + 2] * b;
        }
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
    };

    return { group, update };
  }
}
