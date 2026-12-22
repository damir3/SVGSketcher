import { projectPointOntoLine, projectPointOntoSegment, Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import { isAutoConstraintEnabled } from '../settings/preferences';
import { SNAP_FEATURE_DISTANCE_PX, SNAP_POINT_DISTANCE_PX } from './distances';
import type { LineSnap } from './lineGuideSnap';
import type { Viewport } from './viewport';
import { findTangentSnap, tangentOrigins, type TangentSnap } from './lineTangentSnap';

export type LineDirectionSnap =
	| TangentSnap
	| {
			kind: 'parallel' | 'perpendicular';
			lineId: string;
			end: Vec2;
	  };

const SIN_ONE_DEGREE = Math.sin(Math.PI / 180);

/** Prefer a closer angular match, then the segment closest to either end.
 * Keep point snaps. On a curve, only infer a tangent or a perpendicular
 * that ends on the curve itself. */
export function findLineDirectionSnap(
	sketch: SketchDocument,
	viewport: Viewport,
	start: Vec2,
	cursor: Vec2,
	snap: LineSnap | null,
	length?: number,
	origins = tangentOrigins(sketch, start)
): LineDirectionSnap | null {
	const delta = new Vec2().subVectors(cursor, start);
	const span = delta.length();
	const { zoom } = viewport;
	if (span * zoom <= SNAP_POINT_DISTANCE_PX) return null;
	const tolerance = Math.min(span * SIN_ONE_DEGREE, SNAP_FEATURE_DISTANCE_PX / zoom);
	if (origins.length || snap?.type === 'circle') {
		const tangent = findTangentSnap(
			sketch,
			origins,
			start,
			cursor,
			snap?.extensionFrom ? null : snap,
			tolerance,
			SNAP_FEATURE_DISTANCE_PX / zoom,
			length
		);
		if (tangent) return tangent;
	}
	if (snap && snap.type !== 'grid' && (snap.type !== 'line' || snap.feature || length !== undefined)) return null;

	const canParallel = isAutoConstraintEnabled('parallel');
	const canPerpendicular = isAutoConstraintEnabled('perpendicular');
	if (snap?.type === 'line') {
		if (!canPerpendicular) return null;
		const line = snap.id && sketch.lines.get(snap.id);
		if (!line || line.isSplineHandle) return null;
		const segment = line.toGeoCurve(sketch);
		if (!segment) return null;
		const { p1, p2 } = segment;
		const foot = projectPointOntoLine(start, p1, p2);
		if (foot.dist * zoom <= SNAP_POINT_DISTANCE_PX) return null;
		if (snap.extensionFrom ? foot.t >= 0 && foot.t <= 1 : foot.t <= 0 || foot.t >= 1) return null;
		const along = delta.dot(p2.clone().sub(p1).normalize());
		if (Math.abs(along) > tolerance || cursor.distanceTo(foot.point) * zoom > SNAP_FEATURE_DISTANCE_PX) return null;
		return { kind: 'perpendicular', lineId: line.id, end: foot.point };
	}

	if (!canParallel && !canPerpendicular) return null;
	// Keep the existing horizontal / vertical inference on an equal match.
	const axisError = isAutoConstraintEnabled('orientation') ? Math.min(Math.abs(delta.x), Math.abs(delta.y)) : Infinity;
	let best: LineDirectionSnap | null = null;
	let bestError = tolerance;
	let bestDistance = Infinity;
	const min = viewport.screenToWorld({ x: 0, y: viewport.height });
	const max = viewport.screenToWorld({ x: viewport.width, y: 0 });
	for (const lines of [sketch.lines, sketch.lines.references]) {
		for (const line of lines.values()) {
			if (line.isSplineHandle) continue;
			const a = sketch.points.get(line.p1Id);
			const b = sketch.points.get(line.p2Id);
			if (!a || !b) continue;
			const direction = new Vec2().subVectors(b, a).normalizeOrNull(1e-9);
			if (!direction) continue;
			const parallel = canParallel ? Math.abs(delta.cross(direction)) : Infinity;
			const perpendicular = canPerpendicular ? Math.abs(delta.dot(direction)) : Infinity;
			const error = Math.min(parallel, perpendicular);
			if (error >= axisError - 1e-9 || error > bestError + 1e-9) continue;
			const distance = Math.min(projectPointOntoSegment(start, a, b).dist, projectPointOntoSegment(cursor, a, b).dist);
			if (Math.abs(error - bestError) < 1e-9 && distance >= bestDistance) continue;
			if (!line.intersectsAABB(min, max, sketch)) continue;
			const kind = parallel < perpendicular ? 'parallel' : 'perpendicular';
			if (kind === 'perpendicular') direction.perpendicular();
			const projection = delta.dot(direction);
			const end = start
				.clone()
				.addScaledVector(direction, length === undefined ? projection : Math.sign(projection) * length);
			best = { kind, lineId: line.id, end };
			bestError = error;
			bestDistance = distance;
		}
	}
	return best;
}
