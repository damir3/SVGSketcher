import { pointsAtCurveParameters } from './curvePath';
import type { GeoCurve } from './intersection';
import { Vec2 } from './vector';

/** Places to start from along a curve, or along each piece of a spline. */
const seeds = 48;
/** Places in each round of looking closer, and rounds: the last is a billionth of the first step. */
const closer = 16;
const rounds = 10;

function closestOf(points: readonly Vec2[], target: Vec2): number {
	let best = 0;
	let least = Infinity;
	points.forEach((point, index) => {
		const distance = point.distanceToSquared(target);
		if (distance < least) [best, least] = [index, distance];
	});
	return best;
}

/** The point of a curve nearest to a place. Arcs and splines count from end to end only. */
export function nearestOnCurve(curve: GeoCurve, target: Vec2): { point: Vec2; distance: number } {
	const at = (point: Vec2) => ({ point, distance: point.distanceTo(target) });
	if (curve.type === 'segment') {
		const along = curve.p2.clone().sub(curve.p1);
		const length = along.dot(along);
		const part = length ? target.clone().sub(curve.p1).dot(along) / length : 0;
		return at(curve.p1.clone().addScaledVector(along, Math.min(1, Math.max(0, part))));
	}
	if (curve.type === 'circle') {
		const direction = target.clone().sub(curve.center).normalizeOrNull(1e-12) ?? new Vec2(1, 0);
		return at(curve.center.clone().addScaledVector(direction, curve.radius));
	}
	const whole = curve.type === 'ellipse';
	const end = whole ? 2 * Math.PI : 1;
	const count = seeds * (curve.type === 'spline' ? Math.max(1, curve.bezierSegments.length) : 1);
	let step = end / count;
	let parameters = Array.from({ length: count + 1 }, (_, index) => index * step);
	let points = pointsAtCurveParameters(curve, parameters);
	let best = closestOf(points, target);
	for (let round = 0; round < rounds; round++) {
		const [from, to] = [parameters[best] - step, parameters[best] + step];
		const [low, high] = whole ? [from, to] : [Math.max(0, from), Math.min(end, to)];
		const [center, found] = [parameters[best], points[best]];
		step = (high - low) / closer;
		// What was found stays among them, so that no round ends farther away.
		parameters = [center, ...Array.from({ length: closer + 1 }, (_, index) => low + index * step)];
		points = [found, ...pointsAtCurveParameters(curve, parameters.slice(1))];
		best = closestOf(points, target);
	}
	return at(points[best]);
}
