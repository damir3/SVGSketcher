import { Vec2 } from '../../math/vector';
import type { JacobianEntry } from '../types';
import { BaseConstraint, computeNumericJacobianForEquation, readParamPoint } from './base';
import type { ConstraintRenderContext } from './renderContext';
import type { Viewport } from '../../canvas/viewport';
import { SYMMETRY_CHORD_ATTRS } from '../../canvas/styles';
import { createSvgLine } from '../../canvas/svg';
import { distanceToPoint } from '../../math/hitTest';

const BADGE_OFFSET = new Vec2(12, -12);

/**
 * Constrains two points to be symmetric with respect to an infinite line (lineP1 to lineP2, axis_x, axis_y) or origin
 */
export class SymmetryConstraint extends BaseConstraint {
	readonly p1Id: string;
	readonly p2Id: string;
	readonly lineP1Id: string;
	readonly lineP2Id: string;
	readonly lineId?: string;
	readonly isMirrorCopy?: boolean;

	constructor(
		id: string,
		p1Id: string,
		p2Id: string,
		lineP1Id: string,
		lineP2Id: string,
		weight = 1.0,
		lineId?: string,
		isMirrorCopy?: boolean
	) {
		const axisId =
			lineId === 'axis_x' || lineId === 'axis_y'
				? lineId
				: lineP1Id === 'axis_x' || lineP1Id === 'axis_y'
					? lineP1Id
					: undefined;
		super(
			id,
			'symmetry',
			'Symmetry',
			[p1Id, p2Id, ...(axisId ? [] : [lineP1Id, lineP2Id]), axisId ?? lineId].filter((x): x is string => Boolean(x)),
			weight
		);
		this.p1Id = p1Id;
		this.p2Id = p2Id;
		this.lineP1Id = axisId ? 'origin' : lineP1Id;
		this.lineP2Id = axisId ? axisId : lineP2Id;
		this.lineId = axisId ?? lineId;
		if (isMirrorCopy) this.isMirrorCopy = true;
	}

	override getEquationsCount(): number {
		return 2;
	}

	override evaluate(paramMap: Map<string, number>): number[] {
		const p1 = readParamPoint(paramMap, this.p1Id);
		const p2 = readParamPoint(paramMap, this.p2Id);

		if (this.lineId === 'origin' || (this.lineP1Id === 'origin' && !this.lineP2Id)) {
			return [(p1.x + p2.x) * 0.5 * this.weight, (p1.y + p2.y) * 0.5 * this.weight];
		}

		const a = readParamPoint(paramMap, this.lineP1Id);
		const b = readParamPoint(paramMap, this.lineP2Id);

		const dir = new Vec2().subVectors(b, a);
		const lineLen = Math.max(dir.length(), 1e-7);

		// Equation 0: Midpoint of (P1, P2) lies on the line AB
		const midpoint = new Vec2().midpoint(p1, p2);
		const eq0 = (new Vec2().subVectors(midpoint, a).cross(dir) / lineLen) * this.weight;

		// Equation 1: Chord vector (P2 - P1) is perpendicular to line AB
		const chord = new Vec2().subVectors(p2, p1);
		const eq1 = (chord.dot(dir) / lineLen) * this.weight;

		return [eq0, eq1];
	}

	override jacobian(
		paramIndices: Map<string, number>,
		baseRow: number,
		paramMap: Map<string, number>
	): JacobianEntry[] {
		const j0 = computeNumericJacobianForEquation(this, paramIndices, baseRow, 0, paramMap);
		const j1 = computeNumericJacobianForEquation(this, paramIndices, baseRow, 1, paramMap);
		return [...j0, ...j1];
	}

	private getBadgeGeometry(sketch: any, viewport: any) {
		const p1 = sketch.points.get(this.p1Id);
		const p2 = sketch.points.get(this.p2Id);
		if (!p1 || !p2) return null;
		const s1 = viewport.worldToScreen(p1);
		const s2 = viewport.worldToScreen(p2);
		// The badges may have moved away from others during the last render.
		const offsets = viewport.pointBadgeOffsets as Viewport['pointBadgeOffsets'];
		const badge = (screen: Vec2, key: string) => screen.clone().add(offsets?.get(key) ?? BADGE_OFFSET);
		return { s1, s2, b1: badge(s1, `${this.id}:1`), b2: badge(s2, `${this.id}:2`) };
	}

	override render(ctx: ConstraintRenderContext): void {
		const g = this.getBadgeGeometry(ctx.sketch, ctx.viewport);
		if (!g) return;
		if (ctx.isSelected) createSvgLine(g.s1, g.s2, SYMMETRY_CHORD_ATTRS, ctx.targetGroup);
		for (const [key, point, badge] of [
			[`${this.id}:1`, g.s1, g.b1],
			[`${this.id}:2`, g.s2, g.b2],
		] as const) {
			const placed = ctx.renderBadge(this.id, badge, 'symmetry');
			ctx.viewport.pointBadgeOffsets?.set(key, placed.clone().sub(point));
		}
	}

	override distanceTo(screen: any, sketch: any, viewport: any, _thresholdPx?: number): number | null {
		const g = this.getBadgeGeometry(sketch, viewport);
		return g ? Math.min(distanceToPoint(screen, g.b1), distanceToPoint(screen, g.b2)) : null;
	}
}
