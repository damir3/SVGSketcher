import { isWithinCurveSpan, type GeoArc, type GeoCircle } from '../math/intersection';
import { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import { isAutoConstraintEnabled } from '../settings/preferences';
import { SNAP_FEATURE_DISTANCE_PX } from './distances';
import type { SnapResult } from './tools/types';

type RoundCurve = GeoCircle | GeoArc;
export interface CommonTangentSnap {
	kind: 'commonTangent';
	startCurve: RoundCurve;
	endCurve: RoundCurve;
	start: Vec2;
	end: Vec2;
}

/** A common tangent has a unit normal n. The two contacts are
 * c1 + r1*n and c2 + signedRadius*n, with a negative radius for
 * the internal tangents. A zero-length contact pair is not a line. */
export function commonTangents(first: RoundCurve, second: RoundCurve): CommonTangentSnap[] {
	const axis = second.center.clone().sub(first.center);
	const distance = axis.length();
	if (first.id === second.id || distance <= 1e-9 || first.radius <= 1e-9 || second.radius <= 1e-9) return [];
	axis.divideScalar(distance);
	const perpendicular = axis.clone().perpendicular();
	const result: CommonTangentSnap[] = [];
	for (const signedRadius of [second.radius, -second.radius]) {
		const difference = first.radius - signedRadius;
		if (distance <= Math.abs(difference) + 1e-9) continue;
		const cos = difference / distance;
		const sin = Math.sqrt(1 - cos * cos);
		for (const side of [-1, 1]) {
			const normal = axis
				.clone()
				.multiplyScalar(cos)
				.addScaledVector(perpendicular, sin * side);
			const start = first.center.clone().addScaledVector(normal, first.radius);
			const end = second.center.clone().addScaledVector(normal, signedRadius);
			if (!isWithinCurveSpan(start, first) || !isWithinCurveSpan(end, second)) continue;
			result.push({ kind: 'commonTangent', startCurve: first, endCurve: second, start, end });
		}
	}
	return result;
}

export function findCommonTangent(
	sketch: SketchDocument,
	from: SnapResult,
	to: SnapResult,
	cursor: Vec2,
	zoom: number
): CommonTangentSnap | null {
	if (!isAutoConstraintEnabled('tangent')) return null;
	if (!from.id || !to.id || to.type !== 'circle' || (to.feature && to.feature.kind !== 'quadrant')) return null;
	const first = (sketch.circles.get(from.id) ?? sketch.arcs.get(from.id))?.toGeoCurve(sketch);
	const second = (sketch.circles.get(to.id) ?? sketch.arcs.get(to.id))?.toGeoCurve(sketch);
	if (!first || !second) return null;
	const reach = SNAP_FEATURE_DISTANCE_PX / zoom;
	const limit = to.feature ? Math.min(reach, cursor.distanceTo(to.worldPos)) : reach;
	const initialRadius = from.worldPos.clone().sub(first.center);
	let best: CommonTangentSnap | null = null;
	let bestScore = Infinity;
	for (const candidate of commonTangents(first, second)) {
		const error = cursor.distanceTo(candidate.end);
		if (error > limit + 1e-9) continue;
		// The first click chooses a side. Don't jump to the opposite side
		// when the two possible contacts on the second circle are close.
		const alignment = initialRadius.dot(candidate.start.clone().sub(first.center)) / first.radius ** 2;
		if (alignment < Math.SQRT1_2) continue;
		const score = error / reach + (1 - alignment);
		if (score < bestScore) {
			best = candidate;
			bestScore = score;
		}
	}
	return best;
}

export interface TangentSnap {
	kind: 'tangent';
	curve: RoundCurve;
	contact: 'start' | 'end';
	end: Vec2;
}

/** Scan once at the start of a segment, including existing points and arc ends. */
export function tangentOrigins(sketch: SketchDocument, start: Vec2): RoundCurve[] {
	const origins: RoundCurve[] = [];
	for (const group of [sketch.circles, sketch.arcs, sketch.circles.references, sketch.arcs.references]) {
		for (const item of group.values()) {
			const center = sketch.points.get(item.centerId);
			if (!center || item.radius <= 1e-9 || Math.abs(start.distanceTo(center) - item.radius) > 1e-6) continue;
			const curve = item.toGeoCurve(sketch);
			if (curve && isWithinCurveSpan(start, curve)) origins.push(curve);
		}
	}
	return origins;
}

function tangentToCurve(curve: RoundCurve, start: Vec2, cursor: Vec2, limit: number): TangentSnap | null {
	const { radius, center } = curve;
	const radial = start.clone().sub(center);
	const d = radial.length();
	if (radius <= 1e-9 || d <= radius + 1e-6) return null;
	// The two contacts share the same projection onto the center-start axis.
	radial.divideScalar(d);
	const ratio = radius / d;
	const base = center.clone().addScaledVector(radial, radius * ratio);
	const offset = radial.perpendicular().multiplyScalar(radius * Math.sqrt(1 - ratio * ratio));
	let best: TangentSnap | null = null;
	for (const sign of [-1, 1]) {
		const end = base.clone().addScaledVector(offset, sign);
		const distance = cursor.distanceTo(end);
		if (distance > limit || !isWithinCurveSpan(end, curve)) continue;
		best = { kind: 'tangent', contact: 'end', curve, end };
		limit = distance;
	}
	return best;
}

export function findTangentSnap(
	sketch: SketchDocument,
	origins: readonly RoundCurve[],
	start: Vec2,
	cursor: Vec2,
	snap: SnapResult | null,
	tolerance: number,
	reach: number,
	length?: number
): TangentSnap | null {
	if (!isAutoConstraintEnabled('tangent')) return null;
	if (snap?.type === 'circle' && snap.id && length === undefined && snap.feature?.kind !== 'intersection') {
		const curve = (sketch.circles.get(snap.id) ?? sketch.arcs.get(snap.id))?.toGeoCurve(sketch);
		if (curve) {
			const limit = snap.feature ? Math.min(reach, cursor.distanceTo(snap.worldPos)) : reach;
			const incoming = tangentToCurve(curve, start, cursor, limit);
			if (incoming) return incoming;
		}
	}
	if (snap && snap.type !== 'grid' && (snap.type !== 'circle' || snap.feature)) return null;
	const delta = cursor.clone().sub(start);
	let best: TangentSnap | null = null;
	for (const curve of origins) {
		// A short tangent may still be inside the ordinary snap band of its own circle.
		if (snap?.type === 'circle' && snap.id !== curve.id) continue;
		const tangent = start.clone().sub(curve.center).perpendicular().normalize();
		const error = Math.abs(delta.cross(tangent));
		if (error > tolerance) continue;
		const projection = delta.dot(tangent);
		const end = start
			.clone()
			.addScaledVector(tangent, length === undefined ? projection : Math.sign(projection) * length);
		best = { kind: 'tangent', contact: 'start', curve, end };
		tolerance = error;
	}
	return best;
}
