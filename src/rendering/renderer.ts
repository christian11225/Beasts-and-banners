import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Sprite, Text } from 'pixi.js';
import type { RulesRegistry } from '../simulation/rules';
import { clampPoint, lerp } from '../simulation/geometry';
import type { BuildingEntity, Entity, GameEvent, GameView, Point } from '../simulation/types';
import { buildingTexture, emblemTexture, selectionTexture, textureAlphaAt, unitTexture, wallPalette } from './textures';

const TILE_WIDTH = 64;
const TILE_HEIGHT = 32;
const CHUNK_SIZE = 8;

interface EntityVisual {
  container: Container;
  body: Container;
  sprites: Sprite[];
  members: Sprite[];
  selection: Sprite;
  emblem: Sprite;
  health: Graphics;
  marker: Text;
  healthSignature: string;
  typeId: string;
  ownerId: number;
  /** Procedural wall/gate connectors; undefined for ordinary buildings. */
  wallGraphics?: Graphics;
  wallSignature: string;
  wallTick: number;
}

interface ChunkVisual {
  graphics: Graphics;
  signature: string;
  minimumX: number;
  maximumX: number;
  minimumY: number;
  maximumY: number;
}

interface AttackEffect {
  sourceId: number;
  from: Point;
  to: Point;
  kind: 'melee' | 'arrow' | 'bolt' | 'siege';
  started: number;
  duration: number;
}

export interface PlacementPreview {
  points: Point[];
  width: number;
  height: number;
  valid: boolean;
  buildRanges?: Array<{ center: Point; radius: number }>;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

function color(value: string): number {
  return Number.parseInt(value.replace('#', ''), 16);
}

export function tileToWorld(point: Point): Point {
  return { x: (point.x - point.y) * (TILE_WIDTH / 2), y: (point.x + point.y) * (TILE_HEIGHT / 2) };
}

export function worldToTile(point: Point): Point {
  return {
    x: (point.x / (TILE_WIDTH / 2) + point.y / (TILE_HEIGHT / 2)) / 2,
    y: (point.y / (TILE_HEIGHT / 2) - point.x / (TILE_WIDTH / 2)) / 2,
  };
}

function entityCenter(entity: Entity): Point {
  return entity.kind === 'building'
    ? { x: entity.x + (entity.width - 1) / 2, y: entity.y + (entity.height - 1) / 2 }
    : entity;
}

function tilePolygon(graphics: Graphics, x: number, y: number): void {
  const center = tileToWorld({ x, y });
  graphics.poly([
    center.x, center.y - TILE_HEIGHT / 2,
    center.x + TILE_WIDTH / 2, center.y,
    center.x, center.y + TILE_HEIGHT / 2,
    center.x - TILE_WIDTH / 2, center.y,
  ]);
}

const TERRAIN_COLORS: Record<string, string[]> = {
  unknown: ['#050805'],
  grass: ['#35472f', '#394c32', '#31432c'],
  road: ['#6b6248', '#716750', '#655d45'],
  forest: ['#233c29', '#28432d', '#203625'],
  water: ['#294b5a', '#2d5262', '#264553'],
  rock: ['#55564f', '#5d5e55', '#4e504a'],
  bridge: ['#7a6242', '#826a48', '#71593c'],
};

export class GameRenderer {
  readonly app = new Application();
  readonly reduceMotion = { value: false };
  private readonly container: HTMLElement;
  private readonly registry: RulesRegistry;
  private readonly world = new Container();
  private readonly camera = new Container();
  private readonly terrainLayer = new Container();
  private readonly goldLayer = new Container();
  private readonly entityLayer = new Container();
  private readonly overlayLayer = new Container();
  private readonly effectLayer = new Container();
  private readonly routeGraphics = new Graphics();
  private readonly targetGraphics = new Graphics();
  private readonly placementGraphics = new Graphics();
  private readonly effectGraphics = new Graphics();
  private readonly chunks = new Map<string, ChunkVisual>();
  private readonly visuals = new Map<number, EntityVisual>();
  private readonly goldVisuals = new Map<number, Container>();
  private readonly effects: AttackEffect[] = [];
  private view?: GameView;
  private selected = new Set<number>();
  private placement?: PlacementPreview;
  private hover?: Point;
  private hoverTargetId?: number;
  private lastFogTick = -1;
  private renderAlpha = 0;
  private mapId = '';
  private initialized = false;

  constructor(container: HTMLElement, registry: RulesRegistry) {
    this.container = container;
    this.registry = registry;
    this.entityLayer.sortableChildren = true;
    this.goldLayer.sortableChildren = true;
    this.overlayLayer.addChild(this.routeGraphics, this.targetGraphics, this.placementGraphics);
    this.effectLayer.addChild(this.effectGraphics);
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await this.app.init({
      resizeTo: this.container,
      backgroundColor: 0x0d120f,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(globalThis.devicePixelRatio || 1, 1.5),
      preference: 'webgl',
      autoStart: false,
      powerPreference: 'high-performance',
    });
    this.container.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.world.addChild(this.camera);
    this.camera.addChild(this.terrainLayer, this.goldLayer, this.entityLayer, this.overlayLayer, this.effectLayer);
    this.initialized = true;
  }

  setPlacement(placement?: PlacementPreview): void {
    this.placement = placement;
  }

  setHover(point?: Point): void {
    this.hover = point;
  }

  setHoverTarget(entityId?: number): void {
    this.hoverTargetId = entityId;
  }

  handleEvents(events: GameEvent[]): void {
    const now = performance.now();
    for (const event of events) {
      if (event.type !== 'attack') continue;
      this.effects.push({
        sourceId: event.sourceId,
        from: tileToWorld(event),
        to: tileToWorld({ x: event.targetX, y: event.targetY }),
        kind: event.kind,
        started: now,
        duration: event.kind === 'melee' ? 320 : event.kind === 'siege' ? 450 : 280,
      });
    }
    if (this.effects.length > 120) this.effects.splice(0, this.effects.length - 120);
  }

  render(view: GameView, alpha: number, selectedIds: ReadonlySet<number>): void {
    if (!this.initialized) return;
    this.view = view;
    this.selected = new Set(selectedIds);
    if (this.mapId !== view.map.id) {
      this.mapId = view.map.id;
      this.lastFogTick = -1;
      this.centerOn(view.player.start);
    }
    if (this.lastFogTick !== view.tick && view.tick % 2 === 0) {
      this.lastFogTick = view.tick;
      this.updateTerrain(view);
      this.updateGold(view);
    }
    this.renderAlpha = Math.max(0, Math.min(1, alpha));
    this.updateEntities(view, this.renderAlpha);
    this.updateRoutes(view);
    this.updateTargets(view);
    this.updatePlacement(view);
    this.updateEffects();
    this.app.render();
  }

  screenToTile(clientX: number, clientY: number): Point {
    const bounds = this.container.getBoundingClientRect();
    const local = { x: clientX - bounds.left, y: clientY - bounds.top };
    const world = {
      x: (local.x - this.world.x - this.camera.x) / this.camera.scale.x,
      y: (local.y - this.world.y - this.camera.y) / this.camera.scale.y,
    };
    return worldToTile(world);
  }

  projectEntity(entity: Entity): ScreenPoint {
    const world = tileToWorld(entityCenter(entity));
    return {
      x: world.x * this.camera.scale.x + this.camera.x,
      y: world.y * this.camera.scale.y + this.camera.y,
    };
  }

  /** Projects the interpolated, shaken position that is actually on screen. */
  projectRenderedEntity(entity: Entity): ScreenPoint {
    const center = entityCenter(entity);
    const rendered = entity.kind === 'unit'
      ? { x: lerp(entity.previousX, entity.x, this.renderAlpha), y: lerp(entity.previousY, entity.y, this.renderAlpha) }
      : center;
    const world = tileToWorld(rendered);
    return {
      x: world.x * this.camera.scale.x + this.camera.x + this.world.x,
      y: world.y * this.camera.scale.y + this.camera.y + this.world.y,
    };
  }

  pickEntity(view: GameView, clientX: number, clientY: number): Entity | undefined {
    const bounds = this.container.getBoundingClientRect();
    const local = { x: clientX - bounds.left, y: clientY - bounds.top };
    const depth = (entity: Entity): number => {
      const center = entityCenter(entity);
      const point = entity.kind === 'unit'
        ? { x: lerp(entity.previousX, entity.x, this.renderAlpha), y: lerp(entity.previousY, entity.y, this.renderAlpha) }
        : center;
      return Math.floor((point.x + point.y) * 100) + (entity.kind === 'unit' ? 20 : 0);
    };
    const entities = [...view.units, ...view.buildings].sort((a, b) => depth(b) - depth(a) || b.id - a.id);
    for (const entity of entities) {
      const visual = this.visuals.get(entity.id);
      if (visual?.container.visible) {
        for (const sprite of [...visual.sprites].reverse()) {
          if (!sprite.visible) continue;
          const spriteBounds = sprite.getBounds();
          const padding = 4;
          if (local.x < spriteBounds.minX - padding || local.x > spriteBounds.maxX + padding
            || local.y < spriteBounds.minY - padding || local.y > spriteBounds.maxY + padding) continue;
          // Buildings hit-test the actually drawn pixels: the whole visible
          // sprite stays clickable, while transparent texture padding no
          // longer steals clicks from entities standing behind it. Units keep
          // the forgiving rectangle hit box.
          if (entity.kind === 'building' && !this.spritePixelHit(sprite, spriteBounds, local)) continue;
          return entity;
        }
        if (visual.wallGraphics) {
          const wallBounds = visual.wallGraphics.getBounds();
          const padding = 4;
          if (local.x >= wallBounds.minX - padding && local.x <= wallBounds.maxX + padding
            && local.y >= wallBounds.minY - padding && local.y <= wallBounds.maxY + padding) return entity;
        }
        if (visual.sprites.length > 0 || visual.wallGraphics) continue;
      }
      // Deterministic fallback before the first render or for a culled visual.
      const projected = this.projectRenderedEntity(entity);
      const distance = Math.hypot(projected.x - local.x, projected.y - local.y);
      const threshold = entity.kind === 'building'
        ? Math.max(28, Math.max(entity.width, entity.height) * 18 * this.camera.scale.x)
        : entity.maxMembers > 1 ? 28 * this.camera.scale.x : 22 * this.camera.scale.x;
      if (distance <= threshold) return entity;
    }
    return undefined;
  }

  /**
   * Pixel-accurate hit test for a building sprite. Maps the screen point into
   * texture space through the sprite's screen-space bounds (building sprites are
   * never rotated, so this mapping is exact) and samples the procedural
   * texture's alpha mask with a 3x3 neighborhood for slight forgiveness.
   */
  private spritePixelHit(
    sprite: Sprite,
    spriteBounds: { minX: number; maxX: number; minY: number; maxY: number },
    local: Point,
  ): boolean {
    const width = spriteBounds.maxX - spriteBounds.minX;
    const height = spriteBounds.maxY - spriteBounds.minY;
    if (width <= 0 || height <= 0) return true;
    const tx = (local.x - spriteBounds.minX) / width * sprite.texture.width;
    const ty = (local.y - spriteBounds.minY) / height * sprite.texture.height;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (textureAlphaAt(sprite.texture, tx + dx, ty + dy) > 8) return true;
      }
    }
    return false;
  }

  centerOn(point: Point): void {
    const world = tileToWorld(point);
    this.camera.x = this.container.clientWidth / 2 - world.x * this.camera.scale.x;
    this.camera.y = this.container.clientHeight / 2 - world.y * this.camera.scale.y;
  }

  panBy(deltaX: number, deltaY: number): void {
    this.camera.x += deltaX;
    this.camera.y += deltaY;
  }

  zoomAt(factor: number, clientX?: number, clientY?: number): void {
    const bounds = this.container.getBoundingClientRect();
    const local = clientX === undefined || clientY === undefined
      ? { x: this.container.clientWidth / 2, y: this.container.clientHeight / 2 }
      : { x: clientX - bounds.left, y: clientY - bounds.top };
    const before = {
      x: (local.x - this.camera.x) / this.camera.scale.x,
      y: (local.y - this.camera.y) / this.camera.scale.y,
    };
    const zoom = Math.max(0.45, Math.min(1.8, this.camera.scale.x * factor));
    this.camera.scale.set(zoom);
    this.camera.x = local.x - before.x * zoom;
    this.camera.y = local.y - before.y * zoom;
  }

  get zoom(): number {
    return this.camera.scale.x;
  }

  getVisibleTileBounds(): { minimumX: number; maximumX: number; minimumY: number; maximumY: number } {
    const corners = [
      { x: 0, y: 0 },
      { x: this.container.clientWidth, y: 0 },
      { x: 0, y: this.container.clientHeight },
      { x: this.container.clientWidth, y: this.container.clientHeight },
    ].map((local) => worldToTile({
      x: (local.x - this.camera.x) / this.camera.scale.x,
      y: (local.y - this.camera.y) / this.camera.scale.y,
    }));
    return {
      minimumX: Math.min(...corners.map((point) => point.x)),
      maximumX: Math.max(...corners.map((point) => point.x)),
      minimumY: Math.min(...corners.map((point) => point.y)),
      maximumY: Math.max(...corners.map((point) => point.y)),
    };
  }

  setResolution(value: number): void {
    this.app.renderer.resolution = Math.max(0.5, Math.min(2, value));
    this.app.resize();
  }

  destroy(): void {
    if (!this.initialized) return;
    this.app.destroy({ removeView: true }, { children: true, texture: false, context: false });
    this.initialized = false;
  }

  private updateTerrain(view: GameView): void {
    const needed = new Set<string>();
    for (let chunkY = 0; chunkY < Math.ceil(view.map.height / CHUNK_SIZE); chunkY += 1) {
      for (let chunkX = 0; chunkX < Math.ceil(view.map.width / CHUNK_SIZE); chunkX += 1) {
        const key = `${chunkX},${chunkY}`;
        needed.add(key);
        let signature = '';
        for (let y = chunkY * CHUNK_SIZE; y < Math.min(view.map.height, (chunkY + 1) * CHUNK_SIZE); y += 1) {
          for (let x = chunkX * CHUNK_SIZE; x < Math.min(view.map.width, (chunkX + 1) * CHUNK_SIZE); x += 1) {
            const index = y * view.map.width + x;
            signature += `${view.explored[index]}${view.visible[index]}${view.explored[index] ? view.map.terrain[index] : ''};`;
          }
        }
        let chunk = this.chunks.get(key);
        if (chunk?.signature === signature) continue;
        if (!chunk) {
          const graphics = new Graphics();
          this.terrainLayer.addChild(graphics);
          chunk = { graphics, signature: '', minimumX: 0, maximumX: 0, minimumY: 0, maximumY: 0 };
          this.chunks.set(key, chunk);
        }
        chunk.signature = signature;
        this.drawChunk(chunk, view, chunkX, chunkY);
      }
    }
    for (const [key, chunk] of this.chunks) {
      if (needed.has(key)) continue;
      chunk.graphics.destroy();
      this.chunks.delete(key);
    }
    this.cullChunks();
  }

  private drawChunk(chunk: ChunkVisual, view: GameView, chunkX: number, chunkY: number): void {
    const graphics = chunk.graphics;
    graphics.clear();
    chunk.minimumX = Number.POSITIVE_INFINITY;
    chunk.maximumX = Number.NEGATIVE_INFINITY;
    chunk.minimumY = Number.POSITIVE_INFINITY;
    chunk.maximumY = Number.NEGATIVE_INFINITY;
    for (let y = chunkY * CHUNK_SIZE; y < Math.min(view.map.height, (chunkY + 1) * CHUNK_SIZE); y += 1) {
      for (let x = chunkX * CHUNK_SIZE; x < Math.min(view.map.width, (chunkX + 1) * CHUNK_SIZE); x += 1) {
        const index = y * view.map.width + x;
        const terrain = view.explored[index] ? view.map.terrain[index] : 'unknown';
        const palette = TERRAIN_COLORS[terrain] ?? TERRAIN_COLORS.unknown;
        const shade = palette[Math.abs((x * 13 + y * 7) % palette.length)];
        tilePolygon(graphics, x, y);
        graphics.fill({ color: color(shade) }).stroke({ color: 0x1d291f, width: 0.45, alpha: 0.42 });
        const center = tileToWorld({ x, y });
        chunk.minimumX = Math.min(chunk.minimumX, center.x - TILE_WIDTH / 2);
        chunk.maximumX = Math.max(chunk.maximumX, center.x + TILE_WIDTH / 2);
        chunk.minimumY = Math.min(chunk.minimumY, center.y - TILE_HEIGHT / 2);
        chunk.maximumY = Math.max(chunk.maximumY, center.y + TILE_HEIGHT / 2);
        if (terrain === 'forest' && view.explored[index]) {
          graphics.poly([center.x, center.y - 15, center.x - 8, center.y + 5, center.x + 8, center.y + 5]).fill({ color: 0x183321 });
          graphics.rect(center.x - 1.5, center.y + 3, 3, 7).fill({ color: 0x54412c });
        } else if (terrain === 'bridge' && view.explored[index]) {
          graphics.moveTo(center.x - 20, center.y - 5).lineTo(center.x + 20, center.y + 5).stroke({ color: 0x4c3b29, width: 2 });
        }
        if (view.explored[index] && !view.visible[index]) {
          tilePolygon(graphics, x, y);
          graphics.fill({ color: 0x071009, alpha: 0.5 });
        }
      }
    }
  }

  private cullChunks(): void {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    for (const chunk of this.chunks.values()) {
      const minimumX = chunk.minimumX * this.camera.scale.x + this.camera.x;
      const maximumX = chunk.maximumX * this.camera.scale.x + this.camera.x;
      const minimumY = chunk.minimumY * this.camera.scale.y + this.camera.y;
      const maximumY = chunk.maximumY * this.camera.scale.y + this.camera.y;
      chunk.graphics.visible = maximumX >= -64 && minimumX <= width + 64 && maximumY >= -64 && minimumY <= height + 64;
    }
  }

  private updateGold(view: GameView): void {
    const present = new Set<number>();
    for (const vein of view.map.goldVeins) {
      present.add(vein.id);
      let container = this.goldVisuals.get(vein.id);
      if (!container) {
        container = new Container();
        this.goldLayer.addChild(container);
        this.goldVisuals.set(vein.id, container);
      }
      container.removeChildren().forEach((child) => child.destroy({ children: true }));
      const graphics = new Graphics();
      const depleted = vein.amount === 0;
      const lastSeen = vein.amount < 0;
      const rockColor = lastSeen || depleted ? 0x66665e : 0x77776b;
      graphics.poly([-18, 5, -10, -8, 2, -12, 17, -2, 20, 8, 0, 13]).fill({ color: rockColor });
      if (!depleted && !lastSeen) {
        graphics.circle(-7, -5, 4).fill({ color: 0xe2bd58 });
        graphics.circle(3, -8, 5).fill({ color: 0xf0d47a });
        graphics.circle(10, -1, 3).fill({ color: 0xd7b56d });
      }
      container.addChild(graphics);
      if (lastSeen) {
        const marker = new Text({ text: '?', style: { fontFamily: 'Georgia', fontSize: 15, fill: 0xd0cbb8 } });
        marker.anchor.set(0.5);
        marker.y = -22;
        container.addChild(marker);
      }
      container.position.set(tileToWorld(vein).x, tileToWorld(vein).y);
      container.zIndex = Math.floor((vein.x + vein.y) * 100);
      container.alpha = lastSeen ? 0.55 : 1;
    }
    for (const [id, container] of this.goldVisuals) {
      if (present.has(id)) continue;
      container.destroy({ children: true });
      this.goldVisuals.delete(id);
    }
  }

  private updateEntities(view: GameView, alpha: number): void {
    const present = new Set<number>();
    for (const entity of [...view.buildings, ...view.units]) {
      present.add(entity.id);
      const visual = this.ensureVisual(view, entity);
      if (!visual) continue;
      const center = entityCenter(entity);
      const interpolated = entity.kind === 'unit'
        ? { x: lerp(entity.previousX, entity.x, alpha), y: lerp(entity.previousY, entity.y, alpha) }
        : center;
      const world = tileToWorld(interpolated);
      visual.container.position.set(world.x, world.y);
      visual.container.zIndex = Math.floor((interpolated.x + interpolated.y) * 100) + (entity.kind === 'unit' ? 20 : 0);
      visual.container.visible = this.isOnScreen(world, 120);
      visual.selection.visible = this.selected.has(entity.id);
      this.updateEntityBody(view, entity, visual, alpha);
    }
    for (const [id, visual] of this.visuals) {
      if (present.has(id)) continue;
      visual.container.destroy({ children: true });
      this.visuals.delete(id);
    }
    this.cullChunks();
  }

  private ensureVisual(view: GameView, entity: Entity): EntityVisual | undefined {
    const cached = this.visuals.get(entity.id);
    if (cached?.typeId === entity.typeId && cached.ownerId === entity.ownerId) return cached;
    if (cached) {
      cached.container.destroy({ children: true });
      this.visuals.delete(entity.id);
    }
    const owner = view.players.find((player) => player.id === entity.ownerId);
    if (!owner) return undefined;
    const container = new Container();
    const body = new Container();
    const selection = new Sprite(selectionTexture());
    selection.anchor.set(0.5);
    selection.y = 7;
    selection.visible = false;
    const emblem = new Sprite(emblemTexture(owner.color, owner.emblem));
    emblem.anchor.set(0.5);
    emblem.scale.set(0.55);
    const health = new Graphics();
    const marker = new Text({ text: '', style: { fontFamily: 'Inter, sans-serif', fontSize: 9, fill: 0xe8e1cd, align: 'center' } });
    marker.anchor.set(0.5);
    const sprites: Sprite[] = [];
    const members: Sprite[] = [];
    let wallGraphics: Graphics | undefined;

    if (entity.kind === 'unit') {
      const rules = this.registry.getUnit(entity.typeId);
      if (!rules) return undefined;
      if (entity.maxMembers > 1) {
        for (let index = 0; index < entity.maxMembers; index += 1) {
          const sprite = new Sprite(unitTexture(rules, owner, index % 3));
          sprite.anchor.set(0.5, 0.85);
          sprite.scale.set(0.46);
          const column = index % 5;
          const row = Math.floor(index / 5);
          sprite.x = (column - 2) * 11;
          sprite.y = (row - 0.5) * 9 + (column % 2) * 2;
          members.push(sprite);
          sprites.push(sprite);
          body.addChild(sprite);
        }
        emblem.y = -35;
        health.y = -45;
        marker.y = -55;
        selection.scale.set(0.85, 0.85);
      } else {
        const sprite = new Sprite(unitTexture(rules, owner));
        sprite.anchor.set(0.5, 0.85);
        const scale = rules.role === 'beast' ? 1.15 : rules.role === 'siege' ? 0.9 : rules.role === 'scout' ? 0.65 : 0.8;
        sprite.scale.set(scale);
        sprites.push(sprite);
        body.addChild(sprite);
        emblem.y = rules.role === 'beast' ? -64 : -45;
        health.y = emblem.y + 9;
        marker.y = emblem.y - 10;
        selection.scale.set(rules.role === 'beast' ? 1.25 : 0.65);
      }
    } else {
      const rules = this.registry.getBuilding(entity.typeId);
      if (!rules) return undefined;
      if (rules.role === 'wall' || rules.role === 'gate') {
        // Walls and gates connect to adjacent passages with procedural
        // half-connectors, so a wall line reads as one continuous
        // fortification instead of loose sprites. Gates keep their gatehouse
        // sprite on top; walls are drawn fully procedurally.
        wallGraphics = new Graphics();
        body.addChild(wallGraphics);
        if (rules.role === 'gate') {
          const sprite = new Sprite(buildingTexture(rules, owner));
          sprite.anchor.set(0.5, 0.82);
          sprite.scale.set(0.65);
          sprites.push(sprite);
          body.addChild(sprite);
        }
        emblem.y = -82 * 0.65;
        health.y = emblem.y + 10;
        marker.y = emblem.y - 10;
        selection.scale.set(0.7, 0.7);
      } else {
        const sprite = new Sprite(buildingTexture(rules, owner));
        sprite.anchor.set(0.5, 0.82);
        const scale = Math.max(entity.width, entity.height) >= 3 ? 1.05 : 0.65;
        sprite.scale.set(scale);
        sprites.push(sprite);
        body.addChild(sprite);
        emblem.y = -82 * scale;
        health.y = emblem.y + 10;
        marker.y = emblem.y - 10;
        selection.scale.set(Math.max(0.7, entity.width * 0.55), Math.max(0.7, entity.height * 0.55));
      }
    }
    container.addChild(selection, body, health, emblem, marker);
    this.entityLayer.addChild(container);
    const visual: EntityVisual = {
      container, body, sprites, members, selection, emblem, health, marker,
      healthSignature: '', typeId: entity.typeId, ownerId: entity.ownerId,
      wallGraphics, wallSignature: '', wallTick: -1,
    };
    this.visuals.set(entity.id, visual);
    return visual;
  }

  private updateEntityBody(view: GameView, entity: Entity, visual: EntityVisual, alpha: number): void {
    const lastSeen = entity.kind === 'building' && entity.lastSeen === true;
    for (const sprite of visual.sprites) {
      sprite.tint = lastSeen ? 0x777777 : 0xffffff;
      sprite.alpha = lastSeen ? 0.55 : 1;
    }
    visual.emblem.visible = !lastSeen;
    visual.marker.text = lastSeen ? 'LAST SEEN' : '';
    if (entity.kind === 'unit') {
      const unitRules = this.registry.getUnit(entity.typeId);
      const motion = this.reduceMotion.value ? 0 : 1;
      const moving = entity.state === 'moving' || entity.state === 'harvesting';
      visual.members.forEach((sprite, index) => {
        sprite.visible = index < entity.members;
        const column = index % 5;
        const row = Math.floor(index / 5);
        const baseY = (row - 0.5) * 9 + (column % 2) * 2;
        sprite.y = baseY + (moving ? Math.sin((view.tick + alpha) * 0.7 + index * 1.7) * 1.2 * motion : 0);
      });
      if (entity.maxMembers === 1 && visual.sprites[0]) {
        visual.sprites[0].y = moving && !unitRules?.canHarvest
          ? Math.sin((view.tick + alpha) * 0.7) * 1.2 * motion
          : 0;
      }
      const cartWorking = unitRules?.canHarvest && (entity.harvestPhase === 'loading' || entity.harvestPhase === 'unloading');
      const cartTravelling = unitRules?.canHarvest && (entity.harvestPhase === 'toVein' || entity.harvestPhase === 'toYard');
      visual.body.y = cartWorking
        ? Math.sin((view.tick + alpha) * 0.9) * 1.5 * motion
        : cartTravelling ? Math.sin((view.tick + alpha) * 0.7) * 0.7 * motion : 0;
      visual.body.rotation = cartWorking
        ? Math.sin((view.tick + alpha) * 0.9) * 0.035 * motion
        : unitRules?.role === 'siege' && entity.attackFlash > 0
          ? Math.sin((view.tick + alpha) * 2) * 0.08 * motion
          : 0;
      if (entity.attackFlash > 0) {
        visual.body.x = Math.sin((view.tick + alpha) * 2) * 1.5 * motion;
        if (!unitRules?.canHarvest) visual.body.y += Math.cos((view.tick + alpha) * 2) * 0.8 * motion;
      } else {
        visual.body.x = 0;
      }
    } else {
      const construction = entity.constructionRemaining > 0 && entity.constructionTotal > 0
        ? ` ${Math.round((1 - entity.constructionRemaining / entity.constructionTotal) * 100)}%` : '';
      if (!lastSeen) visual.marker.text = construction;
      visual.body.alpha = entity.active ? 1 : 0.55;
      if (visual.wallGraphics) this.updateWallGraphics(view, entity, visual);
    }
    const ratio = lastSeen ? 0 : Math.max(0, entity.health / entity.maxHealth);
    const signature = `${ratio}:${this.selected.has(entity.id)}:${lastSeen}:${entity.kind === 'building' ? entity.constructionRemaining : entity.members}`;
    if (visual.healthSignature !== signature) {
      visual.healthSignature = signature;
      visual.health.clear();
      const width = entity.kind === 'building' ? 48 : entity.maxMembers > 1 ? 34 : 26;
      visual.health.x = -width / 2;
      visual.health.rect(0, 0, width, 4).fill({ color: 0x111511, alpha: 0.9 });
      if (!lastSeen) {
        const healthColor = ratio > 0.55 ? 0x7fa36b : ratio > 0.25 ? 0xd7b56d : 0xc96f62;
        visual.health.rect(0, 0, width * ratio, 4).fill({ color: healthColor });
      }
      visual.health.visible = !lastSeen && (this.selected.has(entity.id) || ratio < 1 || entity.ownerId === view.playerId);
    }
  }

  /**
   * Redraws a wall/gate's procedural connectors when its neighbor configuration
   * changes. Each segment draws half-connectors toward adjacent walls and gates;
   * two halves meet exactly at the shared tile-edge midpoint, so a wall line is
   * visually continuous in every isometric direction. Rebuilt at most once per
   * simulation tick.
   */
  private updateWallGraphics(view: GameView, entity: BuildingEntity, visual: EntityVisual): void {
    const graphics = visual.wallGraphics;
    if (!graphics || visual.wallTick === view.tick) return;
    visual.wallTick = view.tick;
    const rules = this.registry.getBuilding(entity.typeId);
    const role = rules?.role;
    if (!rules || (role !== 'wall' && role !== 'gate')) return;
    // Tile-space 4-neighborhood; world half-offsets follow tileToWorld.
    const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
    const halfOffsets = [[16, 8], [-16, 8], [-16, -8], [16, -8]] as const;
    let mask = 0;
    directions.forEach(([dx, dy], index) => {
      const connected = view.buildings.some((candidate) => {
        if (candidate.id === entity.id) return false;
        if (candidate.x !== entity.x + dx || candidate.y !== entity.y + dy) return false;
        const candidateRole = this.registry.getBuilding(candidate.typeId)?.role;
        return candidateRole === 'wall' || candidateRole === 'gate';
      });
      if (connected) mask |= 1 << index;
    });
    const lastSeen = entity.lastSeen === true;
    const signature = `${mask}:${rules.faction}:${role}:${lastSeen}`;
    if (visual.wallSignature === signature) return;
    visual.wallSignature = signature;
    graphics.clear();
    const owner = view.players.find((player) => player.id === entity.ownerId);
    const palette = wallPalette(rules, owner?.color ?? '#d7b56d');
    const height = role === 'gate' ? 34 : 30;
    for (let index = 0; index < 4; index += 1) {
      if (!(mask & (1 << index))) continue;
      const [mx, my] = halfOffsets[index];
      // Vertical curtain from this tile center to the edge midpoint.
      graphics.poly([0, -height, mx, my - height, mx, my, 0, 0]).fill({ color: palette.body });
      // Lighter walkway band along the top edge.
      graphics.poly([0, -height - 4, mx, my - height - 4, mx, my - height + 2, 0, -height + 2]).fill({ color: palette.top });
    }
    if (role === 'wall') {
      // Central post covers the joint between the half-connectors.
      const post = 6;
      graphics.poly([-post, -height - 6, post, -height - 6, post, 2, -post, 2]).fill({ color: palette.body });
      graphics.poly([-post, -height - 6, post, -height - 6, post, -height, -post, -height]).fill({ color: palette.top });
      graphics.rect(-post, -height * 0.5, post * 2, 4).fill({ color: palette.team });
    }
    graphics.alpha = lastSeen ? 0.55 : 1;
  }

  private updateRoutes(view: GameView): void {
    const graphics = this.routeGraphics;
    graphics.clear();
    for (const unit of view.units) {
      if (unit.ownerId !== view.playerId || !this.selected.has(unit.id)) continue;
      const start = tileToWorld(unit);
      graphics.moveTo(start.x, start.y);
      for (const point of unit.path.slice(unit.pathIndex)) {
        const world = tileToWorld(point);
        graphics.lineTo(world.x, world.y);
      }
      const order = unit.orders[0];
      const destination = order?.point ?? (order?.waypoints ? order.waypoints[order.waypointIndex ?? 0] : undefined);
      if (destination && unit.path.length === 0) {
        const world = tileToWorld(destination);
        graphics.lineTo(world.x, world.y);
      }
      graphics.stroke({ color: order?.type === 'patrol' ? 0x78a9c4 : 0xf2d48a, width: 1.5, alpha: 0.75 });
      if (destination) {
        const world = tileToWorld(destination);
        graphics.circle(world.x, world.y, 5).stroke({ color: 0xf2d48a, width: 1.5 });
      }
    }
    for (const building of view.buildings) {
      if (building.ownerId !== view.playerId || !this.selected.has(building.id) || !building.rallyPoint) continue;
      const center = tileToWorld(entityCenter(building));
      const rally = tileToWorld(building.rallyPoint);
      graphics.moveTo(center.x, center.y).lineTo(rally.x, rally.y).stroke({ color: 0x7fa36b, width: 1.5, alpha: 0.8 });
      graphics.circle(rally.x, rally.y, 6).fill({ color: 0x7fa36b, alpha: 0.65 });
    }
  }

  /**
   * Target markers show what the selected companies will actually attack: the
   * explicit target of their attack order (right-click, or A + click on an
   * enemy). A softer ring highlights the hostile entity under the cursor in
   * Attack Move mode before the order is issued.
   */
  private updateTargets(view: GameView): void {
    const graphics = this.targetGraphics;
    graphics.clear();
    const marked = new Set<number>();
    for (const unit of view.units) {
      if (unit.ownerId !== view.playerId || !this.selected.has(unit.id)) continue;
      const order = unit.orders[0];
      if (order?.type !== 'attack' || order.targetId === undefined) continue;
      marked.add(order.targetId);
    }
    for (const targetId of marked) {
      const entity = this.findViewEntity(view, targetId);
      if (entity) this.drawTargetMarker(graphics, entity, 0xe06c5f, 2.2, 0.95);
    }
    if (this.hoverTargetId !== undefined && !marked.has(this.hoverTargetId)) {
      const entity = this.findViewEntity(view, this.hoverTargetId);
      if (entity) this.drawTargetMarker(graphics, entity, 0xf2d48a, 1.6, 0.8);
    }
  }

  private findViewEntity(view: GameView, entityId: number): Entity | undefined {
    const entity = view.units.find((candidate) => candidate.id === entityId)
      ?? view.buildings.find((candidate) => candidate.id === entityId);
    // Last-seen ghosts are not live targets; the route line already points at
    // their remembered position.
    if (!entity || (entity.kind === 'building' && entity.lastSeen === true)) return undefined;
    return entity;
  }

  private drawTargetMarker(graphics: Graphics, entity: Entity, color: number, width: number, alpha: number): void {
    const visual = this.visuals.get(entity.id);
    const center = visual?.container.visible ? visual.container.position : tileToWorld(entityCenter(entity));
    const radius = entity.kind === 'building'
      ? Math.max(entity.width, entity.height) * 9 + 10
      : entity.maxMembers > 1 ? 20 : 14;
    graphics.circle(center.x, center.y, radius).stroke({ color, width, alpha });
    // Diagonal crosshair ticks make the marker read as a target, not as a
    // selection ring.
    const tick = radius * 0.45;
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const length = Math.hypot(dx, dy);
      graphics.moveTo(center.x + (dx / length) * (radius - tick), center.y + (dy / length) * (radius - tick));
      graphics.lineTo(center.x + (dx / length) * (radius + tick * 0.6), center.y + (dy / length) * (radius + tick * 0.6));
    }
    graphics.stroke({ color, width, alpha });
  }

  private updatePlacement(view: GameView): void {
    const graphics = this.placementGraphics;
    graphics.clear();
    for (const range of this.placement?.buildRanges ?? []) {
      const points: number[] = [];
      for (let index = 0; index < 72; index += 1) {
        const angle = index / 72 * Math.PI * 2;
        const world = tileToWorld({
          x: range.center.x + Math.cos(angle) * range.radius,
          y: range.center.y + Math.sin(angle) * range.radius,
        });
        points.push(world.x, world.y);
      }
      graphics.poly(points)
        .fill({ color: 0x7fa36b, alpha: 0.055 })
        .stroke({ color: 0xb9d9a7, width: 2, alpha: 0.72 });
    }
    if (this.hover) {
      const point = clampPoint(view.map, { x: Math.round(this.hover.x), y: Math.round(this.hover.y) });
      tilePolygon(graphics, point.x, point.y);
      graphics.stroke({ color: 0xeee8d8, width: 1, alpha: 0.55 });
    }
    if (!this.placement) return;
    for (const point of this.placement.points) {
      for (let y = 0; y < this.placement.height; y += 1) {
        for (let x = 0; x < this.placement.width; x += 1) {
          tilePolygon(graphics, Math.round(point.x) + x, Math.round(point.y) + y);
          graphics.fill({ color: this.placement.valid ? 0x7fa36b : 0xc96f62, alpha: 0.38 })
            .stroke({ color: this.placement.valid ? 0xb9d9a7 : 0xf0a298, width: 1.5 });
        }
      }
    }
  }

  private updateEffects(): void {
    const now = performance.now();
    const graphics = this.effectGraphics;
    graphics.clear();
    let shake = false;
    for (let index = this.effects.length - 1; index >= 0; index -= 1) {
      const effect = this.effects[index];
      const progress = (now - effect.started) / effect.duration;
      if (progress >= 1) {
        this.effects.splice(index, 1);
        continue;
      }
      const x = lerp(effect.from.x, effect.to.x, progress);
      const y = lerp(effect.from.y, effect.to.y, progress) - (effect.kind === 'siege' ? Math.sin(progress * Math.PI) * 45 : 0);
      if (effect.kind === 'melee') {
        this.drawMeleeSwing(graphics, effect, progress);
        graphics.circle(effect.to.x, effect.to.y, 4 + progress * 12).stroke({ color: 0xf2d48a, width: 2, alpha: 1 - progress });
      } else {
        graphics.moveTo(x - (effect.to.x - effect.from.x) * 0.04, y - (effect.to.y - effect.from.y) * 0.04)
          .lineTo(x, y).stroke({ color: effect.kind === 'siege' ? 0xd7b56d : 0xeee8d8, width: effect.kind === 'siege' ? 3 : 1.5 });
        graphics.circle(x, y, effect.kind === 'siege' ? 4 : 2).fill({ color: 0xf2d48a });
      }
      if (effect.kind === 'siege' && progress < 0.25) shake = true;
    }
    this.drawCartWork(graphics);
    if (shake && !this.reduceMotion.value) {
      this.world.x = Math.sin(now * 0.09) * 2;
      this.world.y = Math.cos(now * 0.07) * 1.5;
    } else {
      this.world.x = 0;
      this.world.y = 0;
    }
  }

  /** Draw a readable sword at the attacker, not only an impact ring at the target. */
  private drawMeleeSwing(graphics: Graphics, effect: AttackEffect, progress: number): void {
    const source = this.view?.units.find((unit) => unit.id === effect.sourceId);
    const rules = source ? this.registry.getUnit(source.typeId) : undefined;
    const heavy = rules?.damageArmor === 'heavy' || rules?.role === 'cavalry' || rules?.role === 'beast';
    const company = Boolean(source && source.maxMembers > 1);
    const memberIndexes = company
      ? [0, 2, 4].filter((index) => index < (source?.members ?? 0))
      : [0];
    if (memberIndexes.length === 0) memberIndexes.push(0);
    const baseAngle = Math.atan2(effect.to.y - effect.from.y, effect.to.x - effect.from.x);
    const swing = -1.2 + progress * 2.4;
    const bladeColor = heavy ? 0xfff1b8 : 0xd8d1b8;

    for (let index = 0; index < memberIndexes.length; index += 1) {
      const memberIndex = memberIndexes[index];
      const column = memberIndex % 5;
      const row = Math.floor(memberIndex / 5);
      const offset = company ? { x: (column - 2) * 11, y: (row - 0.5) * 9 + (column % 2) * 2 } : { x: 0, y: 0 };
      const hand = { x: effect.from.x + offset.x, y: effect.from.y + offset.y - 10 };
      const angle = baseAngle + swing + (index - (memberIndexes.length - 1) / 2) * 0.12;
      const length = heavy ? 20 : 14;
      const bladeStart = { x: hand.x + Math.cos(angle) * 4, y: hand.y + Math.sin(angle) * 4 };
      const tip = { x: hand.x + Math.cos(angle) * length, y: hand.y + Math.sin(angle) * length };
      graphics.moveTo(hand.x, hand.y).lineTo(bladeStart.x, bladeStart.y)
        .stroke({ color: 0x6b4a30, width: heavy ? 4 : 3, alpha: 1 - progress * 0.35 });
      graphics.moveTo(bladeStart.x, bladeStart.y).lineTo(tip.x, tip.y)
        .stroke({ color: bladeColor, width: heavy ? 3.5 : 2.25, alpha: 1 - progress * 0.45 });

      if (!this.reduceMotion.value) {
        const trailStart = baseAngle - 1.15;
        graphics.moveTo(hand.x + Math.cos(trailStart) * length, hand.y + Math.sin(trailStart) * length);
        for (let step = 1; step <= 6; step += 1) {
          const trailAngle = trailStart + (angle - trailStart) * (step / 6);
          graphics.lineTo(hand.x + Math.cos(trailAngle) * length, hand.y + Math.sin(trailAngle) * length);
        }
        graphics.stroke({ color: bladeColor, width: heavy ? 2.5 : 1.4, alpha: (1 - progress) * 0.65 });
      }
    }
  }

  /** Animate only carts present in the fog-filtered view; no raw state is read. */
  private drawCartWork(graphics: Graphics): void {
    const view = this.view;
    if (!view) return;
    const time = view.tick + this.renderAlpha;
    const motion = this.reduceMotion.value ? 0 : 1;
    for (const unit of view.units) {
      const rules = this.registry.getUnit(unit.typeId);
      const phase = unit.harvestPhase;
      if (!rules?.canHarvest || !phase) continue;
      const point = {
        x: lerp(unit.previousX, unit.x, this.renderAlpha),
        y: lerp(unit.previousY, unit.y, this.renderAlpha),
      };
      const world = tileToWorld(point);
      if (!this.isOnScreen(world, 120)) continue;
      if (unit.carryingGold > 0 || phase === 'toYard') {
        graphics.circle(world.x, world.y - 25 + Math.sin(time * 0.9) * 2 * motion, 4)
          .fill({ color: 0xf0d47a, alpha: 0.9 });
      }

      if (phase === 'toVein' || phase === 'toYard') {
        for (const wheelX of [-10, 10]) {
          const center = { x: world.x + wheelX, y: world.y + 7 };
          for (const spoke of [0, Math.PI / 2]) {
            const angle = time * 0.35 * motion + spoke;
            graphics.moveTo(center.x - Math.cos(angle) * 5, center.y - Math.sin(angle) * 5)
              .lineTo(center.x + Math.cos(angle) * 5, center.y + Math.sin(angle) * 5)
              .stroke({ color: 0x292d2c, width: 1.4, alpha: 0.85 });
          }
        }
        if (motion > 0) {
          graphics.circle(world.x - 15, world.y + 8 + Math.sin(time * 0.8) * 2, 2)
            .fill({ color: 0x9a8a68, alpha: 0.25 });
        }
        continue;
      }

      const total = phase === 'loading' ? this.registry.balance.cartLoadTicks : this.registry.balance.cartUnloadTicks;
      const progress = total > 0 ? Math.max(0, Math.min(1, 1 - unit.harvestTimer / total)) : 1;
      const center = { x: world.x, y: world.y - 18 };
      const start = -Math.PI / 2;
      const end = start + Math.PI * 2 * progress;
      graphics.moveTo(center.x + Math.cos(start) * 14, center.y + Math.sin(start) * 14);
      for (let step = 1; step <= 12; step += 1) {
        const angle = start + (end - start) * (step / 12);
        graphics.lineTo(center.x + Math.cos(angle) * 14, center.y + Math.sin(angle) * 14);
      }
      graphics.stroke({ color: 0xf0d47a, width: 2, alpha: 0.85 });

      const hand = { x: world.x + 12, y: world.y - 8 };
      const angle = -1.4 + Math.sin(time * 0.9) * 0.9 * motion;
      const tip = { x: hand.x + Math.cos(angle) * 17, y: hand.y + Math.sin(angle) * 17 };
      graphics.moveTo(hand.x, hand.y).lineTo(tip.x, tip.y).stroke({ color: 0x8a6742, width: 2.5 });
      const headAngle = angle + Math.PI / 2;
      graphics.moveTo(tip.x - Math.cos(headAngle) * 5, tip.y - Math.sin(headAngle) * 5)
        .lineTo(tip.x + Math.cos(headAngle) * 5, tip.y + Math.sin(headAngle) * 5)
        .stroke({ color: 0xd8d1b8, width: 3 });
      for (let index = 0; index < 3; index += 1) {
        const sparkleAngle = time * 1.4 * motion + index * 2.1;
        const radius = 8 + progress * 8;
        graphics.circle(
          world.x + Math.cos(sparkleAngle) * radius,
          world.y - 18 + Math.sin(sparkleAngle) * radius * 0.55,
          1.8,
        ).fill({ color: 0xf0d47a, alpha: 0.45 + progress * 0.45 });
      }
    }
  }

  private isOnScreen(world: Point, margin: number): boolean {
    const x = world.x * this.camera.scale.x + this.camera.x;
    const y = world.y * this.camera.scale.y + this.camera.y;
    return x >= -margin && y >= -margin && x <= this.container.clientWidth + margin && y <= this.container.clientHeight + margin;
  }
}
