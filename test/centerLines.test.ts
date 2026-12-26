import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCommands } from '../src/automation/commands';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { centerStrokes } from '../src/model/centerLines';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';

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
	const ends = () => centerStrokes(sketch).map(stroke => stroke.map(({ x, y }) => [x, y].map(v => +v.toFixed(3) + 0)));
	return { sketch, run, edit, ends };
}
const circle = (as: string, center: unknown[], diameter: unknown) => ({ as, circle: { center, diameter } });
const draw = (...geometry: unknown[]) => ({ op: 'draw', geometry });

describe('center marks', () => {
	it('cross at the center, follow the circle and take no freedom', async () => {
		const { run, edit, ends } = setup();
		await edit({ op: 'set_parameter', name: 'd', expression: 20 }, draw(circle('a', ['30', '10'], 'd')));
		const answer = await edit({ op: 'add_center_marks', ids: ['Circle-1'], as: 'mark' });
		assert.equal(answer.degreesOfFreedom, 0);
		assert.deepEqual(answer.created, [{ id: answer.names.mark, type: 'center_mark' }]);
		assert.deepEqual(ends(), [
			[[30, 10], [43, 10]],
			[[30, 10], [17, 10]],
			[[30, 10], [30, 23]],
			[[30, 10], [30, -3]],
		]);
		const changed = await edit({ op: 'set_parameter', name: 'd', expression: 40 });
		assert.ok(changed.moved.includes(answer.names.mark));
		assert.deepEqual(ends()[0], [[30, 10], [53, 10]]);
		const report = await run('sketch');
		assert.deepEqual(report.centerMarks, [{ id: answer.names.mark, name: 'mark', of: 'Circle-1', extend: 3 }]);
		assert.ok(!report.constraints.some(({ type }: { type: string }) => type === 'center_mark'));
	});

	it('added again, change; and go with the curve or by themselves', async () => {
		const { sketch, run, edit, ends } = setup();
		await edit(draw(circle('a', [0, 0], '4'), circle('b', [20, 0], '4')));
		const { names } = await edit({ op: 'add_center_marks', ids: ['Circle-1', 'Circle-2'], as: 'm' });
		assert.deepEqual(ends()[0], [[0, 0], [3, 0]]);
		await edit({ op: 'add_center_marks', ids: ['Circle-1'], extend: 5 });
		assert.equal((await run('sketch')).centerMarks.length, 2);
		assert.ok(ends().some(([, [x]]) => x === 7));
		await edit({ op: 'remove', ids: [names['m.2']] });
		assert.equal(sketch.circles.size, 2);
		const gone = await edit({ op: 'remove', ids: ['Circle-1'] });
		assert.ok(gone.removed.includes(names['m.1']));
		assert.deepEqual(ends(), []);
	});

	it('turn towards the center of a ring, and leave its own circle to it', async () => {
		const { edit, ends } = setup();
		await edit(draw(circle('hub', [0, 0], '10'), circle('hole', [30, 40], '6')));
		await edit({ op: 'add_center_marks', ids: ['Circle-2'], around: 'Circle-1', extend: 2 });
		assert.deepEqual(ends().slice(0, 2), [
			[[30, 40], [27, 36]],
			[[30, 40], [33, 44]],
		]);
		assert.equal(ends().length, 4);
		await edit(draw(circle('ring', [0, 0], '100')), { op: 'set_line_type', ids: ['ring'], type: 'centerline' });
		assert.equal(ends().length, 2);
	});

	it('stay when a circle is cut to an arc, and follow a copy', async () => {
		const { run, edit, ends } = setup();
		await edit(
			draw(circle('a', [0, 0], 20), { as: 'cut', line: { from: [-20, 0], to: [20, 0] } }),
			{ op: 'add_center_marks', ids: ['a'] },
			{ op: 'transform', ids: ['a'], move: [50, 0], copy: true }
		);
		assert.equal((await run('sketch')).centerMarks.length, 2);
		assert.ok(ends().some(([[x]]) => x === 50));
		await edit({ op: 'trim', curve: 'Circle-1', at: [0, 10] });
		const { centerMarks, curves } = await run('sketch');
		const arc = curves.find(({ type }: { type: string }) => type === 'arc');
		assert.ok(centerMarks.some(({ of }: { of: string }) => of === arc.id));
	});

	it('are saved, undone and picked on the canvas', async () => {
		const { sketch, edit, ends } = setup();
		await edit(draw(circle('a', [0, 0], '20')), { op: 'add_center_marks', ids: ['a'] });
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG()).success);
		assert.equal(centerStrokes(copy).length, 4);
		const view = new Viewport(800, 600);
		const [mark] = [...sketch.constraints.values()].filter(({ type }) => type === 'center_mark');
		const near = mark.distanceTo!(view.worldToScreen(new Vec2(5, 0)), sketch, view);
		assert.ok(near !== null && near < 3);
		sketch.undo();
		assert.deepEqual(ends(), []);
	});
});

describe('centerlines', () => {
	it('go through two centers and past them', async () => {
		const { run, edit, ends } = setup();
		await edit(draw(circle('a', [0, 0], '10'), circle('b', [40, 0], '20')), {
			op: 'add_centerline',
			between: ['a', 'b'],
			extend: 2,
		});
		assert.deepEqual(ends(), [[[-7, 0], [52, 0]]]);
		const [axis] = (await run('sketch')).centerlines;
		assert.deepEqual([axis.between, axis.from, axis.to], [['Circle-1', 'Circle-2'], [-7, 0], [52, 0]]);
	});

	it('go past an arc only on the side where it is drawn', async () => {
		const { edit, ends } = setup();
		await edit(draw({ as: 's', slot: { from: [0, 0], to: [30, 0], width: 10 } }), {
			op: 'add_centerline',
			between: ['s.end1', 's.end2'],
			extend: 2,
		});
		assert.deepEqual(ends().map(([a, b]) => [Math.min(a[0], b[0]), Math.max(a[0], b[0])]), [[-7, 37]]);
		const other = setup();
		await other.edit(
			draw({ as: 'arc', arc: { center: [0, 0], from: [0, 10], to: [0, -10], clockwise: true } }, circle('b', [40, 0], 10)),
			{ op: 'add_centerline', between: ['arc', 'b'], extend: 2 }
		);
		assert.deepEqual(other.ends(), [[[-2, 0], [47, 0]]]);
	});

	it('go midway between two lines, parallel or not', async () => {
		const { edit, ends } = setup();
		await edit(
			draw(
				{ as: 'a', line: { from: [0, 0], to: [0, 30] } },
				{ as: 'b', line: { from: [20, 40], to: [20, 0] } },
				{ as: 'c', line: { from: [100, 0], to: [120, 10] } },
				{ as: 'd', line: { from: [100, 0], to: [120, -10] } }
			),
			{ op: 'add_centerline', between: ['a', 'b'], extend: 1 },
			{ op: 'add_centerline', between: ['c', 'd'], extend: 1 }
		);
		assert.deepEqual(ends(), [
			[[10, -1], [10, 41]],
			[[99, 0], [121, 0]],
		]);
	});

	it('are engineering lines in SVG and DXF', async () => {
		const { run, edit } = setup();
		await edit(
			draw(circle('a', [0, 0], '10'), circle('b', [40, 0], '20')),
			{ op: 'add_center_marks', ids: ['a', 'b'] },
			{ op: 'add_centerline', between: ['a', 'b'], extend: 30 }
		);
		const svg = (await run('exportDrawing', { format: 'svg' })).content;
		const layer = /<g id="centerlines"[^>]*stroke-dasharray[^>]*>([\s\S]*?)<\/g>/.exec(svg)![1];
		assert.equal(layer.match(/<line/g)!.length, 9);
		assert.ok(Number(/viewBox="(\S+)/.exec(svg)![1]) < -35);
		const dxf = (await run('exportDrawing', { format: 'dxf' })).content;
		assert.equal(dxf.match(/AcDbLine\r/g).length, 9);
		assert.ok(dxf.includes('8\r\ncenterlines\r\n'));
		const plain = (await run('exportDrawing', { format: 'svg', engineeringLines: false })).content;
		assert.ok(!plain.includes('centerlines'));
	});

	it('say what is wrong with them', async () => {
		const { edit } = setup();
		await edit(
			draw({ as: 'l', line: { from: [0, 0], to: [10, 0] } }, circle('a', [30, 0], 10), circle('b', [30, 0], 20))
		);
		const wrong: [object, RegExp][] = [
			[{ op: 'add_center_marks', ids: ['Line-1'] }, /has no center/],
			[{ op: 'add_center_marks', ids: ['Circle-1'], extend: -1 }, /extend is a number/],
			[{ op: 'add_centerline', between: ['Line-1', 'Circle-1'] }, /two centers/],
			[{ op: 'add_centerline', between: ['x', 'Line-1'] }, /two centers/],
			[{ op: 'add_centerline', between: ['Circle-1', 'Circle-2'] }, /at one place/],
			[{ op: 'add_centerline', between: ['Circle-1'] }, /between is two/],
		];
		for (const [operation, message] of wrong) await assert.rejects(edit(operation), message);
	});
});
