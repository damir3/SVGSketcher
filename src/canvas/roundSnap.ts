import { Vec2 } from '../math/vector';
import { isAutoConstraintEnabled } from '../settings/preferences';
import type { SketchArc, SketchCircle } from '../model/types';
import { SNAP_EQUAL_RADIUS_DISTANCE_PX, SNAP_POINT_DISTANCE_PX } from './distances';
import { highlightRoundCurve, renderSnapMarker } from './snapPreview';
import type { SnapResult, ToolContext, ToolRenderContext } from './tools/types';

type Round = SketchCircle | SketchArc;
type Geometry = { center: Vec2; radius: number };
export type RadiusMatch<T extends Geometry = Geometry> = T & { equal?: Round };

function roundCurves({ sketch }: ToolContext) {
	return [sketch.circles, sketch.arcs, sketch.circles.references, sketch.arcs.references];
}

export function concentricTarget(ctx: ToolContext, snap: SnapResult | null): Round | undefined {
	if (ctx.isSnapModifierPressed || snap?.type !== 'point' || !snap.id || snap.feature) return;
	for (const curves of roundCurves(ctx)) {
		for (const curve of curves.values()) {
			if (curve.centerId === snap.id) return curve;
		}
	}
}

/** Rebuild the construction at the matched radius so its other defining points stay in place. */
export function matchRadius<T extends Geometry>(
	ctx: ToolContext,
	geometry: T,
	resize: (radius: number) => T | null
): RadiusMatch<T> {
	const { viewport, sketch } = ctx;
	const { radius, center } = geometry;
	if (
		!isAutoConstraintEnabled('equal') ||
		ctx.isSnapModifierPressed ||
		radius * viewport.zoom <= SNAP_POINT_DISTANCE_PX
	)
		return geometry;

	const min = viewport.screenToWorld({ x: 0, y: viewport.height });
	const max = viewport.screenToWorld({ x: viewport.width, y: 0 });
	const tolerance = SNAP_EQUAL_RADIUS_DISTANCE_PX / viewport.zoom;
	let bestError = Math.min(tolerance, radius * 0.05);
	let bestDistance = Infinity;
	let result: RadiusMatch<T> = geometry;
	for (const curves of roundCurves(ctx)) {
		for (const curve of curves.values()) {
			const error = Math.abs(curve.radius - radius);
			if (error > bestError + 1e-9 || !curve.intersectsAABB(min, max, sketch)) continue;
			const source = sketch.points.get(curve.centerId)!;
			const distance = center.distanceTo(source);
			if (distance < 1e-6 || (error >= bestError - 1e-9 && distance >= bestDistance)) continue;
			const adjusted = resize(curve.radius);
			// A nearly diametric chord or acute corner can amplify a tiny radius change.
			if (!adjusted || adjusted.center.distanceTo(center) > tolerance || adjusted.center.distanceTo(source) < 1e-6)
				continue;
			result = { ...adjusted, equal: curve };
			bestError = error;
			bestDistance = distance;
		}
	}
	return result;
}

export function renderRoundSnap(
	ctx: ToolRenderContext,
	kind: 'concentric' | 'equal',
	target?: Round,
	pos = ctx.cursorScreen
) {
	const curve = target?.toGeoCurve(ctx.sketch);
	if (!curve) return;
	const center = highlightRoundCurve(ctx, curve);
	renderSnapMarker(ctx, kind, (kind === 'concentric' ? center : pos).clone().add(new Vec2(14, -14)));
}
