import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { createCommands } from '../src/automation/commands';
import type { AutomationHost } from '../src/automation/host';
import { executeExtend, findExtendCandidate } from '../src/math/extend';
import { executeBreak, executeTrim, getAllGeoCurves, getTrimCandidate } from '../src/math/intersection';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';

register('./helpers/rawSvgLoader.mjs', import.meta.url);
const { bindNameTitle, editName, renderNameTitle } = await import('../src/ui/panels/inspector/nameTitle');

function drawing() {
	const sketch = new SketchDocument();
	const [a, b, c] = [[0, 0], [20, 0], [0, 20]].map(([x, y]) => sketch.addPoint({ x, y }).id);
	const [line, other] = [sketch.addLine(a, b).id, sketch.addLine(a, c).id];
	return { sketch, a, b, c, line, other };
}

describe('names in a sketch', () => {
	it('are unique, and never the ID of something else', () => {
		const { sketch, a, line, other } = drawing();
		assert.deepEqual(sketch.renameEntity(line, '  Нижняя   кромка '), { success: true });
		assert.equal(sketch.displayName(line), 'Нижняя кромка');
		assert.equal(sketch.findByName('Нижняя кромка'), line);
		const refused = (id: string, name: string, message: RegExp) => {
			const { success, error } = sketch.renameEntity(id, name);
			assert.equal(success, false, name);
			assert.match(error!, message);
		};
		refused(other, 'Нижняя кромка', /already/);
		refused(a, 'Нижняя кромка', /already/);
		refused(other, line, /already/);
		for (const name of ['origin', 'x', 'y', 'axis_x']) refused(other, name, /own/);
		for (const name of ['<b>', 'a"b', '-a', "it's"]) refused(other, name, /letters/);
		refused(other, 'a'.repeat(61), /60/);
		refused(other, 'edge.start', /point of a curve/);
		refused('Line-99', 'edge', /no Line-99/);
		assert.equal(sketch.getName(other), undefined);
		// The same again is no change, and the name of what is gone is free.
		assert.equal(sketch.renameEntity(line, 'Нижняя кромка').success, true);
		sketch.removeEntity(line);
		assert.equal(sketch.renameEntity(other, 'Нижняя кромка').success, true);
	});

	it('go away when empty or the own ID', () => {
		const { sketch, line } = drawing();
		for (const nothing of ['', '  ', line]) {
			sketch.renameEntity(line, 'edge');
			assert.equal(sketch.renameEntity(line, nothing).success, true);
			assert.equal(sketch.getName(line), undefined);
		}
	});

	it('keep new IDs clear of them', () => {
		const { sketch, a, c, line } = drawing();
		sketch.renameEntity(line, 'Circle-1');
		assert.equal(sketch.addCircle(a, 5).id, 'Circle-2');
		sketch.renameEntity(line, 'Line-3');
		assert.equal(sketch.addLine(a, c).id, 'Line-4');
	});

	it('are steps of Undo, one for each, and changes to save', () => {
		const { sketch, line } = drawing();
		const revision = new SketchRevision(sketch);
		sketch.renameEntity(line, 'one');
		assert.equal(revision.unsavedChanges, true);
		sketch.renameEntity(line, 'two');
		sketch.undo();
		assert.equal(sketch.getName(line), 'one');
		sketch.undo();
		assert.equal(sketch.getName(line), undefined);
		assert.equal(revision.unsavedChanges, false);
		sketch.redo();
		sketch.redo();
		assert.equal(sketch.getName(line), 'two');
		sketch.removeEntity(line);
		assert.equal(sketch.findByName('two'), undefined);
		sketch.undo();
		assert.equal(sketch.findByName('two'), line);
	});

	it('are in the file, and those that cannot be are left out of a file', () => {
		const { sketch, a, line, other } = drawing();
		const distance = sketch.addDistanceConstraint(sketch.lines.get(line)!.p1Id, sketch.lines.get(line)!.p2Id, 20)!;
		sketch.renameEntity(line, 'edge');
		sketch.renameEntity(distance.id, 'ширина');
		const opened = new SketchDocument();
		assert.equal(opened.importSVG(sketch.exportSVG()).success, true);
		assert.equal(opened.findByName('edge'), line);
		assert.equal(opened.findByName('ширина'), distance.id);

		const names = [
			{ id: line, name: 'edge' },
			{ id: other, name: 'edge' },
			{ id: a, name: '<img src=x>' },
			{ id: 'Line-77', name: 'lost' },
			{ id: other, name: line },
			{ id: 3, name: null } as never,
		];
		opened.restoreSnapshot({ ...sketch.takeSnapshot(), names });
		assert.deepEqual([...opened.names], [[line, 'edge']]);
		opened.restoreSnapshot({ ...sketch.takeSnapshot(), names: undefined });
		assert.equal(opened.names.size, 0);
		assert.equal('names' in new SketchDocument().takeSnapshot(), false);
	});

	it('stay with the curve that a cut or an extension puts in place of another', () => {
		for (const execute of [executeTrim, executeBreak]) {
			const sketch = new SketchDocument();
			const point = (x: number, y: number) => sketch.addPoint({ x, y }).id;
			const center = point(0, 0);
			const circle = sketch.addCircle(center, 10).id;
			const ellipse = sketch.addEllipse(point(50, 0), point(65, 0), point(50, 8)).id;
			const spline = sketch.addFitSpline([point(90, -5), point(100, 5), point(110, -5)]).id;
			sketch.addLine(point(-20, 1), point(130, 1));
			for (const [id, name, x, y] of [
				[circle, 'ring', 0, -10],
				[ellipse, 'oval', 50, -8],
				[spline, 'wave', 90, -5],
			] as const) {
				sketch.renameEntity(id, name);
				const candidate = getTrimCandidate(sketch.toGeoCurve(id)!, getAllGeoCurves(sketch), new Vec2(x, y))!;
				execute(sketch, candidate);
				assert.equal(sketch.hasOwnPrimitive(id), false, name);
				assert.ok(sketch.hasOwnPrimitive(sketch.findByName(name)!), name);
			}
		}
		const sketch = new SketchDocument();
		const [center, from, to] = [[0, 0], [10, 0], [0, 10]].map(([x, y]) => sketch.addPoint({ x, y }).id);
		const arc = sketch.addArc(center, from, to, 10).id;
		sketch.renameEntity(arc, 'round');
		const curve = sketch.toGeoCurve(arc)!;
		executeExtend(sketch, findExtendCandidate(sketch, curve, [curve], new Vec2(0, 10))!);
		assert.equal(sketch.getPrimitive(sketch.findByName('round')!)?.type, 'circle');
	});
});

function agent() {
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
	const edit = async (...operations: unknown[]) =>
		run('edit', { expectedVersion: revision.version, label: 'Test', operations });
	return { sketch, run, edit };
}
const plate = { as: 'plate', rect: { from: [0, 0], to: [60, 40] } };
const hole = { as: 'hole', circle: { center: [30, 20], radius: 5 } };

describe('names that an agent gives', () => {
	it('last: later edits, reports and measurements take them', async () => {
		const { sketch, run, edit } = agent();
		const first = await edit({
			op: 'draw',
			geometry: [plate, hole],
			constraints: [{ as: 'width', distance: 'plate.bottom', expression: 60 }],
		});
		const second = await edit(
			{ op: 'set_dimension', id: 'width', expression: 70 },
			{ op: 'draw', constraints: [{ horizontal_distance: ['plate.bottomLeft', 'hole.center'], expression: 35 }] },
			{ op: 'set_line_type', ids: ['plate'], type: 'hidden' }
		);
		assert.ok(second.free.includes('hole'));
		assert.deepEqual([...sketch.lines.values()].map(({ lineType }) => lineType), Array(4).fill('hidden'));
		const report = await run('sketch', { ids: ['hole', 'plate.bottom'] });
		assert.deepEqual(report.curves.map(({ name }: { name: string }) => name).sort(), ['hole', 'plate.bottom']);
		assert.equal((await run('sketch')).dimensions[0].name, 'width');
		assert.equal((await run('sketch', { ids: ['plate'] })).curves.length, 4);
		const measured = await run('measure', { targets: ['plate.bottom', 'hole.center'] });
		assert.equal(measured.targets[0].length, 70);
		await assert.rejects(run('measure', { targets: ['plate'] }), /several curves/);
		assert.equal(sketch.findByName('hole'), first.names.hole);
		await edit({ op: 'remove', ids: ['plate', 'hole'] });
		assert.equal(sketch.lines.size + sketch.circles.size, 0);
	});

	it('are refused when taken, and nothing changes then', async () => {
		const { sketch, edit } = agent();
		await edit({ op: 'draw', geometry: [plate, hole] });
		for (const as of ['plate', 'hole'])
			await assert.rejects(edit({ op: 'draw', geometry: [{ ...hole, as }] }), /There is a "\w+" already/);
		assert.equal(sketch.circles.size, 1);
		// What is gone leaves its name, also within one edit.
		await edit({ op: 'remove', ids: ['hole'] }, { op: 'draw', geometry: [hole] });
		assert.ok(sketch.circles.has(sketch.findByName('hole')!));
	});

	it('do not take the place of one that the user gave', async () => {
		const { sketch, edit } = agent();
		await edit({ op: 'draw', geometry: [plate] });
		const corner = sketch.findByName('plate.topRight')!;
		sketch.renameEntity(corner, 'Угол');
		const answer = await edit(
			{ op: 'draw', geometry: [{ as: 'next', rect: { from: 'Угол', to: [90, 70] } }] },
			{ op: 'draw', constraints: [{ fixed: 'next.bottomLeft' }] }
		);
		assert.equal(sketch.getName(corner), 'Угол');
		assert.equal(answer.names['next.bottomLeft'], corner);
		assert.match(answer.notes.join(), /keep it: next\.bottomLeft \(Угол\)/);
	});

	it('change with rename, for a shape with all of its parts', async () => {
		const { sketch, run, edit } = agent();
		await edit({ op: 'draw', geometry: [plate, hole, { as: 'big', rect: { center: [0, -200], width: 200, height: 180 } }] });
		const id = sketch.findByName('hole')!;
		const answer = await edit(
			{ op: 'rename', id: 'hole', to: 'Отверстие 1' },
			{ op: 'rename', id: 'big', to: 'frame' },
			{ op: 'rename', id: 'plate.bottom' },
			{ op: 'draw', constraints: [{ radius: 'Отверстие 1', expression: 5 }] }
		);
		assert.equal(answer.names['Отверстие 1'], id);
		assert.equal(sketch.findByName('hole'), undefined);
		assert.ok(sketch.findByName('frame.center') && sketch.findByName('frame.left'));
		assert.equal(sketch.findByName('big.left'), undefined);
		assert.equal(sketch.findByName('plate.bottom'), undefined);
		await assert.rejects(edit({ op: 'rename', id: 'frame.left', to: 'frame.right' }), /already/);
		await assert.rejects(edit({ op: 'rename', id: 'frame', to: 'plate' }), /already/);
		await assert.rejects(edit({ op: 'rename', id: 'nothing', to: 'a' }), /There is no "nothing"/);
		await assert.rejects(edit({ op: 'rename', id: 'x', to: 'a' }), /no axis_x/);
		await run('history', { direction: 'undo' });
		assert.equal(sketch.findByName('hole'), id);
	});

	it('swap within one edit, and can be used for new things at once', async () => {
		const { sketch, edit } = agent();
		await edit({ op: 'draw', geometry: [hole, { as: 'pin', circle: { center: [80, 20], radius: 3 } }] });
		const [a, b] = [sketch.findByName('hole'), sketch.findByName('pin')];
		await edit(
			{ op: 'rename', id: 'hole', to: 'temporary' },
			{ op: 'rename', id: 'pin', to: 'hole' },
			{ op: 'rename', id: 'temporary', to: 'pin' }
		);
		assert.deepEqual([sketch.findByName('pin'), sketch.findByName('hole')], [a, b]);
	});
});

describe('the name in the title of a card', () => {
	function card(sketch: SketchDocument, id: string) {
		const make = () => {
			const listeners = new Map<string, (event: unknown) => void>();
			const classes = new Set<string>();
			return {
				value: '',
				textContent: '',
				classes,
				classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) },
				setAttribute() {},
				focus() {},
				select() {},
				click: () => listeners.get('click')!({}),
				blur: () => listeners.get('blur')?.({}),
				addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
				press: (key: string) => listeners.get('keydown')!({ key, stopPropagation() {}, preventDefault() {} }),
			};
		};
		const [title, editor, input, error] = [make(), make(), make(), make()];
		const parts: Record<string, unknown> = {
			'#inspector-name': title,
			'.inspector-name-editor': editor,
			'#inspector-name-input': input,
			'#inspector-name-error': error,
		};
		const container = { querySelector: (selector: string) => parts[selector], matches: () => false } as never;
		const drawn: string[] = [];
		const requestRender = () => drawn.push(sketch.displayName(id));
		bindNameTitle(container, { sketch, requestRender } as never, id);
		editor.classes.add('hidden');
		const isOpen = () => !editor.classes.has('hidden') && title.classes.has('hidden');
		return { open: () => editName(container), isOpen, input, error, drawn };
	}

	it('names on Enter and on leaving, and says why it cannot', () => {
		const { sketch, line, other } = drawing();
		assert.match(renderNameTitle(sketch, line), new RegExp(`>${line}</button>`));
		const first = card(sketch, line);
		assert.equal(first.isOpen(), false);
		first.open();
		assert.ok(first.isOpen());
		assert.equal(first.input.value, line);
		first.input.value = 'edge';
		first.input.press('Enter');
		assert.equal(first.isOpen(), false);
		assert.deepEqual(first.drawn, ['edge']);
		assert.match(renderNameTitle(sketch, line), new RegExp(`>edge</button>\\s*<span[^>]*>${line}<`));

		const second = card(sketch, other);
		second.open();
		second.input.value = 'edge';
		second.input.press('Enter');
		assert.match(second.error.textContent, /already/);
		assert.ok(second.isOpen());
		assert.equal(second.input.value, 'edge');
		second.input.blur();
		assert.equal(second.isOpen(), false);
		assert.equal(sketch.getName(other), undefined);
		second.open();
		assert.equal(second.error.textContent, '');
		second.input.value = 'side';
		second.input.blur();
		assert.equal(sketch.getName(other), 'side');
		second.open();
		second.input.value = 'nothing';
		second.input.press('Escape');
		assert.equal(second.isOpen(), false);
		assert.equal(sketch.getName(other), 'side');
		second.open();
		second.input.value = '';
		second.input.press('Enter');
		assert.equal(sketch.getName(other), undefined);
	});

	it('leaves an ID that is not changed alone', () => {
		const { sketch, line } = drawing();
		const { open, input } = card(sketch, line);
		open();
		input.press('Enter');
		open();
		input.blur();
		assert.equal(sketch.getName(line), undefined);
		assert.equal(sketch.names.size, 0);
	});
});
