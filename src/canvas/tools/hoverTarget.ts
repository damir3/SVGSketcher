import type { ToolContext } from './types';
import { ORIGIN, type Vec2 } from '../../math/vector';
import type { SketchDocument } from '../../model/sketch';
import { LINE_DISTANCE_PX, POINT_DISTANCE_PX } from '../distances';
import { findExternalReferenceNear } from '../hitTesting';

export interface HoverTarget {
	type: 'point' | 'line' | 'circle' | 'arc' | 'ellipse' | 'elliptical_arc' | 'spline' | 'text' | 'constraint';
	id: string;
}

export interface FindHoverTargetOptions {
	allowSplineHandles?: boolean;
	allowAxes?: boolean;
	allowOrigin?: boolean;
	/** False finds what lies under dimensions, badges and center marks. */
	allowConstraints?: boolean;
	maxProximityDist?: number;
	pointRadius?: number;
	/** Include geometry projected from the host, except the support face. */
	allowExternalReferences?: boolean;
}

/** Finds the constraint whose visible badge is under the pointer, even if a point's hit area covers it. */
export function findBadgeAt(
	svg: SVGSVGElement | undefined,
	sketch: SketchDocument,
	screen: Vec2,
	padding = 0
): string | null {
	if (typeof svg?.querySelectorAll !== 'function') return null;
	for (const badge of Array.from(svg.querySelectorAll<SVGGElement>('.constraint-badge[data-id]'))) {
		if (badge.style?.display === 'none') continue;
		const rect = badge.querySelector('rect');
		if (!rect) continue;
		const x = parseFloat(rect.getAttribute('x') || '0') - padding;
		const y = parseFloat(rect.getAttribute('y') || '0') - padding;
		const width = parseFloat(rect.getAttribute('width') || '18') + 2 * padding;
		const height = parseFloat(rect.getAttribute('height') || '18') + 2 * padding;
		if (screen.x < x || screen.x > x + width || screen.y < y || screen.y > y + height) continue;
		const id = badge.getAttribute('data-id');
		const constraint = id ? sketch.constraints.get(id) : undefined;
		if (constraint && !constraint.isInternalConstraint?.(sketch)) return constraint.id;
	}
	return null;
}

export function findHoverTarget(
	ctx: ToolContext,
	screen: Vec2,
	rawTarget?: SVGElement,
	options: FindHoverTargetOptions = {}
): HoverTarget | null {
	const allowSplineHandles = options.allowSplineHandles ?? false;
	const allowAxes = options.allowAxes ?? true;
	const allowOrigin = options.allowOrigin ?? true;
	const allowConstraints = options.allowConstraints ?? true;
	const pointRadius = options.pointRadius ?? POINT_DISTANCE_PX;
	const maxProximityDist = options.maxProximityDist ?? LINE_DISTANCE_PX;

	// 1. Direct SVG DOM hit test on constraint if rawTarget provided
	if (rawTarget) {
		const targetEl = rawTarget.closest?.('[data-id]') as SVGElement | null;
		if (targetEl) {
			const id = targetEl.getAttribute('data-id');
			const type = targetEl.getAttribute('data-type');
			if (allowOrigin && id === 'origin' && type === 'point') {
				return { type: 'point', id: 'origin' };
			}
			if (allowAxes && (id === 'axis_x' || id === 'axis_y') && type === 'line') {
				return { type: 'line', id };
			}
			if (allowConstraints && type === 'constraint' && id && ctx.sketch.constraints.has(id)) {
				const c = ctx.sketch.constraints.get(id);
				if (c && !c.isInternalConstraint?.(ctx.sketch)) {
					return { type: 'constraint', id };
				}
			}
		}
	}

	// 2. Proximity check on constraint badges in SVG DOM
	const badgeId = allowConstraints ? findBadgeAt(ctx.svg, ctx.sketch, screen, 3) : null;
	if (badgeId) return { type: 'constraint', id: badgeId };

	// 3. Point priority
	const pt = ctx.findPointNear(screen);
	if (pt && (allowSplineHandles || !ctx.sketch.isSplineHandlePoint(pt.id))) {
		return { type: 'point', id: pt.id };
	}
	const sOrigin = ctx.viewport.worldToScreen(ORIGIN);
	if (allowOrigin && sOrigin.distanceTo(screen) <= pointRadius) {
		return { type: 'point', id: 'origin' };
	}

	// 4. Dimensional constraints vs curve geometry by proximity
	let bestDist = maxProximityDist;
	let bestTarget: HoverTarget | null = null;

	const c = allowConstraints ? ctx.findConstraintNear?.(screen) : null;
	const line = ctx.findLineNear(screen);
	const validLine =
		line && (allowSplineHandles || (!line.isSplineHandle && !ctx.sketch.isSplineHandleLine(line.id))) ? line : null;

	const candidates: Array<{
		type: HoverTarget['type'];
		item:
			| { id: string; distanceTo?(screen: Vec2, sketch: any, viewport: any, thresholdPx?: number): number | null }
			| null
			| undefined;
	}> = [
		{ type: 'constraint', item: c && !c.isInternalConstraint?.(ctx.sketch) ? c : null },
		{ type: 'line', item: validLine },
		{ type: 'circle', item: ctx.findCircleNear(screen) },
		{ type: 'arc', item: ctx.findArcNear(screen) },
		{ type: 'ellipse', item: ctx.findEllipseNear?.(screen) },
		{ type: 'elliptical_arc', item: ctx.findEllipticalArcNear?.(screen) },
		{ type: 'spline', item: ctx.findSplineNear(screen) },
	];

	for (const { type, item } of candidates) {
		if (!item?.distanceTo) continue;
		const d = item.distanceTo(screen, ctx.sketch, ctx.viewport, bestDist);
		if (d !== null && d < bestDist) {
			bestDist = d;
			bestTarget = { type, id: item.id };
		}
	}

	if (!bestTarget && options.allowExternalReferences) {
		const projected = findExternalReferenceNear(ctx.sketch, ctx.viewport, screen);
		if (projected) return { type: projected.type as HoverTarget['type'], id: projected.id };
	}

	if (allowAxes) {
		const dAxisX = Math.abs(screen.y - sOrigin.y);
		if (dAxisX < bestDist) {
			bestDist = dAxisX;
			bestTarget = { type: 'line', id: 'axis_x' };
		}
		const dAxisY = Math.abs(screen.x - sOrigin.x);
		if (dAxisY < bestDist) {
			bestDist = dAxisY;
			bestTarget = { type: 'line', id: 'axis_y' };
		}
	}

	return bestTarget;
}
