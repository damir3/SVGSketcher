import { measure } from '../../math/measurement';
import type { ReferenceMeasurement } from '../../kernel/inspectionTypes';
import type { SketchDocument } from '../../model/sketch';
import type { Viewport } from '../../canvas/viewport';
import { Vec2 } from '../../math/vector';
import type { JacobianEntry } from '../types';
import { BaseConstraint, computeNumericJacobianForEquation, readParamPoint } from './base';
import type { ConstraintRenderContext } from './renderContext';
import { ConstraintPanel } from '../../ui/panels/constraints/constraintPanel';
import {
	computePointToLineDimensionGeometry,
	type DimensionFootprint,
	distanceToLinearDimensionVisual,
	formatDimensionValue,
	linearDimensionFootprint,
} from '../../canvas/dimensionGeometry';

/**
 * Dimensional constraint: distance from a point to a line segment (infinite line extension) equals value
 */
export class PointToLineDistanceConstraint extends BaseConstraint {
	readonly pointId: string;
	readonly lineId: string;
	readonly lineP1Id: string;
	readonly lineP2Id: string;
	targetDistance: number;
	side: number;
	offset?: number;
	labelPosition?: number;
	/** Also constrain this endpoint to the same signed distance, keeping the segment parallel. */
	readonly secondPointId?: string;
	readonly constrainedLineId?: string;

	constructor(
		id: string,
		pointId: string,
		lineId: string,
		lineP1Id: string,
		lineP2Id: string,
		targetDistance: number,
		side = 1,
		weight = 1.0,
		offset?: number,
		labelPosition?: number,
		secondPointId?: string,
		constrainedLineId?: string
	) {
		super(
			id,
			'point_to_line_distance',
			'Point-to-Line Distance',
			[pointId, lineP1Id, lineP2Id],
			weight,
			false,
			true,
			targetDistance
		);
		this.pointId = pointId;
		this.lineId = lineId;
		this.lineP1Id = lineP1Id;
		this.lineP2Id = lineP2Id;
		this.targetDistance = targetDistance;
		this.side = side >= 0 ? 1 : -1;
		this.offset = offset;
		this.labelPosition = labelPosition;
		this.secondPointId = secondPointId;
		this.constrainedLineId = constrainedLineId;
		if (secondPointId) this.entityIds.push(secondPointId);
		if (constrainedLineId) this.entityIds.push(constrainedLineId);
		this.name = this.displayName;
	}

	get displayName(): string {
		if (this.isReference) return 'Reference Distance';
		if (this.lineId === 'axis_x' || this.lineId === 'axis_y')
			return `Distance to ${this.lineId === 'axis_x' ? 'X' : 'Y'}-Axis`;
		return this.secondPointId ? 'Line-to-Line Distance' : 'Point-to-Line Distance';
	}

	get axisCoordinate(): 'x' | 'y' | undefined {
		return this.secondPointId && this.lineP1Id === 'origin'
			? this.lineP2Id === 'axis_x'
				? 'y'
				: this.lineP2Id === 'axis_y'
					? 'x'
					: undefined
			: undefined;
	}

	override getEquationsCount(): number {
		if (this.isReference) return 0;
		return this.secondPointId ? 2 : 1;
	}

	override evaluate(paramMap: Map<string, number>): number[] {
		if (this.isReference) return [];
		if (this.axisCoordinate)
			return [this.pointId, this.secondPointId!].map(
				id =>
					((paramMap.get(`${id}.${this.axisCoordinate}`) ?? 0) -
						(this.axisCoordinate === 'y' ? -this.side : this.side) * this.targetDistance) *
					this.weight
			);
		const p = readParamPoint(paramMap, this.pointId);
		const p1 = readParamPoint(paramMap, this.lineP1Id);
		const p2 = readParamPoint(paramMap, this.lineP2Id);

		const dir = new Vec2().subVectors(p2, p1);
		const lineLen = Math.max(dir.length(), 1e-7);

		// Signed perpendicular distance from point to line (p1->p2)
		const h = new Vec2().subVectors(p, p1).cross(dir) / lineLen;

		const residuals = [(h - this.side * this.targetDistance) * this.weight];
		if (this.secondPointId) {
			const q = readParamPoint(paramMap, this.secondPointId);
			residuals.push(
				(new Vec2().subVectors(q, p1).cross(dir) / lineLen - this.side * this.targetDistance) * this.weight
			);
		}
		return residuals;
	}

	override jacobian(
		paramIndices: Map<string, number>,
		baseRow: number,
		paramMap: Map<string, number>
	): JacobianEntry[] {
		if (this.isReference) return [];
		if (this.axisCoordinate) {
			const entries: JacobianEntry[] = [];
			[this.pointId, this.secondPointId!].forEach((id, row) =>
				this.addJacobianEntry(entries, paramIndices, `${id}.${this.axisCoordinate}`, baseRow + row, this.weight)
			);
			return entries;
		}
		return Array.from({ length: this.getEquationsCount() }, (_, row) =>
			computeNumericJacobianForEquation(this, paramIndices, baseRow, row, paramMap)
		).flat();
	}

	getReferenceMeasurement(paramMap: Map<string, number>): ReferenceMeasurement {
		const point = readParamPoint(paramMap, this.pointId);
		const second = this.secondPointId ? readParamPoint(paramMap, this.secondPointId) : point;
		const p1 = readParamPoint(paramMap, this.lineP1Id);
		const p2 = readParamPoint(paramMap, this.lineP2Id);
		return {
			kind: 3,
			data: [point.x, point.y, second.x, second.y, p1.x, p1.y, p2.x, p2.y, 1e-7, Number(!!this.secondPointId)],
		};
	}
	updateReferenceValue(paramMap: Map<string, number>, _sketch?: SketchDocument, measured?: number): void {
		if (!this.isReference) return;
		this.targetDistance = measured ?? measure(this.getReferenceMeasurement(paramMap));
		this.value = this.targetDistance;
		this.name = this.displayName;
		this.expression = undefined;
	}

	private displayPoint(sketch: SketchDocument): Vec2 | undefined {
		const point = sketch.points.get(this.pointId);
		const second = this.secondPointId ? sketch.points.get(this.secondPointId) : undefined;
		if (this.secondPointId) return point && second ? new Vec2().midpoint(point, second) : undefined;
		return point;
	}

	moveLabelTo(screen: Vec2, sketch: SketchDocument, viewport: Viewport): void {
		const pt = this.displayPoint(sketch);
		const p1 = sketch.points.get(this.lineP1Id);
		const p2 = sketch.points.get(this.lineP2Id);
		if (!pt || !p1 || !p2) return;
		const sp = viewport.worldToScreen(pt);
		const s1 = viewport.worldToScreen(p1);
		const s2 = viewport.worldToScreen(p2);
		const delta = new Vec2().subVectors(s2, s1);
		const lineLen = delta.length();
		if (lineLen > 1e-4) {
			const dir = delta.clone().multiplyScalar(1.0 / lineLen);
			const tProj = new Vec2().subVectors(sp, s1).dot(dir);
			const tCursor = new Vec2().subVectors(screen, s1).dot(dir);
			this.offset = (tCursor - tProj) / viewport.zoom;
			const normal = dir.clone().perpendicular();
			const pFoot = s1.clone().addScaledVector(dir, tCursor);
			const distToFoot = new Vec2().subVectors(screen, pFoot).dot(normal);
			const totalDist = new Vec2().subVectors(sp, pFoot).dot(normal);
			if (Math.abs(totalDist) > 1e-4) {
				let t = distToFoot / totalDist;
				if (this.lineP1Id === 'origin' && (this.lineId === 'axis_x' || this.lineId === 'axis_y')) t = 1 - t;
				if (Math.abs(t - 0.5) < 0.04) t = 0.5;
				this.labelPosition = t;
			}
		}
	}

	getLabelScreenPos(sketch: SketchDocument, viewport: Viewport): Vec2 | null {
		const pt = sketch.points.get(this.pointId);
		return pt ? viewport.worldToScreen(pt) : null;
	}

	private resolveDimensionVisual(sketch: SketchDocument, viewport: Viewport) {
		const pt = this.displayPoint(sketch);
		const p1 = sketch.points.get(this.lineP1Id);
		const p2 = sketch.points.get(this.lineP2Id);
		if (!pt || !p1 || !p2) return null;

		const sp = viewport.worldToScreen(pt);
		const s1 = viewport.worldToScreen(p1);
		const s2 = viewport.worldToScreen(p2);
		const offsetScreen = this.offset !== undefined ? this.offset * viewport.zoom : 0;
		const geom = computePointToLineDimensionGeometry(sp, s1, s2, offsetScreen);
		if (!geom) return null;

		const reverse = this.lineP1Id === 'origin' && (this.lineId === 'axis_x' || this.lineId === 'axis_y');
		return {
			d1: reverse ? geom.d2 : geom.d1,
			d2: reverse ? geom.d1 : geom.d2,
			extensionLines: geom.extensionLines,
		};
	}

	override render(ctx: ConstraintRenderContext): void {
		this.updateReferenceValue(ctx.sketch.paramManager.getCurrentValues());
		const visual = this.resolveDimensionVisual(ctx.sketch, ctx.viewport);
		if (!visual) return;

		ctx.renderLinearDimensionVisual({
			d1: visual.d1,
			d2: visual.d2,
			label: this.dimensionText(),
			below: this.caption?.below,
			extensionLines: visual.extensionLines,
			parent: ctx.targetGroup,
			isSelected: ctx.isSelected,
			constraintId: this.id,
			labelPosition: this.labelPosition,
		});
	}

	private dimensionText(): string {
		return this.captioned(formatDimensionValue(this.targetDistance));
	}

	getFootprint(sketch: SketchDocument, viewport: Viewport): DimensionFootprint | null {
		const visual = this.resolveDimensionVisual(sketch, viewport);
		return (
			visual &&
			linearDimensionFootprint({
				...visual,
				label: this.dimensionText(),
				below: this.caption?.below,
				labelPosition: this.labelPosition,
			})
		);
	}

	override distanceTo(screen: any, sketch: any, viewport: any, _thresholdPx?: number): number | null {
		const visual = this.resolveDimensionVisual(sketch, viewport);
		if (!visual) return null;
		return distanceToLinearDimensionVisual(screen, visual.d1, visual.d2, this.labelPosition ?? 0.5);
	}

	protected override createSidebarPanel(): ConstraintPanel {
		return new ConstraintPanel({
			constraint: this,
			title: () => this.displayName,
			dimension: {
				label: 'Distance',
				getValue: () => `${Number(this.targetDistance.toFixed(2))} mm`,
				isDisabled: () => !!this.isReference,
				disabledContent: () =>
					`<div class="inspector-row"><span>Reference</span><strong>(${formatDimensionValue(this.targetDistance)}) mm</strong></div>`,
			},
		});
	}
}
