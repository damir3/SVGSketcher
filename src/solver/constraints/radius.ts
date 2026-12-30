import { measure } from '../../math/measurement';
import type { ReferenceMeasurement } from '../../kernel/inspectionTypes';
import { DIMENSION_EXTERNAL_ARROW_TAIL_PX } from '../../canvas/distances';
import {
	type DimensionFootprint,
	distanceToArcDimensionExtension,
	formatDimensionValue,
	labelFootprint,
} from '../../canvas/dimensionGeometry';
import type { JacobianEntry } from '../types';
import { BaseConstraint } from './base';
import type { ConstraintRenderContext } from './renderContext';
import { ConstraintPanel } from '../../ui/panels/constraints/constraintPanel';
import { COLORS, STROKE_WIDTH, DIM_ARROWS } from '../../canvas/styles';
import { createSvgElement, createSvgLine, createSvgPath, getArcSvgPath, renderDimensionLabel } from '../../canvas/svg';
import type { Viewport } from '../../canvas/viewport';
import { distanceToSegment } from '../../math/hitTest';
import { Vec2 } from '../../math/vector';
import type { SketchDocument } from '../../model/sketch';

export const DEFAULT_LEADER_OFFSET = 8;
const LABEL_HEIGHT = 20;
const LABEL_LINE_OFFSET = 8.5;
const TWO_PI = 2 * Math.PI;

/**
 * Dimensional constraint: circle radius equals value
 */
export class RadiusConstraint extends BaseConstraint {
	readonly circleId: string;
	targetRadius: number;
	leaderAngle?: number;
	leaderOffset?: number; // Signed distance from the perimeter in sketch units (mm).
	displayMode: 'radius' | 'diameter';

	constructor(
		id: string,
		circleId: string,
		targetRadius: number,
		weight = 1.0,
		leaderAngle?: number,
		displayMode: 'radius' | 'diameter' = 'radius'
	) {
		const valStr = displayMode === 'diameter' ? Number((targetRadius * 2).toFixed(2)) : Number(targetRadius.toFixed(2));
		const label = displayMode === 'diameter' ? `Diameter (${valStr})` : `Radius (${valStr})`;
		super(id, 'radius', label, [circleId], weight, false, true, targetRadius);
		this.circleId = circleId;
		this.targetRadius = targetRadius;
		this.leaderAngle = leaderAngle;
		this.displayMode = displayMode;
	}

	override getEquationsCount(): number {
		return this.isReference ? 0 : 1;
	}

	override evaluate(paramMap: Map<string, number>): number[] {
		if (this.isReference) return [];
		const r = paramMap.get(`${this.circleId}.r`) ?? this.targetRadius;
		return [(r - this.targetRadius) * this.weight];
	}

	override jacobian(
		paramIndices: Map<string, number>,
		baseRow: number,
		_paramMap: Map<string, number>
	): JacobianEntry[] {
		if (this.isReference) return [];
		const res: JacobianEntry[] = [];
		this.addJacobianEntry(res, paramIndices, `${this.circleId}.r`, baseRow, this.weight);
		return res;
	}

	getReferenceMeasurement(paramMap: Map<string, number>): ReferenceMeasurement {
		return { kind: 0, data: [paramMap.get(`${this.circleId}.r`) ?? 0] };
	}
	updateReferenceValue(paramMap: Map<string, number>, _sketch?: SketchDocument, measured?: number): void {
		if (!this.isReference) return;
		this.targetRadius = measured ?? measure(this.getReferenceMeasurement(paramMap));
		this.value = this.targetRadius;
		this.name = this.displayMode === 'diameter' ? 'Reference Diameter' : 'Reference Radius';
		this.expression = undefined;
	}

	private getLayout(sketch: SketchDocument, viewport: Viewport, labelTarget?: Vec2) {
		this.updateReferenceValue(sketch.paramManager.getCurrentValues());
		const arc = sketch.arcs.get(this.circleId);
		const entity = sketch.circles.get(this.circleId) ?? arc;
		const center = entity && sketch.points.get(entity.centerId);
		if (!entity || !center) return null;

		const screenCenter = viewport.worldToScreen(center);
		const screenRadius = entity.radius * viewport.zoom;
		const targetDistance = labelTarget && screenCenter.distanceTo(labelTarget);
		let angle = this.leaderAngle;
		let arcExtension: { from: Vec2; to: Vec2; clockwise: boolean } | undefined;
		if (labelTarget && targetDistance) {
			angle = screenCenter.angleToPoint(labelTarget);
		}

		if (arc) {
			const start = sketch.points.get(arc.startPointId);
			const end = sketch.points.get(arc.endPointId);
			if (start && end) {
				const ss = viewport.worldToScreen(start);
				const se = viewport.worldToScreen(end);
				const startAngle = screenCenter.angleToPoint(ss);
				const endAngle = screenCenter.angleToPoint(se);
				const sign = arc.clockwise ? 1 : -1;
				let sweep = ((endAngle - startAngle) * sign) % TWO_PI;
				if (sweep < 0) sweep += TWO_PI;
				let rel = angle === undefined ? sweep / 2 : ((angle - startAngle) * sign) % TWO_PI;
				if (rel < 0) rel += TWO_PI;
				angle ??= startAngle + sign * rel;
				if (rel > sweep + 1e-8) {
					const extendEnd = rel - sweep < TWO_PI - rel;
					const extensionSign = extendEnd ? sign : -sign;
					arcExtension = {
						from: extendEnd ? se : ss,
						to: Vec2.fromPolar(screenRadius, angle + (extensionSign * 4) / Math.max(screenRadius, 1)).add(screenCenter),
						clockwise: extensionSign > 0,
					};
				}
			}
		}

		angle ??= -Math.PI / 4;
		const dir = Vec2.fromPolar(1, angle);
		const isDiameter = this.displayMode === 'diameter';
		const num = isDiameter ? this.targetRadius * 2 : this.targetRadius;
		const numStr = formatDimensionValue(num);
		const text = this.captioned(`${isDiameter ? 'Ø' : 'R'}${numStr}`);
		const labelSize = new Vec2(Math.max(text.length, this.caption?.below?.length ?? 0) * 8 + 14, LABEL_HEIGHT);

		let offset =
			targetDistance === undefined
				? (this.leaderOffset ?? DEFAULT_LEADER_OFFSET)
				: (targetDistance - screenRadius) / viewport.zoom;
		// The rotated label must fit completely inside the circle, including its corners.
		const innerRadius = Math.max(0, screenRadius - 4);
		const maxInsideDistance =
			Math.sqrt(Math.max(0, innerRadius ** 2 - (labelSize.y / 2 + LABEL_LINE_OFFSET) ** 2)) - labelSize.x / 2;
		const isInside = offset < 0 && maxInsideDistance >= 0;
		let anchorDistance = Math.max(0, screenRadius + offset * viewport.zoom);
		if (isInside) anchorDistance = Math.min(anchorDistance, maxInsideDistance);
		else if (offset < 0) anchorDistance = screenRadius + 8;
		offset = (anchorDistance - screenRadius) / viewport.zoom;
		const edge = screenCenter.clone().addScaledVector(dir, screenRadius);
		const anchor = screenCenter.clone().addScaledVector(dir, anchorDistance);
		let textAngle = angle;
		if (textAngle > Math.PI / 2 - 1e-4) textAngle -= Math.PI;
		else if (textAngle <= -Math.PI / 2) textAngle += Math.PI;
		const textUp = new Vec2(Math.sin(textAngle), -Math.cos(textAngle));
		const labelCenter = isInside
			? anchor.clone().addScaledVector(textUp, LABEL_LINE_OFFSET)
			: new Vec2(anchor.x + ((dir.x >= 0 ? 1 : -1) * labelSize.x) / 2, anchor.y - LABEL_LINE_OFFSET);
		return {
			screenCenter,
			screenRadius,
			arcExtension,
			isArc: !!arc,
			start: isDiameter ? screenCenter.clone().addScaledVector(dir, -screenRadius) : screenCenter,
			edge,
			anchor,
			isInside,
			isDiameter,
			diameterArrowsOutside: isDiameter && screenRadius * 2 < 40,
			angle,
			dir,
			offset,
			text,
			labelCenter,
			textAngle,
			labelSize,
		};
	}

	getFootprint(sketch: SketchDocument, viewport: Viewport): DimensionFootprint | null {
		const layout = this.getLayout(sketch, viewport);
		if (!layout) return null;
		const { screenCenter, start, edge, anchor, dir, isInside, labelCenter, labelSize, textAngle, arcExtension } =
			layout;
		const lines: Array<[Vec2, Vec2]> = [];
		if (!layout.isArc || isInside || layout.isDiameter) lines.push([start, edge]);
		if (layout.diameterArrowsOutside) {
			const tail = dir.clone().multiplyScalar(DIMENSION_EXTERNAL_ARROW_TAIL_PX);
			lines.push([start.clone().sub(tail), start], [edge, edge.clone().add(tail)]);
		}
		if (!isInside) lines.push([edge, anchor], [anchor, this.getShelfEnd(anchor, dir, labelSize)]);
		return {
			moves: 'around',
			anchor,
			center: screenCenter,
			radius: layout.screenRadius,
			lines,
			extensions: arcExtension ? [[arcExtension.from, arcExtension.to]] : [],
			label: labelFootprint(labelCenter, isInside ? textAngle : 0, layout.text, this.caption?.below, labelSize.x),
		};
	}

	getLabelAnchor(sketch: SketchDocument, viewport: Viewport): Vec2 | undefined {
		return this.getLayout(sketch, viewport)?.anchor;
	}

	moveLabelTo(screen: Vec2, sketch: SketchDocument, viewport: Viewport): void {
		const layout = this.getLayout(sketch, viewport, screen);
		if (!layout) return;
		this.leaderAngle = layout.angle;
		this.leaderOffset = layout.offset;
	}

	placeLabelInsideNear(screen: Vec2, sketch: SketchDocument, viewport: Viewport): void {
		const entity = sketch.circles.get(this.circleId) ?? sketch.arcs.get(this.circleId);
		const center = entity && sketch.points.get(entity.centerId);
		if (!entity || !center) return;
		const screenCenter = viewport.worldToScreen(center);
		const delta = new Vec2().subVectors(screen, screenCenter);
		const distance = delta.length();
		const radius = entity.radius * viewport.zoom;
		// Start inside even when the final construction click lies on or beyond the perimeter.
		const target = screenCenter
			.clone()
			.addScaledVector(delta, distance > 0 ? Math.min(distance, radius * 0.99) / distance : 0);
		this.moveLabelTo(target, sketch, viewport);
	}

	override render(ctx: ConstraintRenderContext): void {
		this.renderDimension(ctx.sketch, ctx.viewport, ctx.targetGroup, ctx.isSelected);
	}

	renderDimension(sketch: SketchDocument, viewport: Viewport, targetGroup: SVGGElement, isSelected = false): void {
		const layout = this.getLayout(sketch, viewport);
		if (!layout) return;
		const { start, edge, anchor, isInside, isDiameter, text, labelSize, dir, labelCenter, textAngle } = layout;
		const g = createSvgElement(
			'g',
			{
				class: 'dimension-item',
				'data-id': this.id,
				'data-type': 'constraint',
			},
			targetGroup
		);

		const color = isSelected ? COLORS.selected : COLORS.primary;
		const arrowUrl = isSelected ? DIM_ARROWS.selected : DIM_ARROWS.default;

		// 1. Radial line:
		// A diameter dimension crosses the full circle; a radius dimension starts at its center.
		const radialAttrs = {
			stroke: color,
			'stroke-width': STROKE_WIDTH.dimension,
		};
		if (layout.arcExtension) {
			const { from, to, clockwise } = layout.arcExtension;
			createSvgPath(
				getArcSvgPath(layout.screenCenter, from, to, layout.screenRadius, clockwise),
				{ ...radialAttrs, fill: 'none' },
				g
			);
		}
		const externalArrow = layout.isArc && !isInside && !isDiameter;
		if (!externalArrow) {
			createSvgLine(
				start,
				edge,
				{
					...radialAttrs,
					...(isDiameter && !layout.diameterArrowsOutside ? { 'marker-start': arrowUrl } : {}),
					...(!layout.diameterArrowsOutside ? { 'marker-end': arrowUrl } : {}),
				},
				g
			);
		}
		if (layout.diameterArrowsOutside) {
			createSvgLine(
				start.clone().addScaledVector(dir, -DIMENSION_EXTERNAL_ARROW_TAIL_PX),
				start,
				{ ...radialAttrs, 'marker-end': arrowUrl },
				g
			);
			createSvgLine(
				edge.clone().addScaledVector(dir, DIMENSION_EXTERNAL_ARROW_TAIL_PX),
				edge,
				{ ...radialAttrs, 'marker-end': arrowUrl },
				g
			);
		}

		if (isInside) {
			renderDimensionLabel(g, labelCenter, text, color, 'linear', {
				angleDeg: (textAngle * 180) / Math.PI,
				below: this.caption?.below,
			});
		} else {
			// 2. Leader line extending to anchor (when outside)
			createSvgLine(anchor, edge, { ...radialAttrs, ...(externalArrow ? { 'marker-end': arrowUrl } : {}) }, g);

			// 3. Horizontal shelf at anchor (Engineering CAD style)
			const shelfEnd = this.getShelfEnd(anchor, dir, labelSize);
			createSvgLine(
				anchor,
				shelfEnd,
				{
					stroke: color,
					'stroke-width': STROKE_WIDTH.dimension,
				},
				g
			);

			// 4. Dimension text placed above the shelf without background fill
			renderDimensionLabel(g, labelCenter, text, color, 'linear', { below: this.caption?.below });
		}
	}

	private getShelfEnd(anchor: Vec2, dir: Vec2, labelSize: Vec2): Vec2 {
		return new Vec2(anchor.x + (dir.x >= 0 ? 1 : -1) * labelSize.x, anchor.y);
	}

	getLabelScreenPos(sketch: SketchDocument, viewport: Viewport): Vec2 {
		const circ = sketch.circles.get(this.circleId) ?? sketch.arcs.get(this.circleId);
		const center = circ ? sketch.points.get(circ.centerId) : null;
		return center ? viewport.worldToScreen(center) : new Vec2(100, 100);
	}

	override distanceTo(screen: Vec2, sketch: SketchDocument, viewport: Viewport): number | null {
		const layout = this.getLayout(sketch, viewport);
		if (!layout) return null;
		const { start, edge, anchor, isInside, labelSize, dir } = layout;
		const local = new Vec2().subVectors(screen, layout.labelCenter);
		if (isInside) {
			const angle = Math.atan2(dir.y, dir.x);
			local.set(
				local.x * Math.cos(angle) + local.y * Math.sin(angle),
				-local.x * Math.sin(angle) + local.y * Math.cos(angle)
			);
		}
		local.addScaledVector(labelSize, 0.5);
		const labelDistance = Math.hypot(
			Math.max(0, -local.x, local.x - labelSize.x),
			Math.max(0, -local.y, local.y - labelSize.y)
		);
		const extension = layout.arcExtension;
		const arrowTailDistance = layout.diameterArrowsOutside
			? Math.min(
					distanceToSegment(screen, start.clone().addScaledVector(dir, -DIMENSION_EXTERNAL_ARROW_TAIL_PX), start),
					distanceToSegment(screen, edge.clone().addScaledVector(dir, DIMENSION_EXTERNAL_ARROW_TAIL_PX), edge)
				)
			: Infinity;
		const extensionDistance = extension
			? distanceToArcDimensionExtension(screen, {
					center: layout.screenCenter,
					radius: layout.screenRadius,
					...extension,
				})
			: Infinity;
		if (isInside) {
			return Math.min(labelDistance, extensionDistance, arrowTailDistance, distanceToSegment(screen, start, edge));
		}
		const shelfEnd = this.getShelfEnd(anchor, dir, labelSize);
		const leaderDistance = Math.min(
			extensionDistance,
			arrowTailDistance,
			layout.isArc && !layout.isDiameter ? Infinity : distanceToSegment(screen, start, edge),
			distanceToSegment(screen, edge, anchor),
			distanceToSegment(screen, anchor, shelfEnd)
		);
		return Math.min(labelDistance, leaderDistance);
	}

	protected override createSidebarPanel(): ConstraintPanel {
		return new ConstraintPanel({
			constraint: this,
			title: () => `${this.isReference ? 'Reference ' : ''}${this.displayMode === 'diameter' ? 'Diameter' : 'Radius'}`,
			segmentedControls: [
				{
					label: 'Mode',
					options: [
						{ id: 'radius', label: 'Radius', iconName: 'radius' },
						{ id: 'diameter', label: 'Diameter', iconName: 'diameter' },
					],
					getCurrent: () => this.displayMode ?? 'radius',
					onSelect: (mode, context) => {
						context.sketch.pushHistory();
						if (this.isReference) {
							this.displayMode = mode as 'radius' | 'diameter';
							context.sketch.notify();
							context.requestRender?.();
							return;
						}
						const val = mode === 'diameter' ? this.targetRadius * 2 : this.targetRadius;
						context.sketch.updateDimensionalConstraint(this.id, val, mode as any);
						context.requestRender?.();
					},
				},
			],
			dimension: {
				label: () => (this.displayMode === 'diameter' ? 'Diameter' : 'Radius'),
				getValue: () =>
					`${this.displayMode === 'diameter' ? Number((this.targetRadius * 2).toFixed(2)) : Number(this.targetRadius.toFixed(2))} mm`,
				isDisabled: () => !!this.isReference,
				disabledContent: () =>
					`<div class="inspector-row"><span>Reference</span><strong>(${this.displayMode === 'diameter' ? 'Ø' : 'R'}${formatDimensionValue(this.targetRadius * (this.displayMode === 'diameter' ? 2 : 1))}) mm</strong></div>`,
			},
		});
	}
}
