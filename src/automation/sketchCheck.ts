import { createCurvePath } from '../math/curvePath';
import { getAllGeoCurves, type GeoCurve } from '../math/intersection';
import type { CurveBounds } from '../kernel/queryTypes';
import { nearestOnCurve } from '../math/nearest';
import { getQueryKernel, isQueryableCurve } from '../math/queries';
import { Vec2 } from '../math/vector';
import { findConflict } from '../model/conflicts';
import {
	connectedTo,
	dependentConstraints,
	dropImpliedConstraints,
	freeParams,
	hardConstraints,
	holds,
	isImpliedConstraint,
	MAX_FREE_PARAMS,
} from '../model/impliedConstraints';
import { SketchDocument } from '../model/sketch';
import type { ISketchPrimitive } from '../model/types';
import { allFrameParts, isFrameConstraint } from '../model/textFrames';
import {
	CircularPatternConstraint,
	CoincidentConstraint,
	ConcentricConstraint,
	FixedConstraint,
	OffsetConstraint,
	RadiusConstraint,
	RectangularPatternConstraint,
} from '../solver/constraints';
import type { IConstraint } from '../solver/types';
import { crowdedLabels } from './dimensionLayout';
import { refOf } from './references';
import {
	degreesOfFreedom,
	isDimension,
	isDrawnCurve,
	known,
	ownConstraints,
	place,
	round,
	solverState,
} from './sketchReport';

type Report = Record<string, unknown>;

/** Ends closer than this meet. */
const together = 1e-3;
/** Of each kind of finding. */
const maxFindings = 40;
/** How far to move the geometry to see whether it finds its way back, as parts of its size. */
const displacements = [0.04, 0.004];
/** Places along a curve at which to see whether it lies on another one. */
const samples = 16;

/** What comes with a shape or a text, and is not a relation of its own. */
const isPart = (sketch: SketchDocument, constraint: IConstraint) =>
	ownConstraints.has(constraint.type) ||
	sketch.isSplineInternalConstraint(constraint) ||
	isFrameConstraint(sketch, constraint);

/** Constraints that cannot hold together, by what the agent can change. */
export const conflictOf = (sketch: SketchDocument, added?: readonly IConstraint[]): IConstraint[] =>
	findConflict(sketch, added, constraint => isPart(sketch, constraint)) ?? [];

/** The others that a refused constraint cannot hold with, for an error. */
export function describeConflict(sketch: SketchDocument, added: readonly IConstraint[] = []): string {
	const others = conflictOf(sketch, added).filter(({ id }) => !added.some(each => each.id === id));
	if (!others.length) return '';
	const named = others.map(({ id, type, entityIds }) => {
		const of = `${type} of ${entityIds.map(entity => refOf(sketch, entity)).join(', ')}`;
		return `${refOf(sketch, id)} (${of})`;
	});
	return ` It cannot hold together with: ${named.join('; ')}.`;
}

const constraintReport = (sketch: SketchDocument, constraint: IConstraint): Report => {
	const { id, type, entityIds, value, expression } = constraint;
	const radial = 'displayMode' in constraint && constraint.displayMode === 'diameter';
	return {
		...known(sketch, id),
		type: radial ? 'diameter' : type,
		of: entityIds.map(entity => refOf(sketch, entity)),
		...(value === undefined ? {} : { value: round(radial ? value * 2 : value) }),
		...(expression ? { expression } : {}),
	};
};

/** The first of a list, and how many more there are. */
function some(name: string, found: readonly unknown[]): Report {
	if (!found.length) return {};
	const more = found.length - maxFindings;
	return { [name]: found.slice(0, maxFindings), ...(more > 0 ? { [`${name}Left`]: more } : {}) };
}

function endsOf(curve: GeoCurve): { start: Vec2; end: Vec2 } | undefined {
	if (curve.type === 'segment') return { start: curve.p1, end: curve.p2 };
	if (curve.type === 'arc' || curve.type === 'elliptical_arc') return { start: curve.start, end: curve.end };
	if (curve.type !== 'spline' || curve.isClosed || !curve.bezierSegments.length) return;
	return { start: Vec2.from(curve.bezierSegments[0][0]), end: Vec2.from(curve.bezierSegments.at(-1)![3]) };
}

const isNear = (box: CurveBounds | null, { x, y }: Vec2, reach: number) =>
	!!box && x > box.min.x - reach && x < box.max.x + reach && y > box.min.y - reach && y < box.max.y + reach;

export interface OpenEnd {
	curve: string;
	end: 'start' | 'end';
	at: Vec2;
	/** The nearest curve that does not quite reach it. */
	nearly?: { curve: string; gap: number };
}

export interface LooseJoint {
	points: [string, string];
	at: Vec2;
	gap: number;
}

/** Ends that no other curve touches, and the curve that nearly does. A gap under `from` is as good as none. */
function openEnds(curves: readonly GeoCurve[], from: number, near: number): OpenEnd[] {
	const boxes = getQueryKernel().bounds(curves);
	const around = curves.map((curve, index) => ({ curve, box: boxes[index] }));
	return curves.flatMap(curve => {
		const ends = endsOf(curve);
		if (!ends || ends.start.distanceTo(ends.end) <= together) return [];
		return (['start', 'end'] as const).flatMap(end => {
			const at = ends[end];
			const reach = Math.max(near, together);
			let nearest: { curve: GeoCurve; gap: number } | undefined;
			for (const { curve: other, box } of around) {
				if (other === curve || !isNear(box, at, reach)) continue;
				const gap = nearestOnCurve(other, at).distance;
				if (gap <= together || gap < from) return [];
				if (gap <= reach && gap < (nearest?.gap ?? Infinity)) nearest = { curve: other, gap };
			}
			const nearly = nearest && { curve: nearest.curve.id, gap: nearest.gap };
			return [{ curve: curve.id, end, at, ...(nearly && { nearly }) }];
		});
	});
}

/** Points that lie at one place or nearly so, while nothing holds them together. A gap under `from` is as good as none. */
function looseJoints(sketch: SketchDocument, from: number, near: number): LooseJoint[] {
	const frames = allFrameParts(sketch);
	const points = [...sketch.points.values()]
		.filter(({ id }) => sketch.hasOwnPrimitive(id) && !frames.has(id) && !sketch.isSplineHandlePoint(id))
		.sort((a, b) => a.x - b.x);
	const groups = new Map(points.map(({ id }) => [id, id]));
	const group = (id: string): string => {
		const parent = groups.get(id) ?? id;
		return parent === id ? id : group(parent);
	};
	const join = (a: string, b: string) => groups.set(group(a), group(b));
	/** Pairs that belong apart: the two ends of a short line, or points with a distance between them. */
	const pairs: [string, string][] = [];
	const pair = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);
	for (const constraint of hardConstraints(sketch)) {
		if (constraint instanceof CoincidentConstraint) join(constraint.p1Id, constraint.p2Id);
		if (constraint instanceof ConcentricConstraint) join(constraint.c1CenterId, constraint.c2CenterId);
		if (constraint.isDimensional && constraint.entityIds.length === 2)
			pairs.push([constraint.entityIds[0], constraint.entityIds[1]]);
	}
	for (const curve of sketch.getCurvePrimitives()) {
		const ids = sketch.getPrimitivePointIds(curve.id);
		ids.forEach((a, index) => {
			for (const b of ids.slice(index + 1)) pairs.push([a, b]);
		});
	}
	// What is joined to an end of a short line is as far from the other end.
	const joined = new Map(points.map(({ id }) => [id, group(id)]));
	const joint = (id: string) => joined.get(id) ?? group(id);
	const apart = new Set(pairs.map(([a, b]) => pair(joint(a), joint(b))));
	const found: LooseJoint[] = [];
	points.forEach((a, index) => {
		for (let next = index + 1; next < points.length && points[next].x - a.x <= near; next++) {
			const b = points[next];
			const distance = Math.hypot(b.x - a.x, b.y - a.y);
			if (distance > near || group(a.id) === group(b.id) || apart.has(pair(joint(a.id), joint(b.id)))) continue;
			join(a.id, b.id);
			if (distance < from) continue;
			if (distance <= together && isImpliedConstraint(sketch, new CoincidentConstraint('check', a.id, b.id))) continue;
			found.push({ points: [a.id, b.id], at: new Vec2(a.x, a.y), gap: distance });
		}
	});
	return found;
}

const kindOf = ({ type }: GeoCurve) => (type === 'arc' ? 'circle' : type === 'elliptical_arc' ? 'ellipse' : type);

/** Curves of one kind that share more than single points. */
function overlaps(curves: readonly GeoCurve[]): [string, string][] {
	const bounds = getQueryKernel().bounds(curves);
	const paths = new Map<GeoCurve, Vec2[]>();
	const along = (curve: GeoCurve) => {
		let points = paths.get(curve);
		if (!points) {
			const path = createCurvePath(curve);
			// Not at the ends, where curves meet.
			const distances = Array.from({ length: samples }, (_, index) => (path.length * (index + 0.5)) / samples);
			points = path.getSamplesAtDistances(distances).map(({ point }) => Vec2.from(point));
			paths.set(curve, points);
		}
		return points;
	};
	/** Two places next to each other. Curves that cross, or touch, share one at most. */
	const liesOn = (one: GeoCurve, other: GeoCurve, box: CurveBounds) => {
		let before = false;
		return along(one).some(point => {
			const on = isNear(box, point, together) && nearestOnCurve(other, point).distance < together / 10;
			const both = on && before;
			before = on;
			return both;
		});
	};
	return curves.flatMap((one, index) =>
		curves.slice(index + 1).flatMap((other, offset) => {
			const [a, b] = [bounds[index], bounds[index + 1 + offset]];
			if (kindOf(one) !== kindOf(other) || !a || !b) return [];
			if (
				a.max.x < b.min.x - together ||
				b.max.x < a.min.x - together ||
				a.max.y < b.min.y - together ||
				b.max.y < a.min.y - together
			)
				return [];
			return liesOn(one, other, b) || liesOn(other, one, a) ? [[one.id, other.id] as [string, string]] : [];
		})
	);
}

/** Constraints that can all be removed without anything getting free. */
function redundant(sketch: SketchDocument): IConstraint[] {
	const ids = hardConstraints(sketch)
		.filter(
			constraint =>
				constraint.getEquationsCount() > 0 &&
				!isPart(sketch, constraint) &&
				// A fixed point is as good as gone from the equations, whatever else would hold it.
				!(constraint instanceof FixedConstraint) &&
				!(constraint instanceof OffsetConstraint) &&
				!(constraint instanceof CircularPatternConstraint) &&
				!(constraint instanceof RectangularPatternConstraint)
		)
		.map(({ id }) => id);
	const suspects = dependentConstraints(sketch, new Set(ids));
	if (!suspects.length) return [];
	const trial = new SketchDocument();
	trial.restoreSnapshot(sketch.takeSnapshot());
	const order = ids.filter(id => suspects.some(suspect => suspect.id === id));
	dropImpliedConstraints(trial, order, displacements);
	return order.filter(id => !trial.constraints.has(id)).map(id => sketch.constraints.get(id)!);
}

/** Whether some of the geometry is tied together in a group too large to look for constraints to blame. */
function hasLargeGroup(sketch: SketchDocument): boolean {
	const free = freeParams(sketch);
	const waiting = new Set(hardConstraints(sketch));
	for (const { entityIds } of waiting) {
		const { params } = connectedTo(
			entityIds.filter(id => free.has(id)),
			waiting,
			free
		);
		if (params.length > MAX_FREE_PARAMS) return true;
	}
	return false;
}

/** The smallest length that a dimension sets. A reference dimension only measures, and that can be a mistake. */
function leastDimension(sketch: SketchDocument): number {
	let least = Infinity;
	for (const constraint of sketch.constraints.values()) {
		if (!isDimension(constraint) || constraint.isReference || constraint.type === 'angle') continue;
		if (isPart(sketch, constraint)) continue;
		const isDiameter = constraint instanceof RadiusConstraint && constraint.displayMode === 'diameter';
		const length = Math.abs(constraint.value!) * (isDiameter ? 2 : 1);
		if (length > together) least = Math.min(least, length);
	}
	return least;
}

export interface SketchFindings {
	/** Points and ends closer than this seem to meet: what was asked for, or what suits the sketch. */
	near: number;
	/** Curves that belong to the drawing itself. */
	drawn: ISketchPrimitive[];
	/** Whether some constraints do not hold. */
	broken: boolean;
	conflict: IConstraint[];
	redundant: IConstraint[];
	openEnds: OpenEnd[];
	notJoined: LooseJoint[];
	overlapping: [string, string][];
	collapsed: string[];
	crowdedLabels: { id: string; on: string[] }[];
	/** Whether some of the geometry was too much to look for constraints to blame. */
	partial: boolean;
}

/** Gaps between points and ends that are worth telling, in millimeters. Closer ones count as joined. */
export interface GapRange {
	from?: number;
	to?: number;
}

/** What may be wrong with the drawing. */
export function findProblems(sketch: SketchDocument, { from = 0, to }: GapRange = {}): SketchFindings {
	const drawn = [...sketch.getCurvePrimitives()].filter(
		curve => sketch.hasOwnPrimitive(curve.id) && isDrawnCurve(sketch, curve)
	);
	const own = new Set(drawn.map(({ id }) => id));
	const solid = getAllGeoCurves(sketch).filter(
		curve => own.has(curve.id) && !curve.isConstruction && isQueryableCurve(curve)
	);
	const lengthOf = (curve: GeoCurve) => (curve.type === 'circle' ? curve.radius : createCurvePath(curve).length);
	const collapsed = new Set(solid.filter(curve => !(lengthOf(curve) > together)));
	const curves = solid.filter(curve => !collapsed.has(curve));
	const box = sketch.getBoundingBox(false);
	// In a drawing with details or dimensions under a millimeter, a gap of their size is no mistake.
	const shortest = curves.reduce((least, curve) => Math.min(least, lengthOf(curve)), Infinity);
	const usual = Math.min(1, box ? box.min.distanceTo(box.max) / 500 : 1, shortest / 2, leastDimension(sketch) / 2);
	const near = to ?? Math.max(usual, together, from);

	const values = sketch.paramManager.getCurrentValues();
	const broken = solverState(sketch) === 'conflict' || hardConstraints(sketch).some(each => !holds(each, values));
	return {
		near,
		drawn,
		broken,
		conflict: broken ? conflictOf(sketch) : [],
		redundant: broken ? [] : redundant(sketch),
		openEnds: openEnds(curves, from, near),
		notJoined: looseJoints(sketch, from, near),
		overlapping: overlaps(curves),
		collapsed: [...collapsed].map(({ id }) => id),
		crowdedLabels: crowdedLabels(sketch),
		partial: hasLargeGroup(sketch),
	};
}

/** The findings for an agent. Only what is found is in the report. */
export function checkSketch(sketch: SketchDocument, asked?: number): Report {
	const { near, drawn, broken, conflict, partial, ...found } = findProblems(sketch, { to: asked });
	const ref = (id: string) => refOf(sketch, id);
	const problems = {
		...some(
			'conflict',
			conflict.map(each => constraintReport(sketch, each))
		),
		...some(
			'redundant',
			found.redundant.map(each => constraintReport(sketch, each))
		),
		...some(
			'openEnds',
			found.openEnds.map(({ curve, end, at, nearly }) => ({
				end: `${ref(curve)}.${end}`,
				at: place(at),
				...(nearly ? { nearly: ref(nearly.curve), gap: round(nearly.gap) } : {}),
			}))
		),
		...some(
			'notJoined',
			found.notJoined.map(({ points, at, gap }) => ({ points: points.map(ref), at: place(at), gap: round(gap) }))
		),
		...some(
			'overlapping',
			found.overlapping.map(pair => pair.map(ref))
		),
		...some('collapsed', found.collapsed.map(ref)),
		...some(
			'crowdedLabels',
			found.crowdedLabels.map(({ id, on }) => ({ label: ref(id), on: on.map(ref) }))
		),
	};
	const notes = [
		...(broken && !conflict.length
			? ['Some constraints do not hold, but it was not found which of them contradict each other.']
			: []),
		...(partial
			? [
					`Geometry tied together with more than ${MAX_FREE_PARAMS} free coordinates was not checked for redundant or contradicting constraints.`,
				]
			: []),
	];
	const held = sketch.lastSolverResult?.constrainedParams;
	return {
		clean: !broken && !Object.keys(problems).length,
		solver: solverState(sketch),
		degreesOfFreedom: degreesOfFreedom(sketch),
		...some(
			'free',
			degreesOfFreedom(sketch)
				? drawn.filter(curve => !curve.isConstrained(sketch, held)).map(({ id }) => refOf(sketch, id))
				: []
		),
		near: round(near),
		...problems,
		...(notes.length ? { notes } : {}),
	};
}
