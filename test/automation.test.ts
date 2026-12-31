import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCommands } from '../src/automation/commands';
import { commandGuide } from '../src/automation/guide';
import type { AutomationHost, Draft } from '../src/automation/host';
import { AgentError, type ScreenshotOptions } from '../src/automation/protocol';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';

function setup(options: { busy?: () => string | undefined; agree?: boolean; alone?: boolean } = {}) {
	const sketch = new SketchDocument();
	const revision = new SketchRevision(sketch);
	const questions: string[] = [];
	const pictures: { asked: ScreenshotOptions; draft?: Draft }[] = [];
	let name = 'Untitled';
	const host: AutomationHost = {
		sketch,
		revision,
		name: () => name,
		busy: () => options.busy?.(),
		changed: () => {},
		restore: direction => sketch[direction](),
		newSketch: () => {
			sketch.clear();
			sketch.clearHistory();
			revision.markSaved();
			name = 'Untitled';
		},
		openFile: (file, content) => {
			const { success, error } = /\.dxf$/i.test(file) ? sketch.importDXF(content) : sketch.importSVG(content);
			if (success) {
				name = file;
				revision.markSaved();
			}
			return { ...(success ? {} : { error }), notes: [] };
		},
		viewportState: () => undefined,
		// Without a page there is nobody to ask, and nothing to draw on.
		...(options.alone
			? {}
			: {
					confirmReplace: async question => {
						questions.push(question);
						return options.agree ?? false;
					},
					exportDimensions: () => undefined,
					screenshot: async (asked, draft) => {
						pictures.push({ asked, draft });
						return { data: '', width: 1, height: 1 };
					},
				}),
	};
	const run = createCommands(host);
	const edit = (operations: unknown[], more: object = {}) =>
		run('edit', { expectedVersion: revision.version, label: 'Test edit', operations, ...more }) as Promise<any>;
	return { sketch, revision, run: run as (command: string, params?: unknown) => Promise<any>, edit, questions, pictures };
}

const refuses = (code: string, message?: RegExp) => (error: unknown) => {
	assert.ok(error instanceof AgentError, String(error));
	assert.equal(error.code, code, error.message);
	if (message) assert.match(error.message, message);
	return true;
};
const types = (sketch: SketchDocument) => [...sketch.constraints.values()].map(({ type }) => type).sort();

describe('agent edits', () => {
	it('draws the example of the guide, fully defined and as one undo step', async () => {
		const { sketch, run, edit } = setup();
		const answer = await edit(commandGuide.example);
		assert.equal(answer.solver, 'solved');
		assert.equal(answer.degreesOfFreedom, 0);
		assert.equal(answer.regions.length, 2);
		assert.ok(answer.names['plate.bottom'] && answer.names.hole);
		assert.equal(answer.version, (await run('status')).sketch.version);

		await run('edit', {
			expectedVersion: answer.version,
			label: 'Wider',
			operations: [{ op: 'set_parameter', name: 'width', expression: 80 }],
		});
		const hole = sketch.circles.get(answer.names.hole)!;
		assert.ok(Math.abs(sketch.getPoint(hole.centerId)!.x - 40) < 1e-6);

		assert.deepEqual((await run('history', { direction: 'undo', steps: 2 })).undone, ['Wider', 'Test edit']);
		assert.equal(sketch.lines.size, 0);
		assert.equal(sketch.parameters.size, 0);
		assert.deepEqual((await run('history', { direction: 'redo' })).redone, ['Test edit']);
		assert.equal(sketch.lines.size, 4);
	});

	it('changes nothing when one of the operations fails', async () => {
		const { sketch, revision, edit } = setup();
		const { version } = revision;
		await assert.rejects(
			edit([
				{ op: 'draw', geometry: [{ line: { from: [0, 0], to: [10, 0] } }] },
				{ op: 'remove', ids: ['Line-99'] },
			]),
			refuses('invalid_operation', /^Operation 2 \(remove\): There is no Line-99/)
		);
		assert.equal(revision.version, version);
		assert.equal(sketch.lines.size, 0);
		assert.equal(sketch.canUndo(), false);
	});

	it('refuses constraints that contradict each other', async () => {
		const { sketch, edit } = setup();
		await assert.rejects(
			edit([
				{
					op: 'draw',
					geometry: [{ as: 'r', rect: { from: [0, 0], to: [60, 40] } }],
					constraints: [
						{ distance: 'r.bottom', expression: 60 },
						{ distance: 'r.top', expression: 50 },
					],
				},
			]),
			refuses('invalid_operation')
		);
		assert.equal(sketch.lines.size, 0);
	});

	it('tries an edit without making it', async () => {
		const { sketch, revision, edit } = setup();
		const { version } = revision;
		const answer = await edit([{ op: 'draw', geometry: [{ circle: { center: [5, 5], radius: 3 } }] }], {
			dryRun: true,
		});
		assert.equal(answer.dryRun, true);
		assert.equal(answer.regions.length, 1);
		assert.equal(answer.version, version);
		assert.equal(revision.version, version);
		assert.equal(sketch.circles.size, 0);
	});

	it('draws an edit that it only tries, and tells what changes', async () => {
		const { sketch, revision, edit, pictures } = setup();
		const [keep, cut] = [
			{ as: 'keep', circle: { center: [0, 0], radius: '3' } },
			{ as: 'cut', circle: { center: [20, 0], radius: 3 } },
		];
		const { names } = await edit([{ op: 'draw', geometry: [keep, cut] }]);
		const { version } = revision;
		const operations = [
			{ op: 'remove', ids: [names.cut] },
			{ op: 'draw', geometry: [{ as: 'line', line: { from: [0, 10], to: [9, 10] } }] },
		];
		const answer = await edit(operations, { dryRun: true, picture: true });
		assert.deepEqual(answer.picture, { data: '', width: 1, height: 1 });
		const [{ asked, draft }] = pictures;
		const usual = { view: 'fit', maxSize: 1024, dimensions: true, constraints: false, grid: false, images: true };
		assert.deepEqual(asked, usual);
		assert.deepEqual(draft?.changed, [answer.names.line]);
		assert.deepEqual(draft?.removed, [names.cut]);
		assert.deepEqual([draft?.sketch.circles.size, draft?.sketch.lines.size], [1, 1]);
		assert.deepEqual([sketch.circles.size, sketch.lines.size, revision.version], [2, 0, version]);

		await edit(operations, { dryRun: true, picture: { highlight: false, maxSize: 300 } });
		assert.deepEqual(pictures[1].asked, { ...usual, maxSize: 300 });
		assert.deepEqual([pictures[1].draft?.changed, pictures[1].draft?.removed], [[], []]);

		await assert.rejects(edit(operations, { picture: true }), refuses('invalid_request', /dryRun/));
		await assert.rejects(edit(operations, { dryRun: true, picture: { size: 3 } }), refuses('invalid_request', /size/));
		assert.equal((await edit(operations, { dryRun: true, picture: false })).picture, undefined);
		assert.equal(pictures.length, 2);
		const alone = setup({ alone: true });
		await assert.rejects(alone.edit([operations[1]], { dryRun: true, picture: true }), refuses('unavailable'));
	});

	it('refuses an edit of a sketch that the agent has not read', async () => {
		const { sketch, revision, run } = setup();
		const { version } = revision;
		sketch.addPoint({ x: 1, y: 2 });
		await assert.rejects(
			run('edit', {
				expectedVersion: version,
				label: 'x',
				operations: [{ op: 'draw', geometry: [{ point: [0, 0] }] }],
			}),
			error => refuses('version_conflict')(error) && (error as AgentError).details?.version === revision.version
		);
	});

	it('waits while the user is busy', async () => {
		const { edit } = setup({ busy: () => 'The user is drawing.' });
		await assert.rejects(edit([{ op: 'draw', geometry: [{ point: [0, 0] }] }]), refuses('busy', /drawing/));
	});

	it('draws a centered rectangle with the constraints of its tool', async () => {
		const { sketch, edit } = setup();
		const { names, degreesOfFreedom } = await edit([
			{ op: 'draw', geometry: [{ as: 'r', rect: { center: [20, 10], width: 30, height: 12 } }] },
		]);
		assert.deepEqual(types(sketch), ['horizontal', 'midpoint', 'midpoint', 'perpendicular']);
		assert.equal(degreesOfFreedom, 4);
		assert.equal(sketch.lines.get(names['r.diagonal1'])!.lineType, 'construction');
	});

	it('makes circles on one center concentric', async () => {
		const { sketch, edit } = setup();
		await edit([
			{
				op: 'draw',
				geometry: [{ circle: { center: [20, 10], radius: 5 } }, { circle: { center: [20, 10], radius: 9 } }],
			},
		]);
		assert.deepEqual(types(sketch), ['concentric']);
	});

	it('keeps names through the operations of one edit', async () => {
		const { sketch, edit } = setup();
		const answer = await edit([
			{ op: 'draw', geometry: [{ as: 'a', line: { from: [0, 0], to: [10, 2] } }] },
			{ op: 'draw', constraints: [{ horizontal: 'a' }, { as: 'length', distance: 'a', expression: 25 }] },
			{ op: 'set_dimension', id: 'length', expression: 30 },
			{ op: 'set_line_type', ids: ['a'], type: 'centerline' },
		]);
		const line = sketch.lines.get(answer.names.a)!;
		assert.equal(line.lineType, 'centerline');
		assert.ok(Math.abs(sketch.getPoint(line.p2Id)!.x - 30) < 1e-4);
		assert.equal(answer.degreesOfFreedom, 0);
	});

	it('renames and deletes parameters', async () => {
		const { sketch, edit } = setup();
		await edit(commandGuide.example);
		await edit([{ op: 'rename_parameter', name: 'width', to: 'plate_width' }]);
		assert.ok([...sketch.constraints.values()].some(({ expression }) => expression === 'plate_width / 2'));
		await assert.rejects(edit([{ op: 'delete_parameter', name: 'plate_width' }]), refuses('invalid_operation'));
		assert.equal(sketch.parameters.size, 1);
	});

	it('removes a curve together with its end when both are listed', async () => {
		const { sketch, edit } = setup();
		const { names } = await edit([{ op: 'draw', geometry: [{ as: 'a', line: { from: [5, 5], to: [10, 2] } }] }]);
		const { p1Id } = sketch.lines.get(names.a)!;
		const answer = await edit([{ op: 'remove', ids: [names.a, p1Id] }]);
		assert.deepEqual(answer.removed, [names.a]);
		assert.equal(sketch.points.size, 0);
	});

	it('names what is wrong in a request', async () => {
		const { edit, run } = setup();
		await assert.rejects(edit([{ op: 'drow' }]), refuses('invalid_request', /Operation 1: op is one of/));
		await assert.rejects(edit([{ op: 'remove', id: 'a' }]), refuses('invalid_request', /remove has no "id"/));
		await assert.rejects(edit([{ op: 'remove' }]), refuses('invalid_request', /needs ids/));
		await assert.rejects(run('eval', {}), refuses('invalid_request'));
		await assert.rejects(run('sketch', { includes: [] }), refuses('invalid_request', /no "includes"/));
	});
});

describe('agent modifications', () => {
	const plate = { op: 'draw', geometry: [{ as: 'plate', rect: { from: [0, 0], to: [40, 20] } }] };
	const line = (as: string, from: number[], to: number[]) => ({ as, line: { from, to } });
	const curve = async (run: (command: string, params?: unknown) => Promise<any>, id: string) =>
		(await run('sketch', { ids: [id] })).curves.find((each: { id: string }) => each.id === id);
	const close = (actual: number, expected: number, what?: string) =>
		assert.ok(Math.abs(actual - expected) < 1e-3, `${what ?? ''} ${actual} is not ${expected}`);

	it('trims, and names what is left from the start of the curve', async () => {
		const { run, edit } = setup();
		const geometry = [line('a', [0, 0], [30, 0]), line('b', [10, -5], [10, 5]), line('c', [20, -5], [20, 5])];
		const { names } = await edit([
			{ op: 'draw', geometry },
			{ op: 'trim', curve: 'a', at: [15, 1], as: 'left' },
		]);
		const ends = await Promise.all([names['left.1'], names['left.2']].map(id => curve(run, id)));
		assert.deepEqual(
			ends.map(({ start, end }) => [start.at, end.at]),
			[
				[
					[0, 0],
					[10, 0],
				],
				[
					[20, 0],
					[30, 0],
				],
			]
		);
		await assert.rejects(
			edit([{ op: 'trim', curve: names.b, at: [10, 4] }]).then(() =>
				edit([
					{ op: 'draw', geometry: [line('d', [80, 0], [90, 0])] },
					{ op: 'trim', curve: 'd', at: [85, 0] },
				])
			),
			refuses('invalid_operation', /Nothing crosses "d".*Use remove/)
		);
	});

	it('keeps the name of a circle that a trim turns into an arc', async () => {
		const { run, edit } = setup();
		const { names, removed } = await edit([
			{ op: 'draw', geometry: [{ as: 'c', circle: { center: [0, 0], radius: 10 } }, line('l', [-15, 0], [15, 0])] },
			{ op: 'trim', curve: 'c', at: [0, -10] },
			{ op: 'draw', constraints: [{ radius: 'c', expression: 10 }] },
		]);
		assert.equal((await curve(run, names.c)).type, 'arc');
		assert.equal(removed, undefined);
	});

	it('breaks a curve and keeps all of it', async () => {
		const { sketch, edit } = setup();
		const { names } = await edit([
			{ op: 'draw', geometry: [line('a', [0, 0], [30, 0]), line('b', [10, -5], [10, 5])] },
			{ op: 'break', curve: 'a', at: [2, 0], as: 'part' },
		]);
		assert.ok(names['part.1'] && names['part.2']);
		assert.equal(sketch.lines.size, 3);
	});

	it('extends a line to the nearest curve or to a given one', async () => {
		const { run, edit } = setup();
		const geometry = [line('a', [0, 1], [10, 1]), line('b', [20, -5], [20, 5]), line('c', [30, -5], [30, 5])];
		const { names, version } = await edit([
			{ op: 'draw', geometry },
			{ op: 'extend', curve: 'a', end: 'end' },
		]);
		assert.deepEqual((await curve(run, names.a)).end.at, [20, 1]);
		await run('edit', {
			expectedVersion: version,
			label: 'Longer',
			operations: [{ op: 'extend', curve: names.a, end: 'end', to: names.c }],
		});
		assert.deepEqual((await curve(run, names.a)).end.at, [30, 1]);
		await assert.rejects(
			edit([{ op: 'extend', curve: names.a, end: 'start' }]),
			refuses('invalid_operation', /does not reach any curve/)
		);
	});

	it('says what an operation does to dimensions, and leaves those that follow a parameter', async () => {
		const geometry = [line('a', [0, 1], [10, 1]), line('b', [20, -5], [20, 5])];
		const dimension = (expression: number | string) => ({
			op: 'draw',
			geometry,
			constraints: [{ distance: 'a', expression }],
		});
		const plain = await setup().edit([dimension(10), { op: 'extend', curve: 'a', end: 'end' }]);
		assert.match(plain.notes[0], /is 20 now, and was 10/);

		const { sketch, edit } = setup();
		await edit([
			{ op: 'set_parameter', name: 'w', expression: 10 },
			dimension('w'),
			{ op: 'extend', curve: 'a', end: 'end' },
		]);
		const kept = [...sketch.constraints.values()].find(({ type }) => type === 'distance')!;
		assert.deepEqual([kept.value, kept.expression], [10, 'w']);

		const cut = await setup().edit([
			{
				op: 'draw',
				geometry: [line('a', [0, 1], [30, 1]), geometry[1]],
				constraints: [{ distance: 'a', expression: 30 }],
			},
			{ op: 'trim', curve: 'a', at: [25, 1] },
		]);
		assert.match(cut.notes[0], /no longer hold: distance/);
	});

	it('has coordinates follow a parameter to zero and across the axes, while sizes stay positive', async () => {
		const { sketch, edit } = setup();
		const { names } = await edit([
			{ op: 'set_parameter', name: 'turn', expression: 0 },
			{
				op: 'draw',
				geometry: [
					{ circle: { center: ['30 * cos(turn)', '30 * sin(turn)'], diameter: '10' }, as: 'c' },
					{ point: ['turn', '-turn'], as: 'p' },
					{ point: [0, 0], as: 'fixed' },
				],
			},
		]);
		const { centerId } = sketch.circles.get(names.c)!;
		for (const turn of [90, 180, 200, 270, 0]) {
			await edit([{ op: 'set_parameter', name: 'turn', expression: turn }]);
			const { x, y } = sketch.points.get(centerId)!;
			close(x, 30 * Math.cos((turn * Math.PI) / 180));
			close(y, 30 * Math.sin((turn * Math.PI) / 180));
			const p = sketch.points.get(names.p)!;
			close(p.x, turn);
			close(p.y, -turn);
			const fixed = sketch.points.get(names.fixed)!;
			assert.deepEqual([fixed.x, fixed.y], [0, 0]);
		}
		await assert.rejects(
			edit([{ op: 'draw', geometry: [{ circle: { center: [0, 0], radius: 'turn' } }] }]),
			/more than zero/
		);
	});

	it('rounds corners with one radius that follows a parameter', async () => {
		const { sketch, run, edit } = setup();
		const { names } = await edit([
			{ op: 'set_parameter', name: 'r', expression: 3 },
			plate,
			{
				op: 'fillet',
				corners: ['plate.bottomLeft', 'plate.bottomRight', ['plate.top', 'plate.left']],
				radius: 'r',
				as: 'round',
			},
		]);
		assert.equal(sketch.arcs.size, 3);
		close(sketch.arcs.get(names['round.2'])!.radius, 3);
		await edit([{ op: 'set_parameter', name: 'r', expression: 5 }]);
		for (const { radius } of sketch.arcs.values()) close(radius, 5);
		assert.equal((await run('sketch')).solver, 'solved');
	});

	it('rounds two lines that do not meet yet', async () => {
		const { run, edit } = setup();
		const { names } = await edit([
			{ op: 'draw', geometry: [line('a', [0, 1], [10, 1]), line('b', [20, 10], [20, 30])] },
			{ op: 'fillet', corners: [['a', 'b']], radius: 4, as: 'round' },
		]);
		assert.deepEqual((await curve(run, names.round)).center.at, [16, 5]);
	});

	it('says which radius would fit', async () => {
		const { edit, sketch } = setup();
		await assert.rejects(
			edit([plate, { op: 'fillet', corners: ['plate.bottomLeft', 'plate.topLeft'], radius: 12 }]),
			refuses('invalid_operation', /too large for these corners: it has to be less than 10\./)
		);
		await assert.rejects(
			edit([plate, { op: 'fillet', corners: ['plate.bottomLeft', ['plate.left', 'plate.bottom']], radius: 2 }]),
			refuses('invalid_operation', /listed twice/)
		);
		assert.equal(sketch.lines.size, 0);
	});

	it('cuts corners by a distance, two distances or an angle', async () => {
		const { run, edit } = setup();
		const { names, solver } = await edit([
			plate,
			{ op: 'chamfer', corners: ['plate.bottomLeft'], distance: 2, as: 'even' },
			{ op: 'chamfer', corners: [['plate.bottom', 'plate.right']], distances: [6, 3], as: 'uneven' },
			{ op: 'chamfer', corners: [['plate.top', 'plate.right']], distance: 4, angle: 30, as: 'slanted' },
		]);
		assert.equal(solver, 'solved');
		const box = async (id: string) => {
			const { targets } = await run('measure', { targets: [id] });
			return [Math.abs(targets[0].dx), Math.abs(targets[0].dy)];
		};
		const expected = { even: [2, 2], uneven: [6, 3], slanted: [4, 4 * Math.tan(Math.PI / 6)] };
		for (const [name, [dx, dy]] of Object.entries(expected)) {
			const found = await box(names[name]);
			close(found[0], dx, name);
			close(found[1], dy, name);
		}
		await assert.rejects(
			edit([{ op: 'chamfer', corners: [[names['plate.top'], names['plate.left']]], distance: 25 }]),
			refuses('invalid_operation')
		);
	});

	it('offsets a contour to the side asked for', async () => {
		const { sketch, edit } = setup();
		const { bounds, names } = await edit([
			plate,
			{ op: 'offset', curves: ['plate.bottom'], distance: 2, side: 'inside', as: 'inner' },
		]);
		assert.deepEqual(bounds, { min: [0, 0], max: [40, 20] });
		assert.equal(sketch.lines.size, 8);
		assert.ok(names['inner.4']);
		const outer = await edit([{ op: 'offset', curves: [names['plate.bottom']], distance: 3, side: 'outside' }]);
		assert.deepEqual(outer.bounds, { min: [-3, -3], max: [43, 23] });
		await assert.rejects(
			edit([{ op: 'offset', curves: [names['plate.bottom']], distance: 11, side: 'inside' }]),
			refuses('invalid_operation', /Nothing is left/)
		);
	});

	it('reports the size of what is drawn, without centers of arcs and handles of splines', async () => {
		const { run, edit } = setup();
		// A shallow arc over a chord: its center is far below, and its circle is far wider.
		const { bounds } = await edit([
			{
				op: 'draw',
				geometry: [line('chord', [-30, 0], [30, 0]), { arc: { from: [30, 0], through: [0, 10], to: [-30, 0] } }],
			},
		]);
		assert.deepEqual(bounds, { min: [-30, 0], max: [30, 10] });
		assert.deepEqual((await run('sketch')).bounds, bounds);

		const wave = setup();
		await wave.edit([
			{
				op: 'draw',
				geometry: [
					{
						spline: {
							points: [
								[0, 0],
								[10, 10],
								[20, 0],
							],
						},
					},
				],
			},
		]);
		const { min, max } = (await wave.run('sketch')).bounds;
		assert.ok(min[1] > -1 && max[1] < 11, `${min} ${max}`);

		const dot = await setup().edit([{ op: 'draw', geometry: [{ point: [3, 4] }] }]);
		assert.deepEqual(dot.bounds, { min: [3, 4], max: [3, 4] });
	});

	it('offsets an open curve towards a place, or to both sides', async () => {
		const { edit } = setup();
		const { names, bounds } = await edit([
			{ op: 'draw', geometry: [line('a', [0, 0], [10, 0])] },
			{ op: 'offset', curves: ['a'], distance: 2, side: [3, 9] },
		]);
		assert.deepEqual(bounds, { min: [0, 0], max: [10, 2] });
		const both = await edit([{ op: 'offset', curves: [names.a], distance: 4, side: 'both' }]);
		assert.deepEqual(both.bounds, { min: [0, -4], max: [10, 4] });
		await assert.rejects(
			edit([{ op: 'offset', curves: [names.a], distance: 4, side: 'inside' }]),
			refuses('invalid_operation', /open contour/)
		);
	});

	it('moves, turns and copies a shape by its name', async () => {
		const { sketch, edit } = setup();
		const { bounds, names } = await edit([
			{ op: 'draw', geometry: [{ as: 'plate', rect: { from: [10, 10], to: [50, 30] } }] },
			{ op: 'transform', ids: ['plate'], move: [0, 40], copy: true, as: 'other' },
			{ op: 'transform', ids: ['plate'], rotate: 90, center: [0, 0] },
		]);
		assert.equal(sketch.lines.size, 8);
		assert.ok(names['other.4']);
		assert.deepEqual(bounds, { min: [-30, 10], max: [50, 70] });
		assert.equal(sketch.getSelectedPrimitives().length, 0);
	});

	it('mirrors over an axis and stays symmetric', async () => {
		const { sketch, run, edit } = setup();
		const { names } = await edit([
			{ op: 'draw', geometry: [{ as: 'hole', circle: { center: [10, 5], radius: 2 } }] },
			{ op: 'mirror', ids: ['hole'], line: 'y', as: 'other' },
			{ op: 'draw', constraints: [{ horizontal_distance: 'hole.center', expression: 15 }] },
		]);
		assert.deepEqual((await curve(run, names.other)).center.at, [-15, 5]);
		assert.equal(types(sketch).filter(type => type === 'symmetry').length, 1);
	});

	it('repeats a hole around a point and follows an angle', async () => {
		const { sketch, run, edit } = setup();
		const hole = { op: 'draw', geometry: [{ as: 'hole', circle: { center: [10, 0], radius: 1 } }] };
		const { names } = await edit([
			{ op: 'set_parameter', name: 'turn', expression: 90 },
			hole,
			{ op: 'circular_pattern', ids: ['hole'], center: [0, 0], count: 3, angle: 'turn', as: 'ring' },
		]);
		const at = async (name: string) => (await curve(run, names[name])).center.at;
		assert.deepEqual(await at('ring.2'), [0, 10]);
		await edit([{ op: 'set_parameter', name: 'turn', expression: 180 }]);
		assert.deepEqual(await at('ring.1'), [0, 10]);
		const { constraints } = await run('sketch', { include: ['constraints'] });
		const pattern = constraints.find(({ id }: { id: string }) => id === names.ring);
		assert.deepEqual(pattern.of, [names.hole]);
		assert.deepEqual([pattern.count, pattern.angle, pattern.expression], [3, 180, 'turn']);
		assert.deepEqual(pattern.copies, [[names['ring.1']], [names['ring.2']]]);

		const full = await edit([
			{ op: 'circular_pattern', ids: [names.hole], center: [30, 0], count: 4, skip: [2], as: 'other' },
		]);
		assert.equal(sketch.circles.size, 5);
		assert.ok(full.names['other.2']);
	});

	it('repeats a shape along the axes in any order, and along a line', async () => {
		const { sketch, run, edit } = setup();
		const { names } = await edit([
			{ op: 'set_parameter', name: 'step', expression: 10 },
			{ op: 'draw', geometry: [{ as: 'hole', circle: { center: [5, 5], radius: 1 } }] },
			{
				op: 'rectangular_pattern',
				ids: ['hole'],
				first: { count: 2, distance: 'step', along: 'y' },
				second: { count: 3, distance: 20, along: 'x' },
				skip: [[1, 2]],
				as: 'grid',
			},
		]);
		assert.equal(sketch.circles.size, 5);
		const places = async () => (await run('sketch')).curves.map(({ center }: any) => center.at.join()).sort();
		assert.deepEqual(await places(), ['25,15', '25,5', '45,5', '5,15', '5,5']);
		await edit([{ op: 'set_parameter', name: 'step', expression: 12 }]);
		assert.deepEqual(await places(), ['25,17', '25,5', '45,5', '5,17', '5,5']);
		const { constraints } = await run('sketch', { include: ['constraints'] });
		const { first, second, skip } = constraints.find(({ id }: { id: string }) => id === names.grid);
		assert.deepEqual(first, { count: 3, distance: 20 });
		assert.deepEqual(second, { count: 2, distance: 12, expression: 'step' });
		assert.deepEqual(skip, [[2, 1]]);

		const diagonal = await edit([
			{ op: 'draw', geometry: [line('way', [100, 0], [103, 4]), { as: 'dot', point: [100, 50] }] },
			{ op: 'rectangular_pattern', ids: ['dot'], first: { count: 2, distance: 10, along: 'way' }, as: 'dots' },
		]);
		assert.deepEqual({ ...sketch.getPoint(diagonal.names['dots.1']) }.x, 106);
	});

	it('names what is wrong in a modification', async () => {
		const { edit } = setup();
		const wrong = (operation: object, message: RegExp, code = 'invalid_operation') =>
			assert.rejects(edit([plate, operation]), refuses(code, message));
		await wrong({ op: 'trim', curve: 'plate.top' }, /trim needs at: \[x, y\]/, 'invalid_request');
		await wrong({ op: 'offset', curves: ['plate.top'], distance: 1, side: 'up' }, /side is inside/, 'invalid_request');
		await wrong({ op: 'fillet', corners: ['plate.top'], radius: 1 }, /is a curve/);
		await wrong({ op: 'chamfer', corners: ['plate.topLeft'], distances: [1, 2] }, /Name the two lines/);
		await wrong({ op: 'mirror', ids: ['plate'], line: 'plate.top' }, /not one of the objects/);
		await wrong({ op: 'mirror', ids: ['x'], line: 'y' }, /not a curve or a point/);
		await wrong({ op: 'circular_pattern', ids: ['plate'], center: 'origin', count: 1 }, /from 2 to 100/);
		await wrong({ op: 'rectangular_pattern', ids: ['plate'], first: { count: 2, distance: 0 } }, /not zero/);
		await wrong({ op: 'transform', ids: ['plate'] }, /Give move, rotate or scale/);
	});
});

describe('agent undo', () => {
	it('stops at a change of the user', async () => {
		const { sketch, run, edit } = setup();
		await edit([{ op: 'draw', geometry: [{ point: [3, 3] }] }]);
		sketch.addPoint({ x: 1, y: 2 });
		await assert.rejects(run('history', { direction: 'undo' }), refuses('invalid_operation', /user's/));
		assert.equal(sketch.points.size, 2);
		const { undone } = await run('history', { direction: 'undo', steps: 2, includeUser: true });
		assert.deepEqual(undone, ['A change of the user', 'Test edit']);
		assert.equal(sketch.points.size, 0);
	});

	it('does not take what the user does next into its own step', async () => {
		const { sketch, edit } = setup();
		await edit([{ op: 'draw', geometry: [{ point: [3, 3] }] }]);
		assert.deepEqual(sketch.historyLabels(), ['Test edit']);
		sketch.addPoint({ x: 1, y: 2 });
		assert.deepEqual(sketch.nextHistoryStep('undo'), {});
		sketch.undo();
		assert.deepEqual(sketch.nextHistoryStep('undo'), { label: 'Test edit' });
		assert.equal(sketch.points.size, 1);
	});
});

describe('agent reports', () => {
	it('gives curves, dimensions and parameters by the sections asked for', async () => {
		const { run, edit } = setup();
		const { names } = await edit(commandGuide.example);
		const report = await run('sketch', { include: ['curves', 'dimensions', 'parameters'] });
		assert.equal(report.curves.length, 5);
		assert.equal(report.constraints, undefined);
		assert.deepEqual(report.parameters, [{ name: 'width', expression: '60', value: 60 }]);
		const diameter = report.dimensions.find(({ type }: { type: string }) => type === 'diameter');
		assert.equal(diameter.value, 12);
		assert.deepEqual(diameter.of, [names.hole]);
		const only = await run('sketch', { ids: [names.hole] });
		assert.deepEqual(
			only.curves.map(({ id }: { id: string }) => id),
			[names.hole]
		);
		assert.equal(only.dimensions.length, 3);
	});

	it('measures curves and the space between them', async () => {
		const { run, edit } = setup();
		const { names } = await edit([
			{
				op: 'draw',
				geometry: [
					{ as: 'line', line: { from: [10, 0], to: [10, 30] } },
					{ as: 'flat', line: { from: [20, 0], to: [40, 0] } },
					{ as: 'a', circle: { center: [30, 40], radius: 5 } },
					{ as: 'b', circle: { center: [60, 40], radius: 10 } },
				],
			},
		]);
		const measure = (...targets: unknown[]) => run('measure', { targets });
		assert.equal((await measure(names.line)).targets[0].length, 30);
		const circles = await measure(names.a, names.b);
		assert.ok(Math.abs(circles.distance - 15) < 1e-5, String(circles.distance));
		assert.equal(circles.centerDistance, 30);
		const lines = await measure(names.line, names.flat);
		assert.equal(lines.angle, 90);
		assert.ok(Math.abs(lines.distance - 10) < 1e-5);
		assert.ok(Math.abs((await measure([0, 40], names.a)).distance - 25) < 1e-5);
		const { approxArea } = (await measure({ region: [30, 40] })).targets[0];
		assert.ok(Math.abs(approxArea - Math.PI * 25) < 0.5, String(approxArea));
		await assert.rejects(measure('Line-99'), refuses('not_found'));
	});
});

describe('agent files', () => {
	it('exports a clean SVG and saves one that opens again', async () => {
		const { sketch, run, edit } = setup();
		await edit(commandGuide.example);
		const drawing = await run('exportDrawing', { format: 'svg' });
		assert.match(drawing.content, /<path|<circle/);
		assert.doesNotMatch(drawing.content, /metadata/);
		assert.match((await run('exportDrawing', { format: 'dxf', units: 'in' })).content, /ENTITIES/);
		await assert.rejects(run('exportDrawing', { format: 'dxf', units: 'px' }), refuses('invalid_request'));

		const { content } = await run('saveCopy');
		assert.equal((await run('status')).sketch.unsavedChanges, true);
		const other = setup();
		const opened = await other.run('openFile', { name: 'plate.svg', content });
		assert.equal(opened.opened, 'plate.svg');
		assert.equal(opened.sketch.unsavedChanges, false);
		assert.equal(other.sketch.constraints.size, sketch.constraints.size);
	});

	it('asks the user before unsaved changes are lost', async () => {
		const kept = setup();
		await kept.edit([{ op: 'draw', geometry: [{ point: [3, 3] }] }]);
		await assert.rejects(kept.run('newSketch'), refuses('needs_user'));
		assert.equal(kept.questions.length, 1);
		assert.equal(kept.sketch.points.size, 1);

		const dropped = setup({ agree: true });
		await dropped.edit([{ op: 'draw', geometry: [{ point: [3, 3] }] }]);
		await assert.rejects(dropped.run('newSketch'), refuses('needs_user'));
		await Promise.resolve();
		assert.equal(dropped.sketch.points.size, 0);
	});

	it('keeps unsaved changes where there is nobody to ask, and says what needs a page', async () => {
		const { run, edit, revision, sketch } = setup({ alone: true });
		assert.equal((await run('newSketch')).created, true);
		await edit([{ op: 'draw', geometry: [{ point: [3, 3] }] }]);
		await assert.rejects(run('newSketch'), refuses('not_allowed', /save_copy first/));
		assert.equal(sketch.points.size, 1);
		await assert.rejects(run('screenshot'), refuses('unavailable'));
		await assert.rejects(run('exportDrawing', { format: 'svg', dimensions: true }), refuses('unavailable'));
		revision.markSaved();
		assert.equal((await run('newSketch')).created, true);
	});

	it('refuses a file that cannot be read without a question', async () => {
		const { run, edit, questions } = setup();
		await edit([{ op: 'draw', geometry: [{ point: [3, 3] }] }]);
		await assert.rejects(run('openFile', { name: 'a.svg', content: 'nothing' }), refuses('failed'));
		assert.equal(questions.length, 0);
	});
});

describe('sketch revision', () => {
	it('knows what is saved, and ignores the selection', () => {
		const sketch = new SketchDocument();
		const revision = new SketchRevision(sketch);
		const empty = revision.version;
		const { id } = sketch.addPoint({ x: 1, y: 2 });
		assert.notEqual(revision.version, empty);
		assert.equal(revision.unsavedChanges, true);
		revision.markSaved();
		const { version } = revision;
		sketch.selectEntity(id, 'point', false);
		assert.equal(revision.version, version);
		assert.equal(revision.unsavedChanges, false);
		sketch.undo();
		assert.equal(revision.unsavedChanges, true);
		sketch.redo();
		assert.equal(revision.unsavedChanges, false);
	});
});
