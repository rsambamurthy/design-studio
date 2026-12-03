/**
 * Layouts for the upper floors of a duplex or villa. The staircase is already
 * fixed (it rises from the ground floor), so instead of slicing the whole
 * floor these lay bands of bedroom suites along the outer walls and leave the
 * middle, around the stair, as the family lounge. Each suite is a bedroom with
 * its toilet on the outer wall (and a dress area when there is depth left).
 */
import type { Rect } from './geometry';
import type { BuildingModel } from './model';
import { coreFootprint, coresOf } from './cores';
import { absorbDeadSpace, bm, c, shellRect, tidyZones, type LayoutPlan, type LayoutRoom, type LayoutZone, type Scheme, type SchemeInput } from './schemes';
import { activeLevel, allFloors } from './levels';

const LOUNGE = 'Family lounge';
type Band = { y0: number; y1: number; outer: 'top' | 'bottom' };

/** Rooms on lower floors, so names carry on (Bed 3, Toilet 3 on the first floor). */
function countsBelow(model: BuildingModel) {
  const below = allFloors(model).slice(0, activeLevel(model));
  const rooms = below.flatMap((m) => m.rooms);
  return { beds: rooms.filter((r) => r.kind === 'bedroom').length, toilets: rooms.filter((r) => r.kind === 'toilet').length, master: rooms.some((r) => /master/i.test(r.name)) };
}

/** Free stretches of [x0, x1] once the stair and lift (with their walls) are taken out. */
function freeIntervals(x0: number, x1: number, y0: number, y1: number, cores: Rect[]): [number, number][] {
  let out: [number, number][] = [[x0, x1]];
  for (const k of cores) {
    if (k.y1 <= y0 + 5 || k.y0 >= y1 - 5) continue;
    out = out.flatMap(([a, b]): [number, number][] => (k.x1 <= a || k.x0 >= b ? [[a, b]] : [...(k.x0 > a ? [[a, k.x0] as [number, number]] : []), ...(k.x1 < b ? [[k.x1, b] as [number, number]] : [])]));
  }
  return out;
}

/**
 * Bedroom suites in one or two bands (in coordinates where the bands run
 * along x at the top and bottom). Returns undefined when they can't fit.
 */
function bandsPlan(r: Rect, cores: Rect[], p: SchemeInput, two: boolean, backTop: boolean, names: ReturnType<typeof countsBelow>): LayoutPlan | undefined {
  const H = r.y1 - r.y0;
  const depthFt = Math.max(12, p.bedMin ? p.bedMin + 0.3 : 0);
  // A balcony runs along the outer wall in front of each bedroom: the band is that much deeper.
  const balc = p.balconyBeds ? c(4) : 0;
  let D = c(depthFt) + balc;
  const need = c(6);
  if (H - (two ? 2 : 1) * D < need) D = Math.floor((H - need) / (two ? 2 : 1));
  if (D < c(10)) return undefined;
  const bands: Band[] = two
    ? [{ y0: r.y0, y1: r.y0 + D, outer: 'top' }, { y0: r.y1 - D, y1: r.y1, outer: 'bottom' }]
    : [backTop ? { y0: r.y0, y1: r.y0 + D, outer: 'top' } : { y0: r.y1 - D, y1: r.y1, outer: 'bottom' }];
  // A band can't run through the stair: if the stair cuts deep into it, the bedrooms sit either side.
  const unitMin = (withToilet: boolean) => c(bm(p, 10)) + (withToilet ? c(5) : 0);
  const n = p.bedrooms;
  const attached = Math.min(p.toilets, n);
  let common = Math.max(0, p.toilets - n);
  type Slot = { band: Band; a: number; b: number; units: number; common: number };
  const slots: Slot[] = bands.flatMap((band) => freeIntervals(r.x0, r.x1, band.y0, band.y1, cores).map(([a, b]) => ({ band, a, b, units: 0, common: 0 })));
  // Hand out bedrooms to the widest stretches first.
  let left = n;
  for (let guard = 0; left > 0 && guard < 20; guard++) {
    const withT = n - left < attached;
    const slot = slots
      .filter((s) => s.b - s.a - (s.units * unitMin(true) + s.common * c(5)) >= unitMin(withT))
      .sort((x, y) => x.units - y.units || y.b - y.a - (x.b - x.a))[0];
    if (!slot) break;
    slot.units++;
    left--;
  }
  if (left === n) return undefined;
  for (const s of slots.sort((x, y) => y.b - y.a - (x.b - x.a))) {
    while (common > 0 && s.b - s.a - s.units * unitMin(true) - (s.common + 1) * c(5) >= 0) {
      s.common++;
      common--;
    }
  }
  const out: LayoutPlan = { rooms: [], zones: [] };
  let bed = 0;
  let toilet = 0;
  const bedName = (i: number) => (i === 0 && !names.master ? 'Master Bed' : `Bed ${names.beds + i + 1}`);
  const toiletName = () => `Toilet ${names.toilets + ++toilet}`;
  slots.sort((x, y) => (x.band.y0 - y.band.y0) || x.a - y.a);
  for (const s of slots) {
    const { band } = s;
    const outerY = band.outer === 'top' ? band.y0 : band.y1;
    const inner = band.outer === 'top' ? band.y1 : band.y0;
    const wet = (y: number) => (band.outer === 'top' ? [band.y0, Math.min(band.y1, band.y0 + y)] : [Math.max(band.y0, band.y1 - y), band.y1]) as [number, number];
    if (!s.units && !s.common) {
      out.zones.push({ name: LOUNGE, x0: s.a, x1: s.b, y0: band.y0, y1: band.y1 });
      continue;
    }
    // Widths: toilet columns fixed, bedrooms share the rest (the master a little more) up to a sensible
    // size; anything over opens into the family lounge, on the side towards the stair.
    type U = { bed?: string; toilet: boolean; weight: number };
    const units: U[] = [];
    for (let i = 0; i < s.units; i++) {
      units.push({ bed: bedName(bed), toilet: bed < attached, weight: bed === 0 ? 1.15 : 1 });
      bed++;
    }
    const tcol = c(5);
    const fixedW = units.filter((u) => u.toilet).length * tcol + s.common * tcol;
    const wsum = units.reduce((a, u) => a + u.weight, 0);
    const free = s.b - s.a - fixedW;
    const cap = c(Math.max(16, (p.bedMin ?? 0) + 4));
    const widths = units.map((u) => Math.min(Math.round((free * u.weight) / wsum), Math.round(cap * u.weight)));
    const spareW = Math.max(0, free - widths.reduce((a, w) => a + w, 0));
    // Toilet and dress depths: the toilet on the outer wall, a dress area behind it when there's room.
    const tDepth = D - c(8) >= 1300 ? c(8) : Math.max(c(6.5), D - c(4.5));
    type Piece = { w: number; kind: 'bed' | 'toilet' | 'common' | 'lounge'; u?: U };
    const pieces: Piece[] = [];
    units.forEach((u, i) => {
      const toiletFirst = u.toilet && i % 2 === 1;
      if (toiletFirst) pieces.push({ w: tcol, kind: 'toilet', u });
      pieces.push({ w: widths[i]!, kind: 'bed', u });
      if (u.toilet && !toiletFirst) pieces.push({ w: tcol, kind: 'toilet', u });
    });
    for (let k = 0; k < s.common; k++) pieces.push({ w: tcol, kind: 'common' });
    if (spareW > 1) {
      const mid = cores.length ? (cores[0]!.x0 + cores[0]!.x1) / 2 : (r.x0 + r.x1) / 2;
      const towardEnd = Math.abs(s.b - mid) < Math.abs(s.a - mid);
      if (towardEnd) pieces.push({ w: spareW, kind: 'lounge' });
      else pieces.unshift({ w: spareW, kind: 'lounge' });
    }
    let x = s.a;
    pieces.forEach((pc, k) => {
      const x0 = x;
      const x1 = k === pieces.length - 1 ? s.b : Math.round(x + pc.w);
      x = x1;
      const [ty0, ty1] = wet(tDepth);
      const rest = band.outer === 'top' ? [ty1, band.y1] : [band.y0, ty0];
      if (pc.kind === 'lounge') out.zones.push({ name: LOUNGE, x0, x1, y0: band.y0, y1: band.y1 });
      else if (pc.kind === 'bed') {
        if (balc) {
          // Bedroom behind, balcony on the outer wall, the full width of the room.
          const [by0, by1] = wet(balc);
          const [ry0, ry1] = band.outer === 'top' ? [by1, band.y1] : [band.y0, by0];
          out.rooms.push({ name: pc.u!.bed!, kind: 'bedroom', door: LOUNGE, x0, x1, y0: ry0, y1: ry1 });
          out.rooms.push({ name: `Balcony ${pc.u!.bed!.replace(/^Master Bed$/, 'M').replace(/^Bed /, '')}`, kind: 'balcony', door: pc.u!.bed, x0, x1, y0: by0, y1: by1 });
        } else out.rooms.push({ name: pc.u!.bed!, kind: 'bedroom', door: LOUNGE, x0, x1, y0: band.y0, y1: band.y1 });
      }
      else if (pc.kind === 'toilet') {
        out.rooms.push({ name: toiletName(), kind: 'toilet', door: pc.u!.bed, x0, x1, y0: ty0, y1: ty1 });
        if (rest[1]! - rest[0]! > 1) out.rooms.push({ name: `Dress ${pc.u!.bed!.replace(/^Master Bed$/, 'M').replace(/^Bed /, '')}`, kind: 'other', door: pc.u!.bed, x0, x1, y0: rest[0]!, y1: rest[1]! });
      } else {
        out.rooms.push({ name: toiletName(), kind: 'toilet', door: LOUNGE, x0, x1, y0: ty0, y1: ty1 });
        if (rest[1]! - rest[0]! > 1) out.zones.push({ name: LOUNGE, x0, x1, y0: rest[0]!, y1: rest[1]! });
      }
    });
    void outerY;
    void inner;
  }
  // The largest bedroom is the master (when the floors below have none).
  if (!names.master) {
    const beds = out.rooms.filter((q) => q.kind === 'bedroom');
    const big = beds.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0];
    if (big && big.name !== 'Master Bed') {
      const other = big.name;
      const tag = (n: string) => n.replace(/^Master Bed$/, 'M').replace(/^Bed /, '');
      const swap = (n?: string) => (n === 'Master Bed' ? other : n === other ? 'Master Bed' : n);
      for (const q of out.rooms) {
        q.door = swap(q.door);
        if (q.kind === 'bedroom') q.name = swap(q.name)!;
        else if (/^(Dress|Balcony) /.test(q.name)) {
          const [w, t] = q.name.split(' ');
          q.name = t === 'M' ? `${w} ${tag(other)}` : t === tag(other) ? `${w} M` : q.name;
        }
      }
    }
  }
  // The middle, around the stair, is the family lounge.
  const y0 = two || backTop ? r.y0 + D : r.y0;
  const y1 = two || !backTop ? r.y1 - D : r.y1;
  if (y1 - y0 > 1) out.zones.push({ name: LOUNGE, x0: r.x0, x1: r.x1, y0, y1 });
  return out;
}

const swapR = <T extends { x0: number; y0: number; x1: number; y1: number }>(q: T): T => ({ ...q, x0: q.y0, y0: q.x0, x1: q.y1, y1: q.x1 });

/** Lay suites out in the chosen arrangement, around the stair. */
function upperPlan(model: BuildingModel, p: SchemeInput, flip: { x?: boolean; y?: boolean }, mode: 'long' | 'short' | 'one'): LayoutPlan {
  const r0 = shellRect(model);
  if (!r0) throw new Error('The floor has no outer walls to lay out in.');
  const wide = r0.x1 - r0.x0 >= r0.y1 - r0.y0;
  // Bands run along the long sides ('long', 'one') or the short ones ('short').
  const turn = mode === 'short' ? wide : !wide;
  const cores = coresOf(model).map((k) => {
    const f = coreFootprint(k);
    const t = (k.enclosure?.thickness ?? 0) + 60;
    return { x0: f.x0 - t, y0: f.y0 - t, x1: f.x1 + t, y1: f.y1 + t };
  });
  const r = turn ? swapR(r0) : r0;
  const cs = turn ? cores.map(swapR) : cores;
  const names = countsBelow(model);
  // One band goes on the side away from the stair, leaving the lounge round it.
  const stairMid = cs.length ? (cs[0]!.y0 + cs[0]!.y1) / 2 : (r.y0 + r.y1) / 2;
  const backTop = mode === 'one' ? (stairMid > (r.y0 + r.y1) / 2) !== !!flip.y : !flip.y;
  const plan = bandsPlan(r, cs, p, mode !== 'one', backTop, names);
  if (!plan) throw new Error('The bedrooms do not fit on this floor around the stair.');
  let out = plan;
  if (turn) out = { ...out, rooms: out.rooms.map(swapR), zones: out.zones.map(swapR) };
  if (flip.x) {
    const fx = <T extends { x0: number; x1: number }>(q: T): T => ({ ...q, x0: r0.x0 + r0.x1 - q.x1, x1: r0.x0 + r0.x1 - q.x0 });
    out = { ...out, rooms: out.rooms.map(fx), zones: out.zones.map(fx) };
  }
  out.zones = tidyZones(tidyZones(out.zones as LayoutZone[]));
  absorbDeadSpace(out);
  if (p.balconyLounge) loungeBalcony(out, r0);
  out.rooms = out.rooms as LayoutRoom[];
  return out;
}

export const UPPER_SCHEMES: Scheme[] = [
  {
    id: 'upper-long',
    name: 'Suites front and back',
    description: 'Bedroom suites along both long walls, each with its toilet on the outer wall; the family lounge through the middle around the stair.',
    build: () => {
      throw new Error('planned directly');
    },
    plan: (m, p, f) => upperPlan(m, p, f, 'long'),
  },
  {
    id: 'upper-short',
    name: 'Suites at the ends',
    description: 'Bedroom suites across the two ends of the floor; a long family lounge between them with the stair.',
    build: () => {
      throw new Error('planned directly');
    },
    plan: (m, p, f) => upperPlan(m, p, f, 'short'),
  },
  {
    id: 'upper-one',
    name: 'Suites on one side',
    description: 'All bedroom suites along one long wall, away from the stair; a large family lounge on the other side.',
    build: () => {
      throw new Error('planned directly');
    },
    plan: (m, p, f) => upperPlan(m, p, f, 'one'),
  },
];

/** A balcony off the family lounge, where the lounge meets an outer wall: 4' deep, up to 14' long. */
function loungeBalcony(out: LayoutPlan, r: Rect) {
  type Hit = { z: LayoutZone; side: 'top' | 'bottom' | 'left' | 'right'; len: number };
  const hits: Hit[] = [];
  for (const z of out.zones.filter((q) => q.name === LOUNGE)) {
    if (Math.abs(z.y0 - r.y0) < 3) hits.push({ z, side: 'top', len: z.x1 - z.x0 });
    if (Math.abs(z.y1 - r.y1) < 3) hits.push({ z, side: 'bottom', len: z.x1 - z.x0 });
    if (Math.abs(z.x0 - r.x0) < 3) hits.push({ z, side: 'left', len: z.y1 - z.y0 });
    if (Math.abs(z.x1 - r.x1) < 3) hits.push({ z, side: 'right', len: z.y1 - z.y0 });
  }
  const h = hits.filter((x) => x.len >= c(8) && (x.side === 'top' || x.side === 'bottom' ? x.z.y1 - x.z.y0 : x.z.x1 - x.z.x0) >= c(4) + c(6)).sort((a, b) => b.len - a.len)[0];
  if (!h) return;
  const { z, side } = h;
  const along = side === 'top' || side === 'bottom';
  const len = Math.min(h.len, c(14));
  const mid = along ? (z.x0 + z.x1) / 2 : (z.y0 + z.y1) / 2;
  const a0 = Math.round(mid - len / 2);
  const a1 = a0 + len;
  const d = c(4);
  const b: LayoutRoom = along
    ? { name: 'Lounge balcony', kind: 'balcony', door: LOUNGE, x0: a0, x1: a1, y0: side === 'top' ? z.y0 : z.y1 - d, y1: side === 'top' ? z.y0 + d : z.y1 }
    : { name: 'Lounge balcony', kind: 'balcony', door: LOUNGE, y0: a0, y1: a1, x0: side === 'left' ? z.x0 : z.x1 - d, x1: side === 'left' ? z.x0 + d : z.x1 };
  // Cut the balcony out of the lounge: the strip beside it on either end, and the rest of the lounge behind.
  const pieces: LayoutZone[] = [];
  if (along) {
    if (a0 > z.x0 + 1) pieces.push({ name: LOUNGE, x0: z.x0, x1: a0, y0: b.y0, y1: b.y1 });
    if (a1 < z.x1 - 1) pieces.push({ name: LOUNGE, x0: a1, x1: z.x1, y0: b.y0, y1: b.y1 });
    pieces.push(side === 'top' ? { name: LOUNGE, x0: z.x0, x1: z.x1, y0: b.y1, y1: z.y1 } : { name: LOUNGE, x0: z.x0, x1: z.x1, y0: z.y0, y1: b.y0 });
  } else {
    if (a0 > z.y0 + 1) pieces.push({ name: LOUNGE, y0: z.y0, y1: a0, x0: b.x0, x1: b.x1 });
    if (a1 < z.y1 - 1) pieces.push({ name: LOUNGE, y0: a1, y1: z.y1, x0: b.x0, x1: b.x1 });
    pieces.push(side === 'left' ? { name: LOUNGE, y0: z.y0, y1: z.y1, x0: b.x1, x1: z.x1 } : { name: LOUNGE, y0: z.y0, y1: z.y1, x0: z.x0, x1: b.x0 });
  }
  out.zones = [...out.zones.filter((q) => q !== z), ...pieces];
  out.rooms.push(b);
}
