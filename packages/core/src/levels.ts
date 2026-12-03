/**
 * Floors of a duplex or villa. The floor being edited keeps its plan in the
 * model's own fields (walls, rooms, openings...), so every operation, check
 * and view works on it unchanged; the other floors wait in `levels[i].plan`.
 * Switching floors swaps the two.
 */
import type { BuildingModel, FloorPlan, Level, Room, Wall } from './model';

const PLAN_KEYS = ['walls', 'openings', 'rooms', 'furniture', 'cores', 'zones', 'brief'] as const;

export const FLOOR_NAMES = ['Ground floor', 'First floor', 'Second floor', 'Third floor'];

export function levelsOf(model: BuildingModel): Level[] {
  return model.levels ?? [];
}

export function activeLevel(model: BuildingModel): number {
  return model.levels?.length ? Math.min(model.activeLevel ?? 0, model.levels.length - 1) : 0;
}

/** The plan in the model's own fields. */
export function currentPlan(model: BuildingModel): FloorPlan {
  const p: FloorPlan = { walls: model.walls, openings: model.openings, rooms: model.rooms, furniture: model.furniture };
  if (model.cores) p.cores = model.cores;
  if (model.zones) p.zones = model.zones;
  if (model.brief) p.brief = model.brief;
  return structuredClone(p);
}

function load(model: BuildingModel, plan: FloorPlan): void {
  for (const k of PLAN_KEYS) delete (model as unknown as Record<string, unknown>)[k];
  Object.assign(model, structuredClone(plan));
  model.walls ??= [];
  model.openings ??= [];
  model.rooms ??= [];
  model.furniture ??= [];
}

/** A model showing floor `i` (the same model when it is the floor being edited). */
export function floorModel(model: BuildingModel, i: number): BuildingModel {
  const levels = levelsOf(model);
  if (!levels.length || i === activeLevel(model)) return model;
  const m = structuredClone(model);
  load(m, levels[i]!.plan ?? { walls: [], openings: [], rooms: [], furniture: [] });
  m.activeLevel = i;
  m.levelName = levels[i]!.name;
  return m;
}

/** Every floor as its own model, ground first (just the model for a one-floor plan). */
export function allFloors(model: BuildingModel): BuildingModel[] {
  const levels = levelsOf(model);
  return levels.length ? levels.map((_, i) => floorModel(model, i)) : [model];
}

/** Make floor `i` the one being edited (in place). */
export function switchLevel(model: BuildingModel, i: number): void {
  const levels = levelsOf(model);
  if (i < 0 || i >= levels.length) throw new Error(`There is no floor ${i + 1}.`);
  const cur = activeLevel(model);
  if (i === cur) return;
  levels[cur]!.plan = currentPlan(model);
  load(model, levels[i]!.plan ?? { walls: [], openings: [], rooms: [], furniture: [] });
  delete levels[i]!.plan;
  model.activeLevel = i;
  model.levelName = levels[i]!.name;
}

/**
 * A new floor over `from`: the same outer walls and the same stair (and lift) in
 * the same place, with one open room inside to lay out. No doors or windows yet.
 */
export function upperFloorFrom(from: BuildingModel, name: string, terrace = false): FloorPlan {
  // On a terrace the outer walls are 3' parapets (same line and thickness, so the stair head room still fits).
  const ext: Wall[] = structuredClone(from.walls.filter((w) => w.kind === 'external'));
  const ids = new Set(ext.map((w) => w.id));
  // The open room keeps the outer walls as its bounds.
  const open = from.rooms.find((r) => !r.block && Object.values(r.bounds).every((b) => ids.has(b)));
  const rooms: Room[] = [];
  const label = terrace ? 'Open terrace' : 'Family lounge';
  const kind: Room['kind'] = terrace ? 'balcony' : 'living';
  if (open) rooms.push({ ...structuredClone(open), id: 'r-1', name: label, kind, wet: false });
  else if (ext.length) {
    const xs = ext.flatMap((w) => [w.a.x, w.b.x]);
    const ys = ext.flatMap((w) => [w.a.y, w.b.y]);
    const near = (pred: (w: Wall) => boolean) => ext.find(pred)!.id;
    rooms.push({
      id: 'r-1',
      name: label,
      kind,
      bounds: {
        top: near((w) => w.a.y === Math.min(...ys) && w.b.y === Math.min(...ys)),
        bottom: near((w) => w.a.y === Math.max(...ys) && w.b.y === Math.max(...ys)),
        left: near((w) => w.a.x === Math.min(...xs) && w.b.x === Math.min(...xs)),
        right: near((w) => w.a.x === Math.max(...xs) && w.b.x === Math.max(...xs)),
      },
      wet: false,
    } as Room);
  }
  const cores = structuredClone(from.cores ?? []).map((c) => ({ ...c, roomId: rooms[0]?.id ?? c.roomId }));
  void name;
  return { walls: ext, openings: [], rooms, furniture: [], cores };
}

/** Where each floor's stair sits, to check they line up. */
export function stairPositions(model: BuildingModel): { level: string; id: string; x: number; y: number; rotation: number }[] {
  return allFloors(model).flatMap((m, i) => (m.cores ?? []).filter((c) => c.kind === 'stair').map((c) => ({ level: levelsOf(model)[i]?.name ?? m.levelName, id: c.id, x: c.at.x, y: c.at.y, rotation: c.rotation })));
}

/** Is this model showing a roof terrace? */
export function isTerrace(model: BuildingModel): boolean {
  return levelsOf(model)[activeLevel(model)]?.kind === 'terrace';
}

/** Floors that are built (a roof terrace isn't a floor the columns carry). */
export function builtFloors(model: BuildingModel): number {
  const l = levelsOf(model);
  return l.length ? l.filter((x) => x.kind !== 'terrace').length : 1;
}
