import * as THREE from 'three';

export interface DisposableLike {
  dispose(): void;
}

export interface DisposableScopeStats {
  geometries: number;
  materials: number;
  textures: number;
  renderTargets: number;
  custom: number;
  disposed: boolean;
}

/**
 * Strict WebGL GPU resource lifecycle scope.
 * Every micro-diorama scene binds all scene-local geometries, materials,
 * textures, and render targets to a DisposableScope so switching maps
 * leaves zero VRAM leaks.
 */
export class DisposableScope {
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private readonly textures = new Set<THREE.Texture>();
  private readonly renderTargets = new Set<THREE.WebGLRenderTarget>();
  private readonly customDisposables = new Set<DisposableLike>();
  private readonly callbacks: Array<() => void> = [];
  private disposed = false;

  public trackGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
    if (!this.disposed) {
      this.geometries.add(geometry);
    }
    return geometry;
  }

  public trackMaterial<T extends THREE.Material>(material: T): T {
    if (!this.disposed) {
      this.materials.add(material);
    }
    return material;
  }

  public trackTexture<T extends THREE.Texture>(texture: T): T {
    if (!this.disposed) {
      this.textures.add(texture);
    }
    return texture;
  }

  public trackRenderTarget<T extends THREE.WebGLRenderTarget>(target: T): T {
    if (!this.disposed) {
      this.renderTargets.add(target);
    }
    return target;
  }

  public track<T extends DisposableLike>(resource: T): T {
    if (this.disposed) return resource;
    if (resource instanceof THREE.BufferGeometry) {
      this.geometries.add(resource);
    } else if (resource instanceof THREE.Material) {
      this.materials.add(resource);
    } else if (resource instanceof THREE.Texture) {
      this.textures.add(resource);
    } else if (resource instanceof THREE.WebGLRenderTarget) {
      this.renderTargets.add(resource);
    } else {
      this.customDisposables.add(resource);
    }
    return resource;
  }

  /**
   * Walks an entire THREE.Object3D hierarchy and registers geometries and
   * scene-local materials. Shared cached textures from TextureAtlas should
   * NOT be tracked in micro-map scopes (pass trackTextures = false by default).
   */
  public trackObject<T extends THREE.Object3D>(
    root: T,
    options: { trackMaterials?: boolean; trackTextures?: boolean } = {}
  ): T {
    const trackMaterials = options.trackMaterials ?? true;
    const trackTextures = options.trackTextures ?? false;

    root.traverse((obj) => {
      const meshLike = obj as THREE.Mesh | THREE.Line | THREE.Points;
      if (meshLike.geometry && meshLike.geometry instanceof THREE.BufferGeometry) {
        this.geometries.add(meshLike.geometry);
      }
      if (trackMaterials && meshLike.material) {
        const mats = Array.isArray(meshLike.material)
          ? meshLike.material
          : [meshLike.material];
        for (const mat of mats) {
          if (!mat) continue;
          if ((mat.userData as Record<string, unknown>)?.sharedAsset) continue;
          this.materials.add(mat);
          if (trackTextures) {
            this.collectMaterialTextures(mat);
          }
        }
      }
    });
    return root;
  }

  public onDispose(fn: () => void): void {
    if (!this.disposed) {
      this.callbacks.push(fn);
    }
  }

  public getStats(): DisposableScopeStats {
    return {
      geometries: this.geometries.size,
      materials: this.materials.size,
      textures: this.textures.size,
      renderTargets: this.renderTargets.size,
      custom: this.customDisposables.size,
      disposed: this.disposed,
    };
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const fn of this.callbacks) {
      try {
        fn();
      } catch {
        // Continue cleanup even if a hook throws
      }
    }
    this.callbacks.length = 0;

    for (const geo of this.geometries) {
      geo.dispose();
    }
    this.geometries.clear();

    for (const mat of this.materials) {
      mat.dispose();
    }
    this.materials.clear();

    for (const tex of this.textures) {
      tex.dispose();
    }
    this.textures.clear();

    for (const rt of this.renderTargets) {
      rt.dispose();
    }
    this.renderTargets.clear();

    for (const item of this.customDisposables) {
      item.dispose();
    }
    this.customDisposables.clear();
  }

  private collectMaterialTextures(mat: THREE.Material): void {
    const record = mat as unknown as Record<string, unknown>;
    const keys = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'emissiveMap',
      'aoMap',
      'alphaMap',
      'bumpMap',
      'displacementMap',
    ];
    for (const key of keys) {
      const val = record[key];
      if (val instanceof THREE.Texture && !(val.userData as Record<string, unknown>)?.sharedAsset) {
        this.textures.add(val);
      }
    }
  }
}
