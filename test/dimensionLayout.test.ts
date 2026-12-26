import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arrangeDimensions } from '../src/automation/dimensionLayout';
import { createCommands } from '../src/automation/commands';
import type { AutomationHost } from '../src/automation/host';
import { AgentError } from '../src/automation/protocol';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';

function setup() {
	const sketch = new SketchDocument();
	const revision = new SketchRevision(sketch);
	const host: AutomationHost = {
		sketch,
		revision,
		name: () => 'Test',
		busy: () => undefined,
		changed: () => {},
		restore: direction => sketch[direction](),
		newSketch: () => {},
		openFile: () => ({ notes: [] }),
		viewportState: () => undefined,
	};
	const run = createCommands(host) as (command: string, params?: unknown) => Promise<any>;
	const edit = (operations: unknown[]) =>
		run('edit', { expectedVersion: revision.version, label: 'Test edit', operations });
	const label = async (id: string): Promise<[number, number]> =>
		(await run('sketch', { include: ['dimensions'] })).dimensions.find((entry: any) => entry.id === id).label;
	return { sketch, run, edit, label };
}

const close = (actual: readonly number[], expected: readonly number[]) =>
	actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-3, `${actual} is not ${expected}`));

const plate = {
	op: 'draw',
	geometry: [
		{ as: 'plate', polyline: { points: [[0, 0], [80, 0], [60, 40], [0, 40]], closed: true } },
		{ as: 'bore', circle: { center: [25, 20], diameter: '16' } },
		{ as: 'inner', circle: { center: [25, 20], radius: '5' } },
	],
	constraints: [
		{ horizontal: 'plate.1' },
		{ as: 'width', distance: 'plate.1', expression: 80 },
		{ as: 'height', distance: 'plate.4', expression: 40 },
		{ as: 'slope', angle: ['plate.1', 'plate.2'], expression: 63.4349 },
		{ as: 'left', horizontal_distance: 'bore.center', expression: 25 },
		{ as: 'up', vertical_distance: 'bore.center', expression: 20 },
	],
};

/** Pairs of labels that lie on each other. All of them are close to upright boxes at this scale or far apart. */
function overlaps(sketch: SketchDocument): string[] {
	const view = new Viewport(1200, 900);
	view.zoom = 6;
	const labels = [...sketch.constraints.values()].flatMap(constraint => {
		const found = constraint.getFootprint?.(sketch, view);
		return found ? [{ id: constraint.id, ...found.label }] : [];
	});
	return labels.flatMap((a, index) =>
		labels.slice(index + 1).flatMap(b => {
			const turned = ({ angle, size }: typeof a) =>
				new Vec2(
					Math.abs(size.x * Math.cos(angle)) + Math.abs(size.y * Math.sin(angle)),
					Math.abs(size.x * Math.sin(angle)) + Math.abs(size.y * Math.cos(angle))
				);
			const [p, q] = [turned(a), turned(b)];
			const meet =
				Math.abs(a.center.x - b.center.x) < (p.x + q.x) / 2 && Math.abs(a.center.y - b.center.y) < (p.y + q.y) / 2;
			return meet ? [`${a.id} ${b.id}`] : [];
		})
	);
}

describe('places of dimensions', () => {
	it('puts a label where it is told, and says where it is', async () => {
		const { edit, label, run } = setup();
		await edit([
			plate,
			{ op: 'place_dimension', id: 'width', at: [30, -25] },
			{ op: 'place_dimension', id: 'height', at: [-18, 10] },
		]);
		const ids = (await run('sketch', { include: ['dimensions'] })).dimensions;
		const width = ids.find((entry: any) => entry.value === 80).id;
		const height = ids.find((entry: any) => entry.value === 40).id;
		close(await label(width), [30, -25]);
		close(await label(height), [-18, 10]);

		const moved = await edit([{ op: 'place_dimension', id: width, at: [40, -12] }]);
		assert.deepEqual(moved.moved, [width]);
		close(await label(width), [40, -12]);
		await run('history', { direction: 'undo' });
		close(await label(width), [30, -25]);
	});

	it('moves labels, never the geometry or a value', async () => {
		const { sketch, edit, run } = setup();
		await edit([plate, { op: 'offset', curves: ['plate.1'], distance: 6, side: 'inside' }]);
		const read = async () => {
			const { curves, dimensions } = await run('sketch');
			return { curves, values: dimensions.map(({ label, ...rest }: any) => rest) };
		};
		const before = await read();
		const angle = [...sketch.constraints.values()].find(({ type }) => type === 'angle')!;
		// On the other side of the vertex the mouse would turn to the other angle of the two lines.
		await edit([{ op: 'place_dimension', id: angle.id, at: [120, -30] }]);
		await edit([{ op: 'arrange_dimensions' }]);
		assert.deepEqual(await read(), before);
	});

	it('finds places where no two labels overlap, and finds the same ones again', async () => {
		const { sketch, edit } = setup();
		await edit([plate, { op: 'offset', curves: ['plate.1'], distance: 6, side: 'inside' }]);
		for (const { id, isDimensional } of [...sketch.constraints.values()])
			if (isDimensional) await edit([{ op: 'place_dimension', id, at: [30, 22] }]);
		assert.notDeepEqual(overlaps(sketch), []);
		await edit([{ op: 'arrange_dimensions' }]);
		assert.deepEqual(overlaps(sketch), []);
		const again = await edit([{ op: 'arrange_dimensions' }]);
		assert.equal(again.moved, undefined);
	});

	it('leaves the dimensions that it was not asked for', async () => {
		const { edit, run } = setup();
		await edit([plate]);
		const { dimensions } = await run('sketch');
		const [first] = dimensions;
		await edit([{ op: 'arrange_dimensions', ids: [first.id] }]);
		const after = (await run('sketch')).dimensions;
		assert.deepEqual(after.slice(1), dimensions.slice(1));
	});

	it('refuses what is not a dimension', async () => {
		const { sketch, edit } = setup();
		await edit([plate]);
		const level = [...sketch.constraints.values()].find(({ type }) => type === 'horizontal')!;
		for (const operation of [
			{ op: 'place_dimension', id: level.id, at: [0, 0] },
			{ op: 'place_dimension', id: 'c_none', at: [0, 0] },
			{ op: 'arrange_dimensions', ids: [level.id] },
		])
			await assert.rejects(edit([operation]), (error: unknown) => {
				assert.ok(error instanceof AgentError);
				assert.equal(error.code, 'invalid_operation');
				return true;
			});
	});

	it('does without anything to arrange', () => {
		assert.doesNotThrow(() => arrangeDimensions(new SketchDocument()));
	});
});
