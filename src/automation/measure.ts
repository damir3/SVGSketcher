import { createCurvePath } from '../math/curvePath';
import { intersectCurves, type GeoCurve } from '../math/intersection';
import { getQueryKernel } from '../math/queries';
import { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import { AgentError, type Coordinates, type MeasureTarget } from './protocol';
import { place, regionAt, round } from './sketchReport';

type Report = Record<string, unknown>;
type Shape = { kind: 'point'; point: Vec2 } | { kind: 'curve'; curve: GeoCurve };

const digits = 6;
/** How many places along a curve to start from when looking for the nearest points of two curves. */
const seeds = 48;
const refinements = 200;
const farAway = 1e12;
const exact = (value: number) => round(value, digits);

const isPlace = (value: unknown): value is Coordinates =>
	Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);

function shapeOf(sketch: SketchDocument, target: MeasureTarget): Shape {
	if (isPlace(target)) return { kind: 'point', point: new Vec2(...target) };
	if (typeof target !== 'string') {
		throw new AgentError(
			'invalid_request',
			'A target is the ID of a curve or a point, [x, y], or { "region": [x, y] } on its own.'
		);
	}
	const point = sketch.getPoint(target);
	if (point) return { kind: 'point', point: Vec2.from(point) };
	const curve = sketch.getPrimitive(target)?.toGeoCurve(sketch);
	if (!curve) throw new AgentError('not_found', `There is no curve or point ${target} in the sketch.`);
	return { kind: 'curve', curve };
}

function nearestOn(curve: GeoCurve, point: Vec2): { point: Vec2; distance: number } {
	const match = getQueryKernel().closest([curve], point, farAway, true);
	if (!match?.point) throw new AgentError('failed', `The distance to ${curve.id} cannot be measured.`);
	const found = Vec2.from(match.point);
	return { point: found, distance: found.distanceTo(point) };
}

function nearestPoints(a: Shape, b: Shape): { distance: number; from: Vec2; to: Vec2 } {
	if (a.kind === 'point') {
		if (b.kind === 'point') return { distance: a.point.distanceTo(b.point), from: a.point, to: b.point };
		const { point, distance } = nearestOn(b.curve, a.point);
		return { distance, from: a.point, to: point };
	}
	if (b.kind === 'point') {
		const { distance, from, to } = nearestPoints(b, a);
		return { distance, from: to, to: from };
	}
	const [crossing] = intersectCurves(a.curve, b.curve);
	if (crossing) return { distance: 0, from: crossing, to: crossing };
	const path = createCurvePath(a.curve);
	const starts = path.getSamplesAtDistances(
		Array.from({ length: seeds + 1 }, (_, index) => (path.length * index) / seeds)
	);
	let best = { distance: Infinity, from: Vec2.from(starts[0].point), to: Vec2.from(starts[0].point) };
	for (const { point } of starts) {
		const { point: to, distance } = nearestOn(b.curve, point);
		if (distance < best.distance) best = { distance, from: point, to };
	}
	// From one curve to the other and back, each step ends no farther than the one before.
	for (let step = 0; step < refinements; step++) {
		const back = nearestOn(a.curve, best.to);
		const forth = nearestOn(b.curve, back.point);
		const gained = best.distance - forth.distance;
		if (gained > 0) best = { distance: forth.distance, from: back.point, to: forth.point };
		if (gained < 1e-12) break;
	}
	return best;
}

/** The angle between two lines without a direction, from 0 to 90 degrees. */
function angleBetween(a: Vec2, b: Vec2): number {
	return (Math.atan2(Math.abs(a.cross(b)), Math.abs(a.dot(b))) * 180) / Math.PI;
}

const along = (curve: GeoCurve) => (curve.type === 'segment' ? new Vec2().subVectors(curve.p2, curve.p1) : undefined);
const centerOf = (curve: GeoCurve) => ('center' in curve ? curve.center : undefined);

function describe(target: MeasureTarget, shape: Shape): Report {
	if (shape.kind === 'point') return { target, type: 'point', at: place(shape.point) };
	const { curve } = shape;
	const report: Report = { target, type: curve.type === 'segment' ? 'line' : curve.type };
	const direction = along(curve);
	if (direction) {
		return {
			...report,
			length: exact(direction.length()),
			dx: exact(direction.x),
			dy: exact(direction.y),
			angle: exact((Math.atan2(direction.y, direction.x) * 180) / Math.PI),
		};
	}
	const length = curve.type === 'circle' ? 2 * Math.PI * curve.radius : createCurvePath(curve).length;
	return {
		...report,
		length: exact(length),
		...(centerOf(curve) ? { center: place(centerOf(curve)!) } : {}),
		...(curve.type === 'circle'
			? {
					radius: exact(curve.radius),
					diameter: exact(curve.radius * 2),
					area: exact(Math.PI * curve.radius ** 2),
				}
			: {}),
		...(curve.type === 'arc'
			? { radius: exact(curve.radius), sweep: exact(((length / curve.radius) * 180) / Math.PI) }
			: {}),
		...(curve.type === 'ellipse' || curve.type === 'elliptical_arc'
			? {
					radii: [
						exact(curve.center.distanceTo(curve.majorAxisPoint)),
						exact(curve.center.distanceTo(curve.minorAxisPoint)),
					],
				}
			: {}),
	};
}

export function measureTargets(sketch: SketchDocument, targets: readonly MeasureTarget[]): Report {
	const [first] = targets;
	if (targets.length === 1 && first && typeof first === 'object' && 'region' in first) {
		if (!isPlace(first.region)) throw new AgentError('invalid_request', 'region is [x, y], a point inside the area.');
		const region = regionAt(sketch, new Vec2(...first.region));
		if (!region) throw new AgentError('not_found', 'No closed area is around this point.');
		return { targets: [{ target: first, type: 'region', approxArea: round(region.area), holes: region.holes.length }] };
	}
	const shapes = targets.map(target => shapeOf(sketch, target));
	const report: Report = { targets: shapes.map((shape, index) => describe(targets[index], shape)) };
	if (shapes.length < 2) return report;
	const [a, b] = shapes;
	const { distance, from, to } = nearestPoints(a, b);
	const directions = shapes.map(shape => (shape.kind === 'curve' ? along(shape.curve) : undefined));
	const centers = shapes.map(shape => (shape.kind === 'curve' ? centerOf(shape.curve) : shape.point));
	return {
		...report,
		distance: exact(distance),
		dx: exact(to.x - from.x),
		dy: exact(to.y - from.y),
		between: [place(from), place(to)],
		...(directions[0] && directions[1] ? { angle: exact(angleBetween(directions[0], directions[1])) } : {}),
		...(centers[0] && centers[1] && !(a.kind === 'point' && b.kind === 'point')
			? { centerDistance: exact(centers[0].distanceTo(centers[1])) }
			: {}),
	};
}
