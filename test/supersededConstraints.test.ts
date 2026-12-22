import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SketchDocument } from '../src/model/sketch';
import { ConstraintTool } from '../src/canvas/tools/constraints/constraint';
import { REFUSAL_TOAST_MS } from '../src/ui/toast';
import type { IConstraint } from '../src/solver/types';

type Add = () => IConstraint | null;
interface Case {
	weaker: Add[];
	stricter: Add[];
}

function scene() {
	const sketch = new SketchDocument();
	const point = (x: number, y: number) => sketch.addPoint({ x, y }).id;
	const a = point(5, 10);
	const b = point(80, 40);
	const c = point(95, 46);
	const d = point(150, 70);
	const l1 = sketch.addLine(a, b).id;
	const l2 = sketch.addLine(c, d).id;
	return { sketch, a, b, c, d, l1, l2, free: point(30, 25) };
}
type Scene = ReturnType<typeof scene>;

const superseded: Record<string, (s: Scene) => Case> = {
	'point on line by midpoint': ({ sketch, free, l1 }) => ({
		weaker: [() => sketch.addPointOnLineConstraint(free, l1)],
		stricter: [() => sketch.addMidpointConstraint(free, l1)],
	}),
	'point on line by coincident with its end': ({ sketch, free, b, l1 }) => ({
		weaker: [() => sketch.addPointOnLineConstraint(free, l1)],
		stricter: [() => sketch.addCoincidentConstraint(b, free)],
	}),
	'point on line and parallel by collinear': ({ sketch, c, l1, l2 }) => ({
		weaker: [() => sketch.addPointOnLineConstraint(c, l1), () => sketch.addParallelConstraint(l1, l2)],
		stricter: [() => sketch.addCollinearConstraint(l2, l1)],
	}),
	'point on line by three collinear points': ({ sketch, a, b, free, l1 }) => ({
		weaker: [() => sketch.addPointOnLineConstraint(free, l1)],
		stricter: [() => sketch.addThreePointCollinearConstraint(a, free, b)],
	}),
	'horizontal and point on axis by collinear with X': ({ sketch, a, b, l1 }) => ({
		weaker: [() => sketch.addHorizontalConstraint(a, b), () => sketch.addPointOnAxisConstraint(a, 'x')],
		stricter: [() => sketch.addCollinearConstraint(l1, 'axis_x')],
	}),
	'vertical and point on axis by collinear with Y': ({ sketch, a, b, l1 }) => ({
		weaker: [() => sketch.addVerticalConstraint(a, b), () => sketch.addPointOnAxisConstraint(b, 'y')],
		stricter: [() => sketch.addCollinearConstraint(l1, 'axis_y')],
	}),
	'horizontal by coincident': ({ sketch, b, c }) => ({
		weaker: [() => sketch.addHorizontalConstraint(b, c)],
		stricter: [() => sketch.addCoincidentConstraint(c, b)],
	}),
	'vertical by coincident': ({ sketch, b, c }) => ({
		weaker: [() => sketch.addVerticalConstraint(b, c)],
		stricter: [() => sketch.addCoincidentConstraint(b, c)],
	}),
};

const kept: Record<string, (s: Scene) => Case> = {
	'parallel with two horizontal lines': ({ sketch, a, b, c, d, l1, l2 }) => ({
		weaker: [() => sketch.addParallelConstraint(l1, l2)],
		stricter: [() => sketch.addHorizontalConstraint(a, b), () => sketch.addHorizontalConstraint(c, d)],
	}),
	'perpendicular with horizontal and vertical lines': ({ sketch, a, b, c, d, l1, l2 }) => ({
		weaker: [() => sketch.addPerpendicularConstraint(l1, l2)],
		stricter: [() => sketch.addHorizontalConstraint(a, b), () => sketch.addVerticalConstraint(c, d)],
	}),
	'horizontal with both ends on the X axis': ({ sketch, a, b }) => ({
		weaker: [() => sketch.addHorizontalConstraint(a, b)],
		stricter: [() => sketch.addPointOnAxisConstraint(a, 'x'), () => sketch.addPointOnAxisConstraint(b, 'x')],
	}),
	'constraints of other points and lines': ({ sketch, free, a, b, c, l1, l2 }) => ({
		weaker: [
			() => sketch.addPointOnLineConstraint(free, l1),
			() => sketch.addVerticalConstraint(a, free),
			() => sketch.addPointOnAxisConstraint(c, 'y'),
		],
		stricter: [() => sketch.addMidpointConstraint(free, l2), () => sketch.addCollinearConstraint(l1, 'axis_x')],
	}),
	'vertical on a line collinear with X': ({ sketch, a, free, l1 }) => ({
		weaker: [() => sketch.addVerticalConstraint(a, free)],
		stricter: [() => sketch.addCollinearConstraint(l1, 'axis_x')],
	}),
};

const ids = (sketch: SketchDocument) => [...sketch.constraints.keys()].sort();
const apply = (adds: Add[]) =>
	adds.map(add => {
		const constraint = add();
		assert.ok(constraint);
		return constraint;
	});

describe('Superseded constraints', () => {
	for (const [name, build] of Object.entries(superseded)) {
		it(`replaces ${name}`, () => {
			const s = scene();
			const { sketch } = s;
			const { weaker, stricter } = build(s);
			const old = apply(weaker);
			sketch.selection.constraintIds.add(old[0].id);
			const before = ids(sketch);
			const after = apply(stricter)
				.map(c => c.id)
				.sort();

			assert.deepEqual(ids(sketch), after);
			assert.equal(sketch.selection.constraintIds.size, 0);
			// What the removed constraints required still holds after the sketch is disturbed.
			for (const [i, point] of [...sketch.points.values()].entries()) {
				point.x += 3 * Math.sin(i + 1);
				point.y += 3 * Math.cos(2 * i);
			}
			assert.ok(sketch.solve().finalError < 1e-6);
			const values = sketch.paramManager.getCurrentValues();
			for (const c of old) for (const r of c.evaluate(values)) assert.ok(Math.abs(r) < 1e-3, `${c.type}: ${r}`);

			sketch.undo();
			assert.deepEqual(ids(sketch), before);
			sketch.redo();
			assert.deepEqual(ids(sketch), after);
		});
	}

	for (const [name, build] of Object.entries(superseded)) {
		it(`refuses the reverse order: ${name}`, () => {
			const s = scene();
			const { weaker, stricter } = build(s);
			apply(stricter);
			const before = JSON.stringify(s.sketch.takeSnapshot().points);
			const constraints = ids(s.sketch);
			for (const add of weaker) assert.equal(add(), null);
			assert.deepEqual(ids(s.sketch), constraints);
			assert.equal(JSON.stringify(s.sketch.takeSnapshot().points), before);
			// The refusals leave no undo steps of their own.
			s.sketch.undo();
			assert.equal(s.sketch.constraints.size, 0);
		});
	}

	it('tells the user when a stricter constraint already exists', () => {
		const run = (type: string, select: Partial<Record<'pointIds' | 'lineIds', string[]>>, prepare: (s: Scene) => void) => {
			const s = scene();
			prepare(s);
			for (const [key, values] of Object.entries(select)) {
				for (const id of values) s.sketch.selection[key as 'pointIds' | 'lineIds'].add(s[id as 'a'] ?? id);
			}
			const count = s.sketch.constraints.size;
			const toasts: string[] = [];
			const durations: (number | undefined)[] = [];
			const applied = ConstraintTool.applyConstraintToSelection(type, {
				sketch: s.sketch,
				showToast: (message, duration) => {
					toasts.push(message);
					durations.push(duration);
				},
			});
			// Refusals stay on screen longer than confirmations.
			assert.deepEqual(durations, [applied ? undefined : REFUSAL_TOAST_MS]);
			return { applied, toasts, added: s.sketch.constraints.size - count };
		};
		const refused = { applied: false, toasts: ['A stricter constraint already ensures this'], added: 0 };
		const collinear = ({ sketch, l1, l2 }: Scene) => void sketch.addCollinearConstraint(l1, l2);
		const onAxis = ({ sketch, l1 }: Scene) => void sketch.addCollinearConstraint(l1, 'axis_x');
		const middle = ({ sketch, free, l1 }: Scene) => void sketch.addMidpointConstraint(free, l1);
		assert.deepEqual(run('parallel', { lineIds: ['l1', 'l2'] }, collinear), refused);
		assert.deepEqual(run('parallel', { lineIds: ['l1', 'axis_x'] }, onAxis), refused);
		assert.deepEqual(run('horizontal', { lineIds: ['l1'] }, onAxis), refused);
		assert.deepEqual(run('point_on_line', { pointIds: ['a'], lineIds: ['axis_x'] }, onAxis), refused);
		assert.deepEqual(run('point_on_line', { pointIds: ['free'], lineIds: ['l1'] }, middle), refused);
		assert.deepEqual(
			run('point_on_line', { pointIds: ['a'], lineIds: ['l1'] }, () => {}),
			{ ...refused, toasts: ['Cannot constrain point to this line'] }
		);
		assert.deepEqual(run('parallel', { lineIds: ['l1', 'l2'] }, () => {}), {
			applied: true,
			toasts: ['Parallel constraint applied'],
			added: 1,
		});
	});

	for (const [name, build] of Object.entries(kept)) {
		it(`keeps ${name}`, () => {
			const s = scene();
			const { weaker, stricter } = build(s);
			const all = [...apply(weaker), ...apply(stricter)].map(c => c.id).sort();
			assert.deepEqual(ids(s.sketch), all);
		});
	}

	it('counts degrees of freedom correctly when collinear replaces parallel', () => {
		const { sketch, l1, l2 } = scene();
		sketch.addParallelConstraint(l1, l2);
		const free = sketch.solve().degreesOfFreedom;
		sketch.addCollinearConstraint(l1, l2);
		// One more equation than parallel: the second line also loses its sideways offset.
		assert.equal(sketch.solve().degreesOfFreedom, free - 1);
	});

	it('keeps the weaker constraint when the stricter one is rejected', () => {
		const { sketch, a, b, free, l1 } = scene();
		const onLine = sketch.addPointOnLineConstraint(free, l1)!;
		for (const id of [a, b, free]) sketch.addFixedConstraint(id);
		assert.equal(sketch.addMidpointConstraint(free, l1), null);
		assert.ok(sketch.constraints.has(onLine.id));
	});
});
