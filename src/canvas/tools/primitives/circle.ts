import {
	circlePreview,
	circleChord,
	lineIntersection,
	circleTwoTangent,
	circleThreeTangent,
} from '../../../math/construction';
import { BaseTool } from '../base';
import { concentricTarget, matchRadius, renderRoundSnap, type RadiusMatch } from '../../roundSnap';
import type { SnapResult, ToolMouseEvent, ToolRenderContext } from '../types';
import { getCircumcircle, Vec2 } from '../../../math/vector';
import { createSvgCircle, createSvgLine } from '../../svg';
import { applyDrawingLineStyle, AUX_RAY_ATTRS, COLORS, getPreviewStrokeAttrs } from '../../styles';
import { getRoundCurveLineType } from '../../../model/lineTypes';
import { ToolPopup } from '../../../ui/tool-popup';
import { VariationToolPanel } from '../../../ui/panels/tools';
import { findHoverTarget } from '../hoverTarget';
import { dispatchToolModeChange } from '../modeChangeEvent';

export type CircleMode = 'center_diameter' | 'two_point' | 'three_point' | 'two_tangent' | 'three_tangent';

type TangentLine = { p: Vec2; n: Vec2 };
type CircleGeometry = { center: Vec2; radius: number };
const MIN_DIAMETER = 1;

export class CircleTool extends BaseTool {
	readonly id = 'circle' as const;

	readonly popup = new ToolPopup<'radius'>({
		className: 'circle-popup',
		defaultOffset: new Vec2(150, 40),
		fields: [
			{
				id: 'radius',
				label: 'Radius',
				type: 'dimension',
				unit: 'mm',
				defaultValue: 10,
				min: 0.1,
				step: 0.1,
				lockable: true,
			},
		],
		onKeyDown: e => this.sidebarPanel.handleKeyDown(e) || this.acceptRadius(e),
	});

	private drawingStep = 0;
	private points: Vec2[] = [];
	private concentricId?: string;
	private lastPointer?: Pick<ToolMouseEvent, 'world' | 'snap'>;
	private centerId: string | null = null;
	private center: Vec2 | null = null;
	private lineIds: string[] = [];
	private _mode: CircleMode = 'center_diameter';
	private onStateChange?: () => void;

	readonly sidebarPanel = new VariationToolPanel<CircleMode>({
		title: 'Circle Tool',
		description: 'Select circle creation method:',
		modes: [
			{
				id: 'center_diameter',
				label: 'Center',
				title: 'Center Diameter Circle (Alt+1)',
				iconName: 'circle_center',
			},
			{
				id: 'two_point',
				label: '2-Point',
				title: '2-Point Circle (Alt+2)',
				iconName: 'circle_2point',
			},
			{
				id: 'three_point',
				label: '3-Point',
				title: '3-Point Circle (Alt+3)',
				iconName: 'circle_3point',
			},
			{
				id: 'two_tangent',
				label: '2-Tangent',
				title: '2-Tangent Circle (Alt+4)',
				iconName: 'circle_2tangent',
			},
			{
				id: 'three_tangent',
				label: '3-Tangent',
				title: '3-Tangent Circle (Alt+5)',
				iconName: 'circle_3tangent',
			},
		],
		getCurrentMode: () => this._mode,
		onSelectMode: mode => this.setMode(mode),
		onCancel: () => this.ctx?.setTool('select'),
		getHint: () => this.hint(),
		bindStateChange: callback => {
			this.onStateChange = callback;
		},
	});

	get mode(): CircleMode {
		return this._mode;
	}

	get step(): number {
		return this.drawingStep;
	}

	setMode(mode: CircleMode): void {
		if (mode === this._mode) return;

		this.cancel();
		this._mode = mode;
		dispatchToolModeChange('circle', mode);
		this.onStateChange?.();
	}

	private acceptRadius(e: KeyboardEvent): boolean {
		if (e.key !== 'Enter') return false;
		if (!this.finishAtPointer('enter')) return false;
		e.preventDefault();
		e.stopPropagation();
		return true;
	}

	override onKeyDown(e: KeyboardEvent): boolean | void {
		if (this.acceptRadius(e)) return true;
		if (e.key === 'Tab' && this.drawingStep > 0 && this.popup.isOpen()) {
			e.preventDefault();
			this.popup.cycleFocus(e.shiftKey);
			return true;
		}
	}

	override activate(ctx: any): void {
		super.activate(ctx);
		this.popup.setSketch(ctx.sketch);
		this.popup.onCommit = () => this.finishAtPointer('enter');
		this.popup.onCancel = () => this.ctx.setTool('select');
		this.popup.onChange = () => this.ctx.requestRender();
	}

	override deactivate(): void {
		this.popup.hide();
		this.cancel();
		super.deactivate();
	}

	getAlignmentMode(): boolean {
		return this._mode === 'center_diameter' && this.drawingStep === 0;
	}

	override shouldSnap(): boolean {
		return this._mode === 'center_diameter'
			? this.drawingStep === 0
			: this._mode === 'two_point' || this._mode === 'three_point';
	}

	override isHighlightEnabled(): boolean {
		return (
			(this._mode === 'two_tangent' || this._mode === 'three_tangent') &&
			this.drawingStep < (this._mode === 'two_tangent' ? 2 : 3)
		);
	}

	override getHoverTargetOptions() {
		return { allowAxes: false, allowOrigin: false };
	}

	private hint(): string {
		const prompts: Record<CircleMode, string[]> = {
			center_diameter: ['1. Click center point', '2. Set radius'],
			two_point: ['1. Click first diameter endpoint', '2. Click second diameter endpoint'],
			three_point: ['1. Click first point', '2. Click second point', '3. Click third point'],
			two_tangent: ['1. Select first tangent line', '2. Select second tangent line', '3. Set radius'],
			three_tangent: ['1. Select first tangent line', '2. Select second tangent line', '3. Select third tangent line'],
		};

		return prompts[this._mode][Math.min(this.drawingStep, prompts[this._mode].length - 1)];
	}

	private notify(): void {
		this.onStateChange?.();
		this.ctx.requestRender();
	}

	private finish({ center, radius, equal }: RadiusMatch, labelPosition?: Vec2): void {
		const dimensionMode = this._mode === 'two_tangent' ? 'radius' : 'diameter';
		const sketch = this.ctx.sketch;
		const point = this.centerId ? sketch.points.get(this.centerId)! : sketch.addPoint(center);
		const circle = sketch.addCircle(point.id, Math.max(radius, 0.1), getRoundCurveLineType(this.ctx.lineType));

		if (this._mode === 'three_tangent' || this._mode === 'two_tangent') {
			for (const lineId of this.lineIds) {
				sketch.addTangentConstraint(lineId, circle.id);
			}
		}

		sketch.inferConstraints(() => {
			if (this.concentricId) sketch.addConcentricConstraint(this.concentricId, circle.id);
			if (equal) sketch.addEqualRadiusConstraint(equal.id, circle.id);
		});
		if (labelPosition && this.popup.isLocked('radius')) {
			const constraint = sketch.addRadiusConstraint(circle.id, radius, dimensionMode);
			const expression = this.popup.getExpression('radius');
			if (constraint) {
				if (expression && (dimensionMode === 'radius' || this.popup.getNumericValue('radius', 20) >= MIN_DIAMETER)) {
					constraint.expression = expression;
				}
				constraint.placeLabelInsideNear(this.ctx.viewport.worldToScreen(labelPosition), sketch, this.ctx.viewport);
			}
		}

		sketch.commitTransaction();
		this.resetToolState();
		this.popup.resetField('radius', dimensionMode === 'diameter' ? 20 : 10);
		this.notify();
	}

	private start(): void {
		if (this.drawingStep === 0) this.ctx.sketch.beginTransaction();
	}

	private getDiameter(distance: number): number {
		const diameter = this.popup.isLocked('radius') ? this.popup.getNumericValue('radius', 20) : distance;
		return Math.max(MIN_DIAMETER, diameter);
	}

	private getDiameterEnd(start: Vec2, cursor: Vec2, diameter: number): Vec2 {
		const direction = new Vec2().subVectors(cursor, start);
		const distance = direction.length();
		if (distance === diameter) return cursor;
		if (distance === 0) return start.clone().add(new Vec2(diameter, 0));
		return start.clone().addScaledVector(direction, diameter / distance);
	}

	private finishAtPointer(action: 'click' | 'enter'): boolean {
		if (!this.lastPointer || !this.popup.isOpen()) return false;
		const { world, snap } = this.lastPointer;
		const locked = this.popup.isLocked('radius');
		const circle = this.resolveCircle(world, snap);
		// Enter normally locks the field. Two-point circles still need a click to position a typed diameter.
		if (action === 'enter' && !circle?.equal && (!locked || this._mode === 'two_point')) return false;
		if (circle) this.finish(circle, snap?.worldPos ?? world);
		else if (this._mode === 'two_tangent') {
			this.ctx.showToast('The selected lines are parallel');
			this.cancel();
		} else if (locked) {
			this.ctx.showToast('Diameter must be at least the distance between the first two points');
		} else {
			this.ctx.showToast('The three points must not be collinear');
			this.cancel();
		}
		return true;
	}

	override onMouseDown(e: ToolMouseEvent): void {
		this.lastPointer = e;
		if (this.finishAtPointer('click')) return;
		const { sketch } = this.ctx;
		const { snap, world } = e;
		if (this._mode === 'center_diameter') {
			this.start();
			this.concentricId = concentricTarget(this.ctx, snap)?.id;
			this.center = snap?.worldPos ?? world;
			if (!this.concentricId && snap?.type === 'point' && snap.id && sketch.points.has(snap.id)) {
				this.centerId = snap.id;
			} else {
				this.centerId = sketch.addPoint(this.center).id;
				if (!this.concentricId) this.ctx.applySnapConstraintIfNeeded?.(this.centerId, snap);
			}
			this.drawingStep = 1;
			this.openRadiusPopup(e.screen);
			this.notify();
			return;
		}

		if (this._mode === 'two_point' || this._mode === 'three_point') {
			this.start();
			this.points.push(snap?.worldPos ?? world);
			this.drawingStep++;
			if (this._mode === 'two_point' || this.drawingStep === 2) this.openRadiusPopup(e.screen);
			this.notify();
			return;
		}

		const target =
			this.ctx.highlightManager?.getHoveredTarget() ??
			findHoverTarget(this.ctx, e.screen, e.raw?.target as SVGElement, this.getHoverTargetOptions());
		if (!target || target.type !== 'line' || !sketch.lines.has(target.id) || this.lineIds.includes(target.id)) {
			return;
		}

		this.start();
		this.lineIds.push(target.id);
		this.markLine(target.id, true);
		this.drawingStep++;

		if (this._mode === 'two_tangent' && this.lineIds.length === 2) {
			this.openRadiusPopup(e.screen, 'Radius', 10);
		}

		if (this._mode === 'three_tangent' && this.lineIds.length === 3) {
			this.finishThreeTangent();
		} else {
			this.notify();
		}
	}

	override onMouseMove(e: ToolMouseEvent): void {
		if (!this.popup.isOpen()) return;
		this.lastPointer = e;
		if (!this.popup.isLocked('radius')) {
			const circle = this.resolveCircle(e.world, e.snap, true);
			if (circle) this.popup.updateValues({ radius: this._mode === 'two_tangent' ? circle.radius : 2 * circle.radius });
		}
		this.popup.updatePosition(e.screen);
	}

	private resolveCircle(world: Vec2, snap: SnapResult | null, preview = false): RadiusMatch | null {
		const locked = this.popup.isLocked('radius');
		if (this._mode === 'center_diameter') {
			const center = this.center!;
			const radius = this.getDiameter(2 * center.distanceTo(world)) / 2;
			const circle = { center, radius };
			return locked
				? circle
				: matchRadius(this.ctx, circle, r => (2 * r >= MIN_DIAMETER ? { center, radius: r } : null));
		}
		if (this._mode === 'two_tangent') {
			const atRadius = (radius: number) => {
				const center = this.twoLineCenter(radius, world);
				return center ? { center, radius } : null;
			};
			if (locked) return atRadius(this.popup.getNumericValue('radius', 10));
			const circle = this.getTwoTangentCircle(world);
			return circle && matchRadius(this.ctx, circle, atRadius);
		}

		const [a, b] = this.points;
		const cursor = snap?.worldPos ?? world;
		if (this._mode === 'two_point') {
			const atRadius = (radius: number) => ({
				center: new Vec2().midpoint(a, this.getDiameterEnd(a, cursor, 2 * radius)),
				radius,
			});
			const circle = atRadius(this.getDiameter(a.distanceTo(cursor)) / 2);
			return locked || (snap && snap.type !== 'grid')
				? circle
				: matchRadius(this.ctx, circle, r => (2 * r >= MIN_DIAMETER ? atRadius(r) : null));
		}
		if (locked) return this.getThreePointCircleForDiameter(this.getDiameter(0), cursor);
		const circle = getCircumcircle(a, b, cursor);
		if (!circle) return preview ? circlePreview(a, b, cursor) : null;
		if (snap && snap.type !== 'grid') return circle;
		return matchRadius(this.ctx, circle, r => this.getThreePointCircleForDiameter(2 * r, circle.center));
	}

	private getLine(lineId: string): TangentLine | null {
		const line = this.ctx.sketch.lines.get(lineId);
		if (!line) return null;

		const pointA = this.ctx.sketch.points.get(line.p1Id);
		const pointB = this.ctx.sketch.points.get(line.p2Id);
		if (!pointA || !pointB) return null;

		const dir = new Vec2().subVectors(pointB, pointA);
		const length = dir.length();
		if (length < 1e-9) return null;

		return {
			p: pointA.clone(),
			n: dir.clone().perpendicular().divideScalar(length),
		};
	}

	private markLine(id: string, active: boolean): void {
		for (const element of Array.from(this.ctx.svg.querySelectorAll(`[data-id="${id}"]`))) {
			element.classList.toggle('circle-tangent-selected', active);
		}
	}

	private finishThreeTangent(): void {
		const lines = this.lineIds.map(id => this.getLine(id));
		if (lines.some(line => !line)) {
			this.cancel();
			return;
		}

		const circle = this.solveThreeLines(lines as TangentLine[]);
		if (!circle) {
			this.ctx.showToast('The selected lines do not define a circle');
			this.cancel();
			return;
		}

		this.finish(circle);
	}

	private solveThreeLines(lines: TangentLine[]): CircleGeometry | null {
		return circleThreeTangent(lines);
	}

	private getThreePointCircleForDiameter(diameter: number, cursor: Vec2): CircleGeometry | null {
		return circleChord(this.points[0], this.points[1], cursor, diameter);
	}

	override renderPreview(ctx: ToolRenderContext): void {
		for (const id of this.lineIds) {
			const line = this.ctx.sketch.lines.get(id);
			const pointA = line && this.ctx.sketch.points.get(line.p1Id);
			const pointB = line && this.ctx.sketch.points.get(line.p2Id);
			if (!pointA || !pointB) continue;

			const screenA = ctx.viewport.worldToScreen(pointA);
			const screenB = ctx.viewport.worldToScreen(pointB);
			createSvgLine(
				screenA,
				screenB,
				{
					stroke: COLORS.selectedHover,
					'stroke-width': 3,
					'stroke-dasharray': '6 4',
					opacity: 0.95,
					'pointer-events': 'none',
				},
				ctx.targetGroup
			);
		}

		if (this._mode === 'center_diameter' && this.drawingStep === 0) {
			renderRoundSnap(ctx, 'concentric', concentricTarget(this.ctx, ctx.snap));
		} else if (this._mode === 'three_point' && this.drawingStep === 1) {
			this.drawPointMarker(ctx, this.points[0]);
		} else if (this._mode === 'three_tangent' && this.drawingStep === 2) {
			this.renderThreeTangentPreview(ctx);
		} else if (this.popup.isOpen()) {
			const circle = this.resolveCircle(ctx.cursorWorld, ctx.snap, true);
			if (this._mode === 'three_point') this.renderThreePointPreview(ctx, circle);
			else if (circle) {
				if (this._mode === 'center_diameter') this.renderCenterDiameterPreview(ctx, circle.radius);
				else if (this._mode === 'two_tangent') this.renderTwoTangentPreview(ctx, circle);
				else this.renderTwoPointPreview(ctx, circle);
			}
			renderRoundSnap(ctx, 'equal', circle?.equal);
		}
	}

	private renderCenterDiameterPreview(ctx: ToolRenderContext, radius: number): void {
		const cursor = ctx.cursorWorld;
		const dir = new Vec2().subVectors(cursor, this.center!);
		const length = dir.length() || 1;
		const edge = ctx.viewport.worldToScreen(this.center!.clone().addScaledVector(dir, radius / length));
		const centerScreen = ctx.viewport.worldToScreen(this.center!);
		const radiusPixels = radius * ctx.viewport.zoom;

		createSvgCircle(
			centerScreen,
			radiusPixels,
			applyDrawingLineStyle(getPreviewStrokeAttrs(ctx.isConstruction), getRoundCurveLineType(this.ctx.lineType)),
			ctx.targetGroup
		);
		createSvgLine(centerScreen.clone().multiplyScalar(2).sub(edge), edge, AUX_RAY_ATTRS, ctx.targetGroup);
	}

	private renderTwoTangentPreview(ctx: ToolRenderContext, circle: CircleGeometry): void {
		this.drawPreviewCircle(ctx, circle.center, circle.radius);
		const intersection = this.lineIntersection();
		if (!intersection) return;

		const b = new Vec2().subVectors(circle.center, intersection);
		const length = b.length() || 1;
		const dir = b
			.clone()
			.perpendicular()
			.multiplyScalar((circle.radius * 1) / length);
		const pointA = ctx.viewport.worldToScreen(new Vec2().subVectors(circle.center, dir));
		const pointB = ctx.viewport.worldToScreen(new Vec2().addVectors(circle.center, dir));
		createSvgLine(pointA, pointB, AUX_RAY_ATTRS, ctx.targetGroup);
	}

	private renderTwoPointPreview(ctx: ToolRenderContext, { center, radius }: CircleGeometry): void {
		const firstPoint = this.points[0];
		const secondPoint = center.clone().multiplyScalar(2).sub(firstPoint);
		const screenA = ctx.viewport.worldToScreen(firstPoint);
		const screenB = ctx.viewport.worldToScreen(secondPoint);

		this.drawPreviewCircle(ctx, center, radius);
		createSvgLine(screenA, screenB, AUX_RAY_ATTRS, ctx.targetGroup);
		this.drawPointMarker(ctx, firstPoint);
	}

	private renderThreePointPreview(ctx: ToolRenderContext, circle: CircleGeometry | null): void {
		if (circle) {
			this.drawPreviewCircle(ctx, circle.center, circle.radius);

			const firstPoint = ctx.viewport.worldToScreen(this.points[0]);
			const center = ctx.viewport.worldToScreen(circle.center);
			const dir = new Vec2().subVectors(firstPoint, center);
			const length = dir.length() || 1;
			const radiusPixels = circle.radius * ctx.viewport.zoom;

			createSvgLine(
				center.clone().addScaledVector(dir, -radiusPixels / length),
				center.clone().addScaledVector(dir, radiusPixels / length),
				AUX_RAY_ATTRS,
				ctx.targetGroup
			);
		}

		this.drawPointMarker(ctx, this.points[0]);
		this.drawPointMarker(ctx, this.points[1]);
	}

	private renderThreeTangentPreview(ctx: ToolRenderContext): void {
		const hover = this.ctx.highlightManager?.getHoveredTarget();
		if (!hover || hover.type !== 'line' || this.lineIds.includes(hover.id)) return;

		const lines = [...this.lineIds, hover.id].map(id => this.getLine(id));
		if (!lines.every(Boolean)) return;

		const circle = this.solveThreeLines(lines as TangentLine[]);
		if (circle) this.drawPreviewCircle(ctx, circle.center, circle.radius);
	}

	private drawPointMarker(ctx: ToolRenderContext, point: Vec2): void {
		const screen = ctx.viewport.worldToScreen(point);
		createSvgCircle(
			screen,
			4,
			{
				fill: COLORS.selectedHover,
				stroke: COLORS.background,
				'stroke-width': 1.5,
				'pointer-events': 'none',
			},
			ctx.targetGroup
		);
	}

	private drawPreviewCircle(ctx: ToolRenderContext, center: Vec2, radius: number): void {
		if (!Number.isFinite(radius) || radius <= 0) return;

		const screenCenter = ctx.viewport.worldToScreen(center);
		const screenEdge = ctx.viewport.worldToScreen(new Vec2(center.x + radius, center.y));
		const radiusPixels = screenCenter.distanceTo(screenEdge);
		createSvgCircle(
			screenCenter,
			radiusPixels,
			applyDrawingLineStyle(getPreviewStrokeAttrs(ctx.isConstruction), getRoundCurveLineType(this.ctx.lineType)),
			ctx.targetGroup
		);
	}

	private openRadiusPopup(screen: Vec2, label = 'Diameter', defaultValue = 20): void {
		this.popup.setFieldLabel('radius', label);
		this.popup.resetField('radius', defaultValue);
		this.popup.show(screen);
	}

	private lineIntersection(offsetA = 0, offsetB = 0): Vec2 | null {
		const a = this.getLine(this.lineIds[0]),
			b = this.getLine(this.lineIds[1]);
		return a && b ? lineIntersection(a, b, offsetA, offsetB) : null;
	}

	private getTwoTangentCircle(cursor: Vec2): CircleGeometry | null {
		const a = this.getLine(this.lineIds[0]),
			b = this.getLine(this.lineIds[1]);
		return a && b ? circleTwoTangent(a, b, cursor) : null;
	}

	private twoLineCenter(radius: number, cursor: Vec2): Vec2 | null {
		const a = this.getLine(this.lineIds[0]),
			b = this.getLine(this.lineIds[1]);
		return a && b ? (circleTwoTangent(a, b, cursor, radius)?.center ?? null) : null;
	}

	override cancel(): void {
		if (this.drawingStep > 0) this.ctx.sketch.rollbackTransaction();
		this.resetToolState();
		this.ctx?.renderer.clearPreviews();
		this.ctx?.requestRender();
	}

	private resetToolState(): void {
		for (const id of this.lineIds) this.markLine(id, false);
		this.popup.hide();
		this.drawingStep = 0;
		this.points = [];
		this.centerId = null;
		this.concentricId = undefined;
		this.lastPointer = undefined;
		this.center = null;
		this.lineIds = [];
	}
}
