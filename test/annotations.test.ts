import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCommands } from '../src/automation/commands';
import type { AutomationHost } from '../src/automation/host';
import { AgentError } from '../src/automation/protocol';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';
import { LeaderConstraint } from '../src/solver/constraints';
import { setAnnotationEnabled } from '../src/settings/preferences';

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
	const edit = (...operations: unknown[]) =>
		run('edit', { expectedVersion: revision.version, label: 'Test edit', operations });
	return { sketch, run, edit };
}

const refuses = (message: RegExp) => (error: unknown) => {
	assert.ok(error instanceof AgentError);
	assert.match(error.message, message);
	return true;
};
const close = (actual: readonly number[], expected: readonly number[], tolerance = 1e-3) =>
	actual.forEach((value, index) =>
		assert.ok(Math.abs(value - expected[index]) < tolerance, `${actual} is not ${expected}`)
	);
const view = () => {
	const viewport = new Viewport(1200, 900);
	viewport.zoom = 6;
	return viewport;
};
const text = (fields: object) => ({ op: 'draw', geometry: [{ as: 'title', text: { text: 'Bracket', ...fields } }] });
const plate = {
	op: 'draw',
	geometry: [
		{ as: 'plate', rect: { from: [0, 0], to: ['80', '40'] } },
		{ as: 'bore', circle: { center: ['25', '20'], diameter: '16' } },
	],
};

describe('texts of an agent', () => {
	it('are written at a place, and leave the drawing fully defined', async () => {
		const { sketch, run, edit } = setup();
		const drawn = await edit(plate);
		assert.equal(drawn.degreesOfFreedom, 0);
		const answer = await edit(text({ at: [0, -20], height: 7, bold: true }));
		assert.equal(answer.degreesOfFreedom, 0);
		assert.equal(answer.free, undefined);
		assert.deepEqual(answer.created, [{ id: answer.names.title, type: 'text' }]);
		assert.deepEqual(answer.bounds, drawn.bounds);
		const { sketch: status } = await run('status');
		assert.deepEqual([status.curves, status.degreesOfFreedom], [5, 0]);
		const report = await run('sketch');
		assert.equal(report.texts.length, 1);
		const [entry] = report.texts;
		assert.deepEqual([entry.text, entry.height, entry.bold, entry.align], ['Bracket', 7, true, 'left']);
		assert.equal(report.curves.length, 5);
		assert.deepEqual(report.points, []);
		// The letters start 1 mm inside of the frame.
		close(entry.corners[3].at, [-1, -21]);
		assert.equal(sketch.lines.size, 8);
	});

	it('go by the place that align and vertical name, and turn around it', async () => {
		const { run, edit } = setup();
		await edit(text({ at: [10, 20], align: 'right', vertical: 'top', angle: 90 }));
		const [{ corners, angle }] = (await run('sketch')).texts;
		assert.equal(angle, 90);
		close(corners[1].at, [9, 21]);
	});

	it('hold the size of a frame that is tied to the drawing in the degrees of freedom', async () => {
		const { run, edit } = setup();
		await edit(plate, text({ at: [0, -20] }));
		const report = await run('sketch');
		const answer = await edit({
			op: 'draw',
			constraints: [{ horizontal_distance: [report.texts[0].corners[0].id, report.curves[0].start.id], expression: 3 }],
		});
		assert.equal(answer.degreesOfFreedom, 4);
	});

	it('are changed, and get more room when they need it', async () => {
		const { sketch, run, edit } = setup();
		const { names } = await edit(text({ at: [0, 0] }));
		const corners = async () => (await run('sketch')).texts[0].corners.map(({ at }: any) => at);
		const before = await corners();
		await edit({ op: 'set_text', id: names.title, text: 'A bracket of steel\nand a second line', height: 8 });
		const after = await corners();
		close(after[3], before[3]);
		assert.ok(after[1][0] > before[1][0] + 20 && after[1][1] > before[1][1] + 8);
		assert.equal(sketch.texts.get(names.title)!.height, 8);
		await edit({ op: 'set_text', id: names.title, text: 'A' });
		close((await corners())[1], after[1]);
	});

	it('follow a curve, and go with it', async () => {
		const { sketch, run, edit } = setup();
		const { names } = await edit(plate, text({ on: 'bore', side: 'below' }));
		const [entry] = (await run('sketch', { ids: [names.bore] })).texts;
		assert.deepEqual([entry.on, entry.side, entry.align], [names.bore, 'below', 'center']);
		await edit({ op: 'remove', ids: [names.bore] });
		assert.equal(sketch.texts.size, 0);
	});

	it('are moved, copied and removed with their frames', async () => {
		const { sketch, run, edit } = setup();
		const { names } = await edit(text({ at: [0, 0] }), { op: 'transform', ids: ['title'], move: [5, 5] });
		close((await run('sketch')).texts[0].corners[3].at, [4, 4]);
		await edit({ op: 'transform', ids: [names.title], move: [0, 30], copy: true });
		assert.deepEqual([sketch.texts.size, sketch.lines.size], [2, 8]);
		await edit({ op: 'remove', ids: [names.title] });
		assert.deepEqual([sketch.texts.size, sketch.lines.size, sketch.points.size], [1, 4, 4]);
	});

	it('do not send the dimensions of the drawing around them', async () => {
		const { run, edit } = setup();
		await edit(plate, text({ at: [0, -150] }), { op: 'arrange_dimensions' });
		for (const { id, label } of (await run('sketch', { include: ['dimensions'] })).dimensions)
			assert.ok(label[1] > -60, `${id} is at ${label}`);
	});

	it('say what is wrong with them', async () => {
		const { edit } = setup();
		await assert.rejects(edit(text({})), refuses(/at a place, or on a curve/));
		await assert.rejects(edit(text({ at: [0, 0], align: 'middle' })), refuses(/align is one of/));
		await assert.rejects(edit(text({ at: [0, 0], text: ' ' })), refuses(/what to write/));
		await assert.rejects(edit(text({ on: 'nothing' })), refuses(/no "nothing"/));
		await assert.rejects(edit({ op: 'set_text', id: 'Text-9', text: 'A' }), refuses(/no text or leader/));
	});
});

describe('captions of dimensions', () => {
	it('stay around a value that changes, through saving and undo', async () => {
		const { sketch, run, edit } = setup();
		await edit(plate);
		const dimensions = async () => (await run('sketch', { include: ['dimensions'] })).dimensions;
		const { id } = (await dimensions()).find(({ type }: any) => type === 'diameter');
		await edit({ op: 'label_dimension', id, before: '6×', below: 'equally spaced' });
		await edit({ op: 'set_dimension', id, expression: 18 });
		const labels = (from: SketchDocument) => {
			const drawn = from.constraints.get(id) as unknown as { getLayout: Function };
			return drawn.getLayout(from, view()).text;
		};
		assert.equal(labels(sketch), '6×Ø18');
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG(undefined, 1)).success);
		assert.equal(labels(copy), '6×Ø18');
		assert.equal((await dimensions()).find((entry: any) => entry.id === id).below, 'equally spaced');

		await edit({ op: 'label_dimension', id, before: '', below: '' });
		assert.equal(sketch.constraints.get(id)!.caption, undefined);
		await run('history', { direction: 'undo' });
		assert.deepEqual(sketch.constraints.get(id)!.caption, { before: '6×', below: 'equally spaced' });
	});

	it('take up room on every kind of dimension', async () => {
		const { sketch, edit } = setup();
		await edit(
			{
				op: 'draw',
				geometry: [
					{ as: 'a', line: { from: [0, 0], to: [60, 0] } },
					{ as: 'b', line: { from: [0, 0], to: [40, 40] } },
					{ as: 'c', circle: { center: [30, 60], radius: '8' } },
					{ as: 'p', point: [50, 30] },
				],
				constraints: [
					{ distance: 'a', expression: 60 },
					{ angle: ['a', 'b'], expression: 45 },
					{ distance: ['p', 'a'], expression: 30 },
				],
			},
			{ op: 'offset', curves: ['c'], distance: 5, side: 'outside' }
		);
		const labelled = [...sketch.constraints.values()].filter(({ isDimensional }) => isDimensional);
		assert.deepEqual(new Set(labelled.map(({ type }) => type)).size, 5);
		for (const constraint of labelled) {
			const { size } = constraint.getFootprint!(sketch, view())!.label;
			constraint.caption = { before: '2×', below: 'a much longer text' };
			const { size: larger } = constraint.getFootprint!(sketch, view())!.label;
			assert.ok(larger.x > size.x && larger.y > size.y, constraint.type);
		}
	});

	it('are written in the inspector, each as a step to undo', () => {
		const sketch = new SketchDocument();
		const at = (x: number, y: number) => sketch.addPoint({ x, y }).id;
		const [a, b] = [at(0, 0), at(50, 0)];
		const line = sketch.addLine(a, b);
		sketch.addDistanceConstraint(a, b, 50);
		const id = [...sketch.constraints.values()].find(({ type }) => type === 'distance')!.id;
		let isPanelKept = false;
		const context: any = {
			sketch,
			renderPrimitivesSublist: () => '',
			getIcon: () => '',
			withoutSidebarRender: (change: () => void) => {
				isPanelKept = true;
				change();
				isPanelKept = false;
			},
		};
		const redrawn: boolean[] = [];
		sketch.onChange(() => redrawn.push(!isPanelKept));
		const constraint = () => sketch.constraints.get(id) as any;
		const write = (part: string, value: string) => {
			const listeners: Record<string, () => void> = {};
			const input = { value, addEventListener: (name: string, listener: () => void) => (listeners[name] = listener) };
			constraint().sidebarPanel.bindEvents(
				{
					querySelector: (s: string) => (s === `#insp-caption-${part}-${id}` ? input : null),
					querySelectorAll: () => [],
				},
				context
			);
			redrawn.length = 0;
			listeners.change();
			assert.deepEqual(redrawn, [false], 'The panel stays, so that Tab gets to the next field');
			return input.value;
		};
		const isOffered = () => constraint().sidebarPanel.render(context).includes(`insp-caption-before-${id}`);
		assert.ok(isOffered());
		sketch.updateDimensionalConstraint(id, '65');
		write('before', 'H = ');
		write('below', '<both> "sides"');
		assert.deepEqual(constraint().caption, { before: 'H = ', below: '<both> "sides"' });
		assert.equal(constraint().captioned('65'), 'H = 65');
		assert.ok(constraint().sidebarPanel.render(context).includes('value="&lt;both&gt; &quot;sides&quot;"'));

		setAnnotationEnabled('dimensionText', false);
		try {
			assert.ok(isOffered(), 'What is written can still be changed');
			sketch.undo();
			assert.deepEqual(constraint().caption, { before: 'H = ' });
			sketch.undo();
			assert.equal(constraint().caption, undefined);
			assert.equal(constraint().targetDistance, 65);
			assert.ok(!isOffered());
		} finally {
			setAnnotationEnabled('dimensionText', true);
		}
		assert.equal(write('after', '   '), '');
		assert.equal(constraint().caption, undefined, 'Spaces alone say nothing');
		sketch.addHorizontalConstraint(line.id);
		const other = [...sketch.constraints.values()].find(({ type }) => type === 'horizontal') as any;
		assert.ok(!other.sidebarPanel.render(context).includes('insp-caption'));
	});

	it('go with dimensions only', async () => {
		const { sketch, edit } = setup();
		const { names } = await edit(plate, { op: 'add_leader', as: 'note', to: 'bore', text: 'Hole' });
		await assert.rejects(edit({ op: 'label_dimension', id: names.note, before: 'a' }), refuses(/has no value/));
		await assert.rejects(edit({ op: 'set_dimension', id: names.note, expression: 5 }), refuses(/has no value/));
		const { id } = [...sketch.constraints.values()].find(({ type }) => type === 'radius')!;
		await assert.rejects(edit({ op: 'label_dimension', id }), refuses(/Give before/));
		await assert.rejects(edit({ op: 'label_dimension', id, below: 'a\nb' }), refuses(/one line/));
	});
});

describe('leaders', () => {
	const leaders = async (run: (command: string, params?: unknown) => Promise<any>) =>
		(await run('sketch', { include: ['dimensions'] })).leaders;

	it('point at a curve, hold nothing, and follow it', async () => {
		const { run, edit } = setup();
		const answer = await edit(plate, {
			op: 'add_leader',
			as: 'note',
			to: 'plate.right',
			touch: [80, 10],
			at: [95, 25],
			text: 'Ground',
			below: 'both sides',
		});
		assert.deepEqual([answer.degreesOfFreedom, answer.solver], [0, 'solved']);
		const [leader] = await leaders(run);
		assert.deepEqual(
			[leader.id, leader.to, leader.text, leader.below],
			[answer.names.note, answer.names['plate.right'], 'Ground', 'both sides']
		);
		close(leader.touches, [80, 10]);
		close(leader.label, [95, 25]);
		assert.equal((await run('status')).sketch.dimensions, 4 + 1);

		const { dimensions } = await run('sketch', { include: ['dimensions'] });
		const width = dimensions.find((entry: any) => entry.value === 80);
		await edit({ op: 'set_dimension', id: width.id, expression: 100 });
		const [moved] = await leaders(run);
		close(moved.touches, [100, 10]);
		close(moved.label, [115, 25]);
	});

	it('find a clear place by themselves, straight out of a circle towards a given one', async () => {
		const { run, edit } = setup();
		await edit(plate, { op: 'add_leader', to: 'bore', text: 'Reamed' });
		const [found] = await leaders(run);
		assert.ok(found.label.every(Number.isFinite));
		await edit({ op: 'remove', ids: [found.id] });
		const { names } = await edit({ op: 'draw', geometry: [{ as: 'pin', circle: { center: [120, 20], radius: 5 } }] });
		await edit({ op: 'add_leader', to: names.pin, text: 'Pin', at: [140, 20] });
		close((await leaders(run))[0].touches, [125, 20]);
	});

	it('are moved, reworded, saved and removed with their curve', async () => {
		const { sketch, run, edit } = setup();
		const { names } = await edit(plate, { op: 'add_leader', as: 'note', to: 'bore.center', text: 'A', at: [40, 60] });
		await edit(
			{ op: 'place_dimension', id: names.note, at: [50, 70] },
			{ op: 'set_text', id: names.note, text: 'Point', below: 'B' }
		);
		const copy = new SketchDocument();
		assert.ok(copy.importSVG(sketch.exportSVG(undefined, 1)).success);
		const saved = copy.constraints.get(names.note);
		assert.ok(saved instanceof LeaderConstraint);
		assert.deepEqual([saved.text, saved.below], ['Point', 'B']);
		close((await leaders(run))[0].label, [50, 70]);
		await edit({ op: 'remove', ids: [names.bore] });
		assert.equal(sketch.constraints.has(names.note), false);
	});

	it('stay with a circle that is trimmed into an arc', async () => {
		const { run, edit } = setup();
		await edit(
			{
				op: 'draw',
				geometry: [
					{ as: 'c', circle: { center: [0, 0], radius: 10 } },
					{ as: 'l', line: { from: [0, -20], to: [0, 20] } },
				],
			},
			{ op: 'add_leader', to: 'c', text: 'Rim', at: [20, 20] },
			{ op: 'trim', curve: 'c', at: [10, 0] }
		);
		close((await leaders(run))[0].touches, [-10, 0]);
	});

	it('are copied along, with a text that looks like an ID kept', async () => {
		const { sketch, run, edit } = setup();
		const { names } = await edit({ op: 'draw', geometry: [{ as: 'c', circle: { center: [0, 0], radius: 10 } }] });
		await edit(
			{ op: 'add_leader', to: names.c, text: names.c, at: [20, 20] },
			{ op: 'transform', ids: [names.c], move: [50, 0], copy: true }
		);
		const found = await leaders(run);
		assert.equal(found.length, 2);
		assert.deepEqual(new Set(found.map((leader: any) => leader.to)), new Set(sketch.circles.keys()));
		assert.deepEqual(
			found.map((leader: any) => leader.text),
			[names.c, names.c]
		);
	});

	it('can be dragged and picked on the canvas', async () => {
		const { sketch, edit } = setup();
		const { names } = await edit(plate, { op: 'add_leader', as: 'n', to: 'plate.top', text: 'Edge', at: [50, 60] });
		const leader = sketch.constraints.get(names.n) as LeaderConstraint;
		const viewport = view();
		const target = viewport.worldToScreen(new Vec2(20, 70));
		leader.moveLabelTo(target, sketch, viewport);
		const { anchor, label } = leader.getFootprint(sketch, viewport);
		close([anchor.x, anchor.y], [target.x, target.y]);
		assert.equal(leader.distanceTo(label.center, sketch, viewport), 0);
		assert.ok(sketch.getConstraintsForEntity('line', leader.targetId).includes(leader));
	});

	it('are refused where they make no sense', async () => {
		const { edit } = setup();
		await edit(plate);
		await assert.rejects(edit({ op: 'add_leader', to: 'x', text: 'A' }), refuses(/not a curve or a point/));
		await assert.rejects(edit(plate, { op: 'add_leader', to: 'plate', text: 'A' }), refuses(/already|several curves/));
		const place = { op: 'draw', geometry: [{ as: 'p', point: [5, 5] }] };
		await assert.rejects(edit(place, { op: 'add_leader', to: 'p', text: 'A\nB' }), refuses(/one line: put the second/));
		await assert.rejects(edit(place, { op: 'add_leader', to: 'p', text: 'A', touch: [1, 1] }), refuses(/is a point/));
	});
});
