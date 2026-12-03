import { describe, expect, it } from 'vitest';
import { applyOperation, allFloors, costPlan, measure, measureFloor, parseOperation, runChecks, startDesign, levelsOf } from '../src';

const op = (n: string, a: unknown) => parseOperation(n, a);
const plot = [op('set_plot', { eastWest: "40'", northSouth: "60'" }), op('set_setback', { side: 'all', distance: "3'" })];

describe('duplex / villa floors', () => {
  it('starts a duplex with a ground and first floor, the stair on both in the same place', () => {
    const m = startDesign('shell', plot, 'Villa', { floors: 2, buildingType: 'duplex' }).model;
    expect(m.buildingType).toBe('duplex');
    expect(levelsOf(m).map((l) => l.name)).toEqual(['Ground floor', 'First floor']);
    expect(m.activeLevel).toBe(0);
    const [g, f] = allFloors(m);
    const sg = g!.cores!.find((c) => c.kind === 'stair')!;
    const sf = f!.cores!.find((c) => c.kind === 'stair')!;
    expect(sf.id).toBe(sg.id);
    expect(sf.at).toEqual(sg.at);
    expect(f!.rooms.map((r) => r.name)).toEqual(['Family lounge']);
    expect(f!.openings.length).toBe(0);
    expect(runChecks(m).filter((i) => i.code.startsWith('floor.'))).toEqual([]);
  });

  it('switches floors without losing either', () => {
    let m = startDesign('shell', plot, 'Villa', { floors: 2, buildingType: 'duplex' }).model;
    const ground = JSON.stringify(m.rooms);
    m = applyOperation(m, op('switch_floor', { floor: 1 })).model;
    expect(m.levelName).toBe('First floor');
    expect(m.rooms[0]!.name).toBe('Family lounge');
    m = applyOperation(m, op('switch_floor', { floor: 0 })).model;
    expect(JSON.stringify(m.rooms)).toBe(ground);
  });

  it('keeps the stair lined up when it moves on one floor', () => {
    let m = startDesign('shell', plot, 'Villa', { floors: 2, buildingType: 'duplex' }).model;
    const s = m.cores!.find((c) => c.kind === 'stair')!;
    m = applyOperation(m, op('switch_floor', { floor: 1 })).model;
    m = applyOperation(m, op('move_core', { coreId: s.id, direction: 'east', distance: "2'" })).model;
    const [g, f] = allFloors(m);
    expect(g!.cores!.find((c) => c.id === s.id)!.at).toEqual(f!.cores!.find((c) => c.id === s.id)!.at);
    expect(runChecks(m).some((i) => i.code === 'floor.stair-align')).toBe(false);
  });

  it('adds and removes floors, and costs every floor', () => {
    let m = startDesign('shell', plot, 'Villa', { floors: 2, buildingType: 'duplex' }).model;
    const two = measure(m).builtUpSqft;
    expect(two).toBe(measureFloor(allFloors(m)[0]!).builtUpSqft * 2);
    m = applyOperation(m, op('add_floor', {})).model;
    expect(levelsOf(m).map((l) => l.name)).toEqual(['Ground floor', 'First floor', 'Second floor']);
    expect(m.levelName).toBe('Second floor');
    expect(m.structure?.floors).toBe(3);
    expect(costPlan(m).builtUpSqft).toBe(Math.round((two / 2) * 3));
    m = applyOperation(m, op('remove_floor', { floor: 2 })).model;
    expect(levelsOf(m).length).toBe(2);
    expect(m.levelName).toBe('First floor');
  });

  it('a one-floor house has no floors list', () => {
    const m = startDesign('shell', plot, 'House', { floors: 1, buildingType: 'house' }).model;
    expect(m.levels).toBeUndefined();
    expect(m.buildingType).toBe('house');
  });
});

describe('laying out an upper floor', () => {
  it('gives three options of bedroom suites around the stair, which stays put', async () => {
    const { layoutOptions, checkBrief } = await import('../src');
    let m = startDesign('shell', plot, 'Villa', { floors: 2, buildingType: 'duplex' }).model;
    m = applyOperation(m, op('switch_floor', { floor: 1 })).model;
    m = applyOperation(m, op('set_brief', { items: [{ type: 'count', rooms: 'bedrooms', n: 3 }, { type: 'count', rooms: 'toilets', n: 3 }, { type: 'attached_toilet', rooms: 'bedrooms' }, { type: 'outer_wall', rooms: 'wet rooms' }] })).model;
    const stair = m.cores!.find((c) => c.kind === 'stair')!;
    const opts = await layoutOptions(m);
    expect(opts.length).toBeGreaterThanOrEqual(2);
    for (const o of opts) {
      const s = o.model.cores!.find((c) => c.id === stair.id)!;
      expect(s.at, o.strategy.name).toEqual(stair.at);
      const beds = o.model.rooms.filter((r) => r.kind === 'bedroom');
      const res = checkBrief(o.model);
      console.log(o.strategy.name, beds.map((b) => b.name).join(','), o.model.rooms.filter((r) => r.kind === 'toilet').length, res.filter((x) => x.met).length + '/' + res.length, 'errors', o.score.errors, runChecks(o.model).filter((i) => i.severity === 'error').map((i) => i.message).join(' | '));
      expect(o.model.openings.some((x) => x.label === 'Main door')).toBe(false);
    }
    expect(opts[0]!.model.rooms.filter((r) => r.kind === 'bedroom').length).toBe(3);
    expect(opts[0]!.score.errors).toBe(0);
  });
});
