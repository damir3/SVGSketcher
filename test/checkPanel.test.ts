import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { Viewport } from '../src/canvas/viewport';
import { AABB } from '../src/math/aabb';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';
import { DistanceConstraint, HorizontalConstraint, RadiusConstraint } from '../src/solver/constraints';
import { listProblems, type Problem } from '../src/ui/problemList';

register('./helpers/rawSvgLoader.mjs', import.meta.url);
const { CheckPanel } = await import('../src/ui/check-panel');

function setup() {
	const sketch = new SketchDocument();
	const point = (x: number, y: number) => sketch.addPoint({ x, y }).id;
	const line = (from: [number, number], to: [number, number]) => sketch.addLine(point(...from), point(...to));
	const groups = (gaps?: Parameters<typeof listProblems>[1]) =>
		Object.fromEntries(listProblems(sketch, gaps).groups.map(({ title, problems }) => [title, problems])) as Record<
			string,
			Problem[]
		>;
	return { sketch, point, line, groups };
}
const ids = (problem: Problem) => problem.entities.map(({ id, type }) => `${type} ${id}`);

describe('the list of problems', () => {
	it('has nothing for an empty sketch and for a closed contour', () => {
		const { sketch, point, groups } = setup();
		assert.deepEqual(groups(), {});
		const [a, b, c] = [point(0, 0), point(40, 0), point(0, 30)];
		sketch.addLine(a, b);
		sketch.addLine(b, c);
		sketch.addLine(c, a);
		assert.deepEqual(groups(), {});
	});

	it('tells of a gap once, and selects the two points to join', () => {
		const { line, groups } = setup();
		const one = line([0, 0], [50, 0]);
		const other = line([50, 0.05], [50, 40]);
		const found = groups();
		assert.deepEqual(Object.keys(found), ['Open ends', 'Points not joined']);
		assert.deepEqual(found['Open ends'].flatMap(ids), [`point ${one.p1Id}`, `point ${other.p2Id}`]);
		const [joint] = found['Points not joined'];
		assert.deepEqual(ids(joint).sort(), [`point ${one.p2Id}`, `point ${other.p1Id}`].sort());
		assert.equal(joint.detail, '0.05 mm apart');
		assert.ok(Math.abs(joint.gap! - 0.05) < 1e-9);
	});

	it('takes the details of a large sketch for what they are', () => {
		const { sketch, point, line, groups } = setup();
		line([0, 0], [1000, 0]);
		// A square of 0.5 mm, with points of its own at each corner.
		const corners: [number, number][] = [
			[500, 100],
			[500.5, 100],
			[500.5, 100.5],
			[500, 100.5],
		];
		const sides = corners.map(([x, y], index) => {
			const [nextX, nextY] = corners[(index + 1) % 4];
			return sketch.addLine(point(x, y), point(nextX, nextY));
		});
		sides.forEach((side, index) => sketch.addCoincidentConstraint(side.p2Id, sides[(index + 1) % 4].p1Id));
		assert.equal(listProblems(sketch).near, 0.25);
		assert.equal(groups()['Points not joined'], undefined);
		// The corners across from each other are apart by 0.71 mm.
		assert.equal(groups({ to: 0.6 })['Points not joined'], undefined);
		assert.ok(groups({ to: 0.8 })['Points not joined']);
	});

	it('tells only of gaps in the range, and takes smaller ones as joined', () => {
		const { line, groups } = setup();
		line([0, 0], [50, 0]);
		line([50, 0.05], [50, 40]);
		line([50.3, 40], [90, 40]);
		const gaps = (range?: Parameters<typeof groups>[0]) =>
			(groups(range)['Points not joined'] ?? []).map(({ detail }) => detail);
		assert.deepEqual(gaps(), ['0.05 mm apart']);
		assert.deepEqual(gaps({ to: 0.5 }), ['0.05 mm apart', '0.3 mm apart']);
		assert.deepEqual(gaps({ from: 0.1, to: 0.5 }), ['0.3 mm apart']);
		assert.equal(groups({ from: 0.1, to: 0.5 })['Open ends'].length, 2);
		assert.equal(groups({ from: 0.1, to: 0.2 })['Open ends'].length, 4);
	});

	it('takes a gap of the size of the smallest dimension as intended', () => {
		const { sketch, line, point } = setup();
		line([0, 0], [500, 0]);
		const isNear = (expected: number) => assert.ok(Math.abs(listProblems(sketch).near - expected) < 1e-9);
		isNear(1);
		const add = (id: string, x: number, length: number) => {
			const constraint = new DistanceConstraint(id, point(x, 0), point(x + length, 0), length);
			sketch.constraints.set(id, constraint);
			return constraint;
		};
		add('wide', 0, 40);
		// Two points at one place set no size.
		add('none', 100, 0);
		const small = add('small', 200, 0.6);
		isNear(0.3);
		// This one only measures.
		small.isReference = true;
		isNear(1);
		// A diameter counts as it is shown, not by its radius.
		const { id } = sketch.addCircle(point(300, 0), 20);
		const hole = new RadiusConstraint('hole', id, 0.4, 1, undefined, 'diameter');
		sketch.constraints.set('hole', hole);
		isNear(0.4);
		hole.displayMode = 'radius';
		isNear(0.2);
	});

	it('names what a redundant constraint belongs to, and selects it', () => {
		const { sketch, line, groups } = setup();
		const { p1Id, p2Id } = line([0, 0], [50, 0]);
		sketch.addHorizontalConstraint(p1Id, p2Id);
		sketch.constraints.set('twice', new HorizontalConstraint('twice', p1Id, p2Id));
		sketch.solve();
		const [redundant, ...others] = groups()['Redundant constraints'];
		assert.equal(others.length, 0);
		assert.equal(redundant.text, 'Horizontal');
		assert.ok(redundant.detail);
		assert.equal(redundant.entities[0].type, 'constraint');
		assert.ok(sketch.constraints.has(redundant.entities[0].id));
	});

	it('lists constraints that contradict each other with their values', () => {
		const { sketch, line, groups } = setup();
		const { p1Id, p2Id } = line([0, 0], [50, 0]);
		sketch.addDistanceConstraint(p1Id, p2Id, 50);
		sketch.constraints.set('wrong', new DistanceConstraint('wrong', p1Id, p2Id, 60));
		sketch.solve();
		const texts = groups()['Contradicting constraints'].map(({ text }) => text.replace(/^.* (?=\d)/, ''));
		assert.deepEqual(texts.sort(), ['50 mm', '60 mm']);
	});

	it('finds overlaps and labels that cannot be read', () => {
		const { sketch, line, groups } = setup();
		const one = line([0, 0], [50, 0]);
		const other = line([20, 0], [80, 0]);
		assert.deepEqual(groups()['Overlapping curves'].map(ids), [[`line ${one.id}`, `line ${other.id}`]]);
		line([0, 30], [80, 30]);
		sketch.addDistanceConstraint(one.p1Id, one.p2Id, 50, -30);
		sketch.addDistanceConstraint(other.p1Id, other.p2Id, 60, -30);
		const labels = groups()['Unreadable labels'];
		assert.match(labels[0].text, / [56]0 mm$/);
		assert.match(labels[0].detail!, /^Over /);
		assert.ok(labels[0].inWhole);
	});
});

describe('the view of a problem', () => {
	const seen = (view: Viewport, target: NonNullable<ReturnType<Viewport['getTargetReveal']>>, x: number, y: number) =>
		Object.assign(new Viewport(view.width, view.height), target).worldToScreen({ x, y });

	it('stays when the place is seen well', () => {
		const view = new Viewport(800, 600);
		view.zoom = 5;
		assert.equal(view.getTargetReveal(new AABB({ x: 10, y: 10 })), null);
		assert.equal(view.getTargetReveal(new AABB({ x: 10, y: 10 }), 4), null);
	});

	it('goes to what is outside, makes room for what is large, and shows a small gap', () => {
		const view = new Viewport(800, 600);
		view.zoom = 5;
		const outside = view.getTargetReveal(new AABB({ x: 500, y: 0 }))!;
		assert.equal(outside.zoom, 5);
		assert.equal(view.getTargetReveal(new AABB({ x: 500, y: 0 }), 0, 2)!.zoom, 2);
		assert.equal(view.getTargetReveal(new AABB({ x: 10, y: 10 }), 0, 2), null);
		assert.deepEqual({ ...seen(view, outside, 500, 0) }, { x: 400, y: 300 });
		const large = view.getTargetReveal(new AABB({ x: 0, y: 0 }).addPoint({ x: 1000, y: 100 }))!;
		assert.ok(seen(view, large, 0, 0).x >= 40 && seen(view, large, 1000, 0).x <= 760);
		const gap = view.getTargetReveal(new AABB({ x: 10, y: 10 }), 0.2)!;
		assert.ok(gap.zoom * 0.2 >= 12);
		assert.equal(view.getTargetReveal(new AABB({ x: 10, y: 10 }), 1e-9)!.zoom, 200);
	});
});

describe('the panel', () => {
	/** Just enough of an element for the panel. */
	function mount() {
		const { sketch, line } = setup();
		let click = (_: any) => {};
		const element = () => ({
			hidden: true,
			innerHTML: '',
			value: '',
			scrollTop: 0,
			attributes: {} as Record<string, string>,
			contains: () => false,
			setAttribute(name: string, value: string) {
				this.attributes[name] = value;
			},
		});
		const parts = new Map<string, ReturnType<typeof element>>();
		const part = (selector: string) => parts.get(selector) ?? parts.set(selector, element()).get(selector)!;
		const list = part('.check-list');
		let change = (_: any) => {};
		const rows: { attributes: Record<string, string>; setAttribute(name: string, value: string): void }[] = [];
		const container: any = {
			hidden: true,
			innerHTML: '',
			addEventListener: (type: string, listener: (event: unknown) => void) => {
				if (type === 'click') click = listener;
				else if (type === 'change') change = listener;
			},
			querySelector: part,
			querySelectorAll: () => rows,
		};
		const shown: Problem[] = [];
		const state = { busy: false };
		const panel = new CheckPanel(container, {
			sketch,
			revision: new SketchRevision(sketch),
			isBusy: () => state.busy,
			show: problem => shown.push(problem),
		});
		const press = (dataset: Record<string, string>) => click({ target: { closest: () => ({ dataset }) } });
		const fields = { from: part('[name="from"]'), to: part('[name="to"]') };
		const type = (from: string, to: string) => {
			fields.from.value = from;
			fields.to.value = to;
			change({ target: { closest: () => ({}) } });
		};
		return { sketch, line, container, list, fields, panel, press, type, shown, state };
	}
	const g = globalThis as any;
	const withDocument = async (run: () => Promise<void> | void) => {
		const before = Object.getOwnPropertyDescriptor(g, 'document');
		g.document = { activeElement: null };
		try {
			await run();
		} finally {
			if (before) Object.defineProperty(g, 'document', before);
			else delete g.document;
		}
	};
	const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

	it('shows the problem of a row, and closes', () =>
		withDocument(() => {
			const { sketch, line, container, list, panel, press, shown } = mount();
			const { p1Id } = line([0, 0], [50, 0]);
			sketch.names.set(p1Id, '<b>');
			panel.open();
			assert.ok(!container.hidden);
			assert.match(list.innerHTML, /Open ends \(2\)/);
			assert.ok(!list.innerHTML.includes('<b>'));
			press({ problem: '0' });
			assert.deepEqual(ids(shown[0]), [`point ${p1Id}`]);
			press({ action: 'close' });
			assert.ok(container.hidden);
		}));

	it('checks for the gaps that are asked for, and keeps the last ones when they make no sense', () =>
		withDocument(() => {
			const { line, list, fields, panel, type } = mount();
			line([0, 0], [50, 0]);
			line([50.3, 0], [90, 0]);
			panel.open();
			assert.equal(fields.to.value, '0.18');
			assert.doesNotMatch(list.innerHTML, /apart/);
			type('', '0,5');
			assert.match(list.innerHTML, /0\.3 mm apart/);
			for (const [from, to] of [
				['', '0'],
				['1', '0.5'],
				['', 'x'],
				['-1', ''],
			]) {
				type(from, to);
				assert.equal(
					[fields.from, fields.to].filter(({ attributes }) => attributes['aria-invalid'] === 'true').length,
					1
				);
				assert.match(list.innerHTML, /0\.3 mm apart/);
			}
			type('0', '0.5');
			assert.deepEqual([fields.from.value, fields.to.value], ['0', '0.5']);
			type('', '');
			assert.equal(fields.to.attributes['aria-invalid'], 'false');
			assert.equal(fields.to.value, '0.18');
			assert.doesNotMatch(list.innerHTML, /apart/);
			// What is left as it is goes on following the sketch.
			type('0.1', '0.18');
			line([0, 50], [0, 850]);
			panel.close();
			panel.open();
			assert.deepEqual([fields.from.value, fields.to.value], ['0.1', '1']);
		}));

	it('tells of points at one place only when asked for gaps from 0', () =>
		withDocument(() => {
			const { line, fields, list, panel, type } = mount();
			line([0, 0], [50, 0]);
			line([50, 0], [50, 30]);
			panel.open();
			assert.equal(fields.from.value, '0.001');
			assert.doesNotMatch(list.innerHTML, /At one place/);
			type('0', fields.to.value);
			assert.match(list.innerHTML, /At one place/);
			type('', fields.to.value);
			assert.equal(fields.from.value, '0.001');
			assert.doesNotMatch(list.innerHTML, /At one place/);
			// Below the usual smallest gap, which is still in use.
			type('', '0.0005');
			assert.equal(fields.to.attributes['aria-invalid'], 'true');
		}));

	it('does not write over a gap that is being typed', () =>
		withDocument(() => {
			const { line, fields, panel } = mount();
			line([0, 0], [50, 0]);
			panel.open();
			g.document.activeElement = fields.to;
			fields.to.value = '0.';
			panel.open();
			assert.equal(fields.to.value, '0.');
			g.document.activeElement = null;
			panel.open();
			assert.equal(fields.to.value, '0.1');
		}));

	it('follows the sketch, but not in the middle of something, and not when only the selection changes', () =>
		withDocument(async () => {
			const { sketch, line, container, list, panel, state } = mount();
			panel.open();
			assert.match(list.innerHTML, /No problems found/);
			const drawn = line([0, 0], [50, 0]);
			state.busy = true;
			sketch.notify();
			await later(400);
			assert.match(list.innerHTML, /No problems found/);
			state.busy = false;
			await later(400);
			assert.match(list.innerHTML, /Open ends \(2\)/);
			list.innerHTML = 'kept';
			sketch.selectEntity(drawn.id, 'line');
			await later(400);
			assert.equal(list.innerHTML, 'kept');
			panel.close();
			sketch.removeEntity(drawn.id);
			await later(400);
			assert.equal(container.innerHTML, '');
		}));
});
