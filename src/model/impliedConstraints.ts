import { checkConstraints } from '../solver/constraintInspection';
import { NumericalSolver, ParamManager } from '../solver/solver';
import type { ConstraintType, IConstraint } from '../solver/types';
import { MIN_OFFSET_RADIUS as MIN_SOLVER_RADIUS } from '../kernel/offsetTypes';
import type { SketchDocument } from './sketch';

/** Larger groups of connected geometry are not checked, so that drawing stays responsive. */
const MAX_FREE_PARAMS = 400;
const TRIALS = 3;
/** Trial displacement relative to the size of the connected geometry. */
const DISPLACEMENT = 0.04;
const TOLERANCE = 1e-5;
/** Largest error of a constraint that the solved sketch is taken to satisfy. */
const HOLDS_TOLERANCE = 1e-3;

const solver = new NumericalSolver({ maxIterations: 100, tolerance: 1e-12 });

function maxResidual(constraint: IConstraint, values: Map<string, number>): number {
	return Math.max(0, ...constraint.evaluate(values).map(Math.abs));
}

/** Free coordinates and radii by the ID of the point, circle or arc they belong to. */
function freeParams(sketch: SketchDocument): Map<string, string[]> {
	const free = new Map<string, string[]>();
	for (const point of sketch.points.values()) {
		if (!point.fixed) free.set(point.id, [`${point.id}.x`, `${point.id}.y`]);
	}
	for (const curves of [sketch.circles, sketch.arcs]) {
		for (const curve of curves.values()) free.set(curve.id, [`${curve.id}.r`]);
	}
	return free;
}

/**
 * Whether the other constraints together already ensure this one. The connected geometry is moved off its
 * current position and solved without the constraint, on a copy of the values. A rank test alone would also
 * report constraints that depend on others only in the current position.
 */
export function isImpliedConstraint(sketch: SketchDocument, constraint: IConstraint): boolean {
	const values = sketch.paramManager.getCurrentValues();
	// Something the others ensure holds already.
	if (!(maxResidual(constraint, values) < HOLDS_TOLERANCE)) return false;

	const free = freeParams(sketch);
	const others = new Set(
		[...sketch.constraints.values()].filter(
			c => c.id !== constraint.id && !c.isReference && !c.isSoft && !sketch.hasMissingFixedReference(c)
		)
	);
	const targets = constraint.entityIds.filter(id => free.has(id));
	const reached = new Set(targets);
	const connected: IConstraint[] = [];
	for (let grown = true; grown; ) {
		grown = false;
		for (const c of others) {
			if (!c.entityIds.some(id => reached.has(id))) continue;
			others.delete(c);
			connected.push(c);
			for (const id of c.entityIds) if (free.has(id)) reached.add(id);
			grown = true;
		}
	}
	const params = [...reached].flatMap(id => free.get(id)!);
	if (!params.length) return true;
	if (!connected.length || params.length > MAX_FREE_PARAMS) return false;

	const trial = new Map(values);
	const manager = new ParamManager();
	const movable = new Set(params);
	for (const id of values.keys()) {
		manager.register({
			id,
			get: () => trial.get(id)!,
			set: value => trial.set(id, value),
			isFixed: !movable.has(id),
			min: id.endsWith('.r') ? MIN_SOLVER_RADIUS : undefined,
		});
	}

	const size = (axis: string) => {
		const coordinates = params.filter(id => id.endsWith(axis)).map(id => values.get(id)!);
		return coordinates.length ? Math.max(...coordinates) - Math.min(...coordinates) : 0;
	};
	const radii = params.filter(id => id.endsWith('.r')).map(id => values.get(id)!);
	// Points that all coincide, such as the centers of concentric circles, have no size of their own.
	const extent = Math.max(size('.x'), size('.y'), ...radii);
	const scale = extent > HOLDS_TOLERANCE ? extent : 1;

	// A fixed sequence keeps the result the same for the same sketch.
	let seed = 1;
	const random = () => {
		seed = (seed * 16807) % 2147483647;
		return (2 * seed) / 2147483647 - 1;
	};
	const tolerance = TOLERANCE * Math.min(1, scale);
	for (let i = 0; i < TRIALS; i++) {
		for (const id of params) {
			const value = values.get(id)!;
			trial.set(
				id,
				id.endsWith('.r') ? value * (1 + random() * DISPLACEMENT) : value + random() * DISPLACEMENT * scale
			);
		}
		solver.solve(manager, connected, { skipDoF: true });
		const { error, satisfied } = checkConstraints(connected, trial);
		// Without a clear answer keep the constraint: an extra one is better than a missing one.
		if (!satisfied || !(Math.sqrt(2 * error) < tolerance) || !(maxResidual(constraint, trial) < tolerance * 10)) {
			return false;
		}
	}
	return true;
}

/** Relations that only refine a drawing go first, those that attach a point to geometry go last. */
const DROP_ORDER: Partial<Record<ConstraintType, number>> = {
	equal_length: 0,
	equal_radius: 0,
	horizontal: 1,
	vertical: 1,
	parallel: 1,
	perpendicular: 1,
	point_on_line: 2,
	point_on_circle: 2,
	point_on_ellipse: 2,
	point_on_spline: 2,
};

/** Removes those of the given constraints that the rest of the sketch ensures anyway. Returns how many. */
export function dropImpliedConstraints(sketch: SketchDocument, ids: Iterable<string>): number {
	const order = (c: IConstraint) => DROP_ORDER[c.type] ?? 3;
	const candidates = [...ids]
		.reverse()
		.map(id => sketch.constraints.get(id))
		.filter(c => c !== undefined && !c.isReference)
		.map(c => c!)
		.sort((a, b) => order(a) - order(b));
	let dropped = 0;
	for (const c of candidates) {
		if (!isImpliedConstraint(sketch, c)) continue;
		sketch.constraints.delete(c.id);
		sketch.selection.constraintIds.delete(c.id);
		dropped++;
	}
	if (dropped) sketch.solve();
	return dropped;
}
