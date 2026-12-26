import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCommands } from '../src/automation/commands';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';
import { DistanceConstraint, HorizontalConstraint } from '../src/solver/constraints';

function setup() {
	const sketch = new SketchDocument();
	const revision = new SketchRevision(sketch);
	const run = createCommands({
		sketch,
		revision,
		name: () => 'Test',
		busy: () => undefined,
		changed: () => {},
		restore: direction => sketch[direction](),
		newSketch: () => {},
		openFile: () => ({ notes: [] }),
		viewportState: () => undefined,
	}) as (command: string, params?: unknown) => Promise<any>;
	const edit = (...operations: unknown[]) =>
		run('edit', { expectedVersion: revision.version, label: 'Test edit', operations });
	const draw = (geometry: unknown[], constraints: unknown[] = []) => edit({ op: 'draw', geometry, constraints });
	const check = (near?: number) => run('check', near === undefined ? undefined : { near });
	return { sketch, revision, run, edit, draw, check };
}
const line = (as: string, from: unknown, to: unknown) => ({ as, line: { from, to } });
const plate = { as: 'r', rect: { from: [0, 0], to: ['60', '40'] } };

describe('the check of a sketch', () => {
	it('finds nothing in a sound drawing, and changes nothing', async () => {
		const { sketch, revision, draw, check, edit } = setup();
		assert.equal((await check()).clean, true);
		await draw([plate, { as: 'hole', circle: { center: ['30', '20'], diameter: '12' } }]);
		await edit({ op: 'arrange_dimensions' });
		const { version } = revision;
		const before = JSON.stringify(sketch.takeSnapshot());
		assert.deepEqual(await check(), { version, clean: true, solver: 'solved', degreesOfFreedom: 0, near: 0.1442 });
		assert.equal(revision.version, version);
		assert.equal(JSON.stringify(sketch.takeSnapshot()), before);
	});

	it('tells what can still move', async () => {
		const { draw, check, edit } = setup();
		await draw([plate, { as: 'hole', circle: { center: ['30', '20'], radius: 6 } }]);
		await edit({ op: 'arrange_dimensions' });
		const { clean, degreesOfFreedom, free } = await check();
		assert.deepEqual([clean, degreesOfFreedom, free], [true, 1, ['hole']]);
	});

	it('finds open ends and points that nearly meet', async () => {
		const { draw, check } = setup();
		await draw([{ as: 'p', polyline: { points: [[0, 0], [100, 0], [100, 50], [0, 50], [0, 0.15]] } }]);
		const { clean, openEnds, notJoined } = await check();
		assert.equal(clean, false);
		assert.deepEqual(openEnds, [
			{ end: 'p.1.start', at: [0, 0], nearly: 'p.4', gap: 0.15 },
			{ end: 'p.4.end', at: [0, 0.15], nearly: 'p.1', gap: 0.15 },
		]);
		assert.deepEqual(notJoined, [{ points: ['p.1.start', 'p.4.end'], at: [0, 0], gap: 0.15 }]);
		const strict = await check(0.1);
		assert.deepEqual(strict.openEnds, [{ end: 'p.1.start', at: [0, 0] }, { end: 'p.4.end', at: [0, 0.15] }]);
		assert.equal(strict.notJoined, undefined);
	});

	it('takes an end on another curve as closed, on a spline too, and leaves helper lines out', async () => {
		const { draw, check } = setup();
		await draw([
			plate,
			line('across', [20, 0], [20, 40]),
			{ as: 'axis', construction: true, line: { from: [-10, 20], to: [70, 20] } },
			{ as: 's', spline: { points: [[100, 0], [120, 15], [140, 0]] } },
			line('base', [100, 0], [140, 0]),
		]);
		assert.equal((await check()).openEnds, undefined);
	});

	it('finds points at one place that nothing holds together', async () => {
		const { sketch, check, edit } = setup();
		const at = (x: number, y: number) => sketch.addPoint({ x, y }).id;
		sketch.addLine(at(10, 10), at(50, 10));
		sketch.addLine(at(50, 10), at(50, 40));
		sketch.solve();
		const { notJoined } = await check();
		assert.deepEqual(notJoined, [{ points: ['Point-2', 'Point-3'], at: [50, 10], gap: 0 }]);
		await edit({ op: 'draw', constraints: [{ coincident: ['Point-2', 'Point-3'] }] });
		assert.equal((await check()).notJoined, undefined);
	});

	it('finds curves on top of each other, not those that cross or touch', async () => {
		const { draw, check } = setup();
		await draw([
			line('a', [0, 0], [100, 0]),
			line('inside', [20, 0], [50, 0]),
			line('beyond', [90, 0], [130, 0]),
			line('cross', [10, -10], [10, 30]),
			{ as: 'c', circle: { center: [60, 25], radius: 5 } },
			{ as: 'half', arc: { center: [60, 25], from: [65, 25], to: [55, 25] } },
			{ as: 'touching', circle: { center: [75, 25], radius: 10 } },
		]);
		assert.deepEqual((await check()).overlapping, [['a', 'inside'], ['a', 'beyond'], ['c', 'half']]);
	});

	it('finds redundant constraints, only as many as can go together', async () => {
		const { sketch, draw, check, edit } = setup();
		await draw([plate]);
		const { p1Id, p2Id } = sketch.lines.get(sketch.findByName('r.top')!)!;
		sketch.constraints.set('again', new HorizontalConstraint('again', p1Id, p2Id));
		sketch.solve();
		const { redundant } = await check();
		assert.equal(redundant.length, 1);
		assert.equal(redundant[0].type, 'horizontal');
		assert.deepEqual([...redundant[0].of].sort(), ['r.topLeft', 'r.topRight']);
		const { degreesOfFreedom } = await edit({ op: 'remove', ids: [redundant[0].id] });
		assert.equal(degreesOfFreedom, 0);
		assert.equal((await check()).redundant, undefined);
	});

	it('names the fewest constraints that contradict each other', async () => {
		const { sketch, draw, check, edit } = setup();
		await draw([plate, line('other', [0, 100], [30, 110])], [{ distance: 'other', expression: 35 }]);
		const { p1Id, p2Id } = sketch.lines.get(sketch.findByName('r.top')!)!;
		sketch.constraints.set('wrong', new DistanceConstraint('wrong', p1Id, p2Id, 50));
		sketch.solve();
		const { clean, solver, conflict, redundant } = await check();
		assert.deepEqual([clean, solver, redundant], [false, 'conflict', undefined]);
		const ids = conflict.map(({ id }: { id: string }) => id);
		assert.ok(ids.includes('wrong'));
		assert.ok(!ids.includes(sketch.findByName('other')));
		assert.ok(ids.length >= 2 && ids.length <= 4, ids.join());
		assert.ok(conflict.some(({ value }: { value?: number }) => value === 60));
		const other = ids.find((id: string) => id !== 'wrong');
		assert.equal((await edit({ op: 'remove', ids: [other] })).solver, 'solved');
	});

	it('finds labels that lie on something, until they are arranged', async () => {
		const { draw, check, edit } = setup();
		await draw([plate, { as: 'hole', circle: { center: ['30', '20'], diameter: '12' } }]);
		const { clean, crowdedLabels } = await check();
		assert.equal(clean, false);
		assert.ok(crowdedLabels.length > 0);
		for (const { label, on } of crowdedLabels) assert.ok(label && on.length > 0);
		await edit({ op: 'arrange_dimensions' });
		assert.equal((await check()).crowdedLabels, undefined);
	});

	it('refuses a wrong request', async () => {
		const { run } = setup();
		await assert.rejects(run('check', { near: 0 }), /near is a number/);
		await assert.rejects(run('check', { nearby: 1 }), /There is no "nearby"/);
	});
});

describe('a refused edit', () => {
	it('names the constraints that stand in the way', async () => {
		const { draw } = setup();
		await assert.rejects(
			draw([plate, line('a', [0, 60], [50, 70])], [{ distance: 'a', expression: 50 }, { parallel: ['a', 'r.bottom'] }, { perpendicular: ['a', 'r.top'] }]),
			/perpendicular of a, r\.top contradicts the other constraints\. It cannot hold together with: .*parallel of a\.start, a\.end, r\.bottomLeft, r\.bottomRight/
		);
	});

	it('names them for a new size too', async () => {
		const { draw, edit } = setup();
		await draw(
			[{ as: 't', polyline: { points: [[0, 0], [30, 0], [0, 40]], closed: true } }],
			[
				{ distance: 't.1', expression: 30, as: 'one' },
				{ distance: 't.2', expression: 50, as: 'two' },
				{ distance: 't.3', expression: 40, as: 'three' },
			]
		);
		await assert.rejects(
			edit({ op: 'set_dimension', id: 'two', expression: 90 }),
			/do not allow it\. It cannot hold together with: one \(distance of .*\); three \(distance of [^;]*\)\. Nothing was changed/
		);
	});
});

describe('measuring to an arc or an ellipse', () => {
	it('counts only what is drawn, from the nearest place', async () => {
		const { draw, run } = setup();
		await draw([
			{ as: 'quarter', arc: { center: [0, 0], from: [10, 0], to: [0, 10] } },
			{ as: 'oval', ellipse: { center: [100, 0], radii: [30, 10] } },
		]);
		const distance = async (...targets: unknown[]) => (await run('measure', { targets })).distance;
		assert.ok(Math.abs((await distance('quarter', [-10, -10])) - Math.hypot(20, 10)) < 1e-6);
		assert.ok(Math.abs((await distance('quarter', [6, 6])) - (10 - Math.hypot(6, 6))) < 1e-6);
		// Found from the formula of the ellipse, in small steps.
		let nearest = Infinity;
		for (let turn = 0; turn < 2 * Math.PI; turn += 1e-5)
			nearest = Math.min(nearest, Math.hypot(100 + 30 * Math.cos(turn) - 112, 10 * Math.sin(turn) - 5));
		assert.ok(Math.abs((await distance('oval', [112, 5])) - nearest) < 1e-6);
	});
});
