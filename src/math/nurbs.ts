import type { BezierSegment } from './spline';
import { Vec2, type XY } from './vector';

export interface NurbsCurve {
	degree: number;
	points: readonly XY[];
	/** One more than points and degree together. */
	knots: readonly number[];
	/** One for each point. All ones if left out. */
	weights?: readonly number[];
}

/** A point times its weight, and the weight. */
type Weighted = [x: number, y: number, w: number];

const mix = (a: Weighted, b: Weighted, t: number): Weighted => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t,
];
const project = ([x, y, w]: Weighted) => new Vec2(x / w, y / w);

/** The Bezier control points of the knot span that starts at `knots[span]`, by blossoming. */
function spanToBezier(points: readonly Weighted[], knots: readonly number[], degree: number, span: number): Weighted[] {
	const from = knots[span];
	const to = knots[span + 1];
	return Array.from({ length: degree + 1 }, (_, j) => {
		let row = points.slice(span - degree, span + 1);
		for (let level = 1; level <= degree; level++) {
			const at = level <= j ? to : from;
			row = row.slice(1).map((point, i) => {
				const left = knots[span - degree + level + i];
				const right = knots[span + 1 + i];
				return mix(row[i], point, (at - left) / (right - left));
			});
		}
		return row[0];
	});
}

function splitWeighted(curve: readonly Weighted[]): [Weighted[], Weighted[]] {
	const left: Weighted[] = [];
	const right: Weighted[] = [];
	for (let row = [...curve]; row.length; row = row.slice(1).map((point, i) => mix(row[i], point, 0.5))) {
		left.push(row[0]);
		right.unshift(row[row.length - 1]);
	}
	return [left, right];
}

function evaluate(curve: readonly Weighted[], t: number): Vec2 {
	let row = [...curve];
	while (row.length > 1) row = row.slice(1).map((point, i) => mix(row[i], point, t));
	return project(row[0]);
}

/** The cubic with the ends and end derivatives of a curve. */
function toHermiteCubic(curve: readonly Weighted[]): BezierSegment {
	const degree = curve.length - 1;
	const start = project(curve[0]);
	const end = project(curve[degree]);
	const startScale = (degree * curve[1][2]) / curve[0][2] / 3;
	const endScale = (degree * curve[degree - 1][2]) / curve[degree][2] / 3;
	return [
		start,
		start.clone().lerp(project(curve[1]), startScale),
		end.clone().lerp(project(curve[degree - 1]), endScale),
		end,
	];
}

/** The cubic with the ends, end directions and middle of a curve, which is much closer to it than the Hermite one. */
function toMiddleCubic(curve: readonly Weighted[]): BezierSegment {
	const cubic = toHermiteCubic(curve);
	const [start, startHandle, endHandle, end] = cubic;
	const out = new Vec2().subVectors(startHandle, start);
	const back = new Vec2().subVectors(endHandle, end);
	// middle = (start + end) / 2 + 3 / 8 * (a * out + b * back)
	const pull = evaluate(curve, 0.5)
		.sub(new Vec2().midpoint(start, end))
		.multiplyScalar(8 / 3);
	const area = out.cross(back);
	const a = pull.cross(back) / area;
	const b = out.cross(pull) / area;
	const isReasonable = (scale: number) => scale > 0.25 && scale < 4;
	if (!isReasonable(a) || !isReasonable(b)) return cubic;
	return [start, start.clone().addScaledVector(out, a), end.clone().addScaledVector(back, b), end];
}

/**
 * The same cubic B-spline with knots repeated at its ends, so that it starts and ends at a control point. Knots between
 * the ends stay as they are, and so do the control points that only they affect. Returns null for invalid knots.
 */
export function clampCubic(
	points: readonly XY[],
	knots: readonly number[]
): { points: Vec2[]; knots: number[] } | null {
	const count = points.length;
	if (count < 4 || knots.length !== count + 4) return null;
	if (knots.some((knot, i) => !Number.isFinite(knot) || (i > 0 && knot < knots[i - 1]))) return null;
	const start = knots[3];
	const end = knots[count];
	if (start >= end) return null;

	let controls = points.map(Vec2.from);
	const all = [...knots];
	for (const at of [start, end]) {
		for (let repeated = all.filter(knot => knot === at).length; repeated < 3; repeated++) {
			const span = all.lastIndexOf(at);
			const kept = span - repeated;
			const added: Vec2[] = [];
			for (let i = span - 2; i <= kept; i++) {
				added.push(controls[i - 1].clone().lerp(controls[i], (at - all[i]) / (all[i + 3] - all[i])));
			}
			controls = [...controls.slice(0, span - 2), ...added, ...controls.slice(kept)];
			all.splice(span + 1, 0, at);
		}
	}
	// The curve passes through the control point whose three knots are equal.
	const ends = (knot: number) => [knot, knot, knot, knot];
	return {
		points: controls.slice(all.lastIndexOf(start) - 3, all.indexOf(end)),
		knots: [...ends(start), ...knots.filter(knot => knot > start && knot < end), ...ends(end)],
	};
}

const MAX_SPLITS = 10;

/** Whether a cubic runs within `tolerance` of a curve, however differently the two are parameterized. */
function isClose(curve: readonly Weighted[], cubic: BezierSegment, tolerance: number): boolean {
	const weighted = cubic.map(({ x, y }): Weighted => [x, y, 1]);
	return [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875].every(t => {
		const point = evaluate(weighted, t);
		let nearest = t;
		// Newton steps along the curve to the foot of the perpendicular.
		for (let step = 0; step < 4; step++) {
			const speed = evaluate(curve, nearest + 1e-4)
				.sub(evaluate(curve, nearest - 1e-4))
				.divideScalar(2e-4);
			const offset = new Vec2().subVectors(point, evaluate(curve, nearest));
			nearest = Math.min(1, Math.max(0, nearest + offset.dot(speed) / (speed.lengthSq() || 1)));
		}
		return point.distanceTo(evaluate(curve, nearest)) <= tolerance;
	});
}

function approximate(curve: readonly Weighted[], tolerance: number, depth = 0): BezierSegment[] {
	const cubic = toMiddleCubic(curve);
	if (depth === MAX_SPLITS || isClose(curve, cubic, tolerance)) return [cubic];
	return splitWeighted(curve).flatMap(half => approximate(half, tolerance, depth + 1));
}

/** Converts a NURBS curve to cubics: exactly up to degree three without weights, otherwise within `tolerance`. */
export function nurbsToBezier(curve: NurbsCurve, tolerance: number): BezierSegment[] {
	const { degree, points, knots, weights } = curve;
	if (degree < 1 || points.length <= degree || knots.length !== points.length + degree + 1) {
		throw new Error('Invalid spline');
	}
	if (weights && (weights.length !== points.length || weights.some(w => w <= 0))) {
		throw new Error('Invalid spline weights');
	}
	if (knots.some((knot, i) => i > 0 && knot < knots[i - 1])) throw new Error('Invalid spline knots');
	const weighted = points.map(({ x, y }, i): Weighted => {
		const w = weights?.[i] ?? 1;
		return [x * w, y * w, w];
	});
	const isExact = degree <= 3 && (!weights || weights.every(w => w === weights[0]));
	const result: BezierSegment[] = [];
	for (let span = degree; span < points.length; span++) {
		if (knots[span + 1] <= knots[span]) continue;
		const bezier = spanToBezier(weighted, knots, degree, span);
		const cubics =
			isExact && degree !== 3
				? [toHermiteCubic(bezier)]
				: isExact
					? [bezier.map(project) as BezierSegment]
					: approximate(bezier, tolerance);
		const previous = result.at(-1);
		// Neighbors share their end exactly, unless the curve has a gap there.
		if (previous && previous[3].distanceTo(cubics[0][0]) < tolerance) cubics[0][0] = previous[3];
		result.push(...cubics);
	}
	return result;
}
