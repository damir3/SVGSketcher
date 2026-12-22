import { BaseTool } from '../base';
import type { SnapResult, ToolContext, ToolMouseEvent, ToolRenderContext } from '../types';
import { Vec2 } from '../../../math/vector';
import { getAxisAlignment } from '../../../model/axisAlignment';
import { isPointAttachedToCurve } from '../../../model/constraintLinks';
import { EqualLengthConstraint } from '../../../solver/constraints';
import { ToolPopup } from '../../../ui/tool-popup';
import { createSvgCircle, createSvgLine } from '../../svg';
import { highlightRoundCurve, renderAlignment, renderSnapMarker } from '../../snapPreview';
import { applyDrawingLineStyle, COLORS, getPreviewStrokeAttrs } from '../../styles';
import { findLineDirectionSnap, type LineDirectionSnap } from '../../lineDirectionSnap';
import { findLineGuides, type EqualLengthSnap, type LineSnap } from '../../lineGuideSnap';
import { findCommonTangent, tangentOrigins, type CommonTangentSnap, type TangentSnap } from '../../lineTangentSnap';
import { renderCuttingPlaneMarks } from '../../cuttingPlane';
import { isAutoConstraintEnabled } from '../../../settings/preferences';
import { VariationToolPanel } from '../../../ui/panels/tools';
import { dispatchToolModeChange } from '../modeChangeEvent';

export type LineMode = 'two_point' | 'midpoint';
type LineField = 'length' | 'angle';
type LinePointer = Pick<ToolMouseEvent, 'world' | 'snap' | 'client'>;
type LineGeometry = {
	start: Vec2;
	end: Vec2;
	length?: number;
	angle?: number;
	snap: LineSnap | null;
	inference: LineDirectionSnap | CommonTangentSnap | null;
	equal?: EqualLengthSnap;
};

export class LineTool extends BaseTool {
	readonly id = 'line' as const;
	readonly rendersSnapIndicator = true;
	private _mode: LineMode;
	onModeChange?: (mode: LineMode) => void;
	onStateChange?: () => void;

	constructor(initialMode: LineMode = 'two_point') {
		super();
		this._mode = initialMode;
	}

	get mode(): LineMode {
		return this._mode;
	}

	setMode(mode: LineMode): void {
		if (mode === this.mode) return;
		this.cancel();
		this._mode = mode;
		dispatchToolModeChange('line', mode);
		this.onModeChange?.(mode);
		this.onStateChange?.();
		this.ctx?.requestRender();
	}

	override readonly sidebarPanel = new VariationToolPanel<LineMode>({
		title: 'Line Tool',
		description: 'Select line creation method:',
		dataAttribute: 'data-line-mode',
		cancelButtonId: 'btn-line-cancel-icon',
		modes: [
			{ id: 'two_point', label: '2-Point', title: '2-Point Line (Alt+1)', iconName: 'line' },
			{ id: 'midpoint', label: 'Midpoint', title: 'Midpoint Line (Alt+2)', iconName: 'line_midpoint' },
		],
		getCurrentMode: () => this.mode,
		onSelectMode: mode => this.setMode(mode),
		onCancel: () => this.ctx?.setTool('select'),
		getHint: () => {
			if (this.start) return '2. Click to place endpoint';
			return this.mode === 'midpoint' ? '1. Click to place midpoint' : '1. Click to place start point';
		},
		bindStateChange: cb => {
			this.onStateChange = cb;
		},
	});

	readonly popup = new ToolPopup<LineField>({
		className: 'line-popup',
		fields: [
			{ id: 'length', label: 'Length', type: 'dimension', unit: 'mm', lockable: true, defaultValue: 0 },
			{ id: 'angle', label: 'Angle', type: 'dimension', unit: '°', lockable: true, defaultValue: 0 },
		],
		onKeyDown: e => this.sidebarPanel.handleKeyDown(e) || this.onKeyDown(e),
	});

	// A new point picked on a round curve can slide to a common contact.
	// Keep its snap provisional until the second click. Existing points stay put.
	private start: string | SnapResult | null = null;
	private startOnTarget = false;
	private origins: ReturnType<typeof tangentOrigins> = [];
	// Equal constraints inferred while drawing the current chain of segments.
	private inferredEquals: string[] = [];
	private lastPointer: LinePointer | null = null;

	override activate(ctx: ToolContext): void {
		super.activate(ctx);
		this.popup.setSketch(ctx.sketch);
		const update = () => {
			this.updateMeasurements();
			ctx.requestRender();
		};
		this.popup.onChange = update;
		this.popup.onLockChange = update;
		this.popup.onCancel = () => ctx.setTool('select');
	}

	override onMouseDown(e: ToolMouseEvent): void {
		if (this.start) {
			if (this.finishSegment(e) && this.start) e.raw.preventDefault();
			return;
		}

		const { sketch } = this.ctx;
		const { world } = e;
		const snap = this.initialSnap(world, e.snap);
		sketch.beginTransaction();
		if (
			this.mode === 'two_point' &&
			snap?.type === 'circle' &&
			snap.id &&
			(!snap.feature || snap.feature.kind === 'quadrant')
		) {
			this.startSegment(snap, e.client, !!(snap.reference || snap.feature));
			return;
		}
		let startId: string;
		if (snap?.type === 'point' && snap.id && sketch.points.has(snap.id)) {
			startId = snap.id;
		} else {
			startId = sketch.addPoint(snap?.worldPos ?? world).id;
			this.ctx.applySnapConstraintIfNeeded?.(startId, snap);
		}
		this.startSegment(
			startId,
			e.client,
			!!(snap?.reference || snap?.feature || snap?.extensionFrom || snap?.alignment)
		);
	}

	override onMouseMove(e: ToolMouseEvent): void {
		if (!this.start) return;
		this.lastPointer = e;
		this.updateMeasurements();
		this.popup.updatePosition(e.client);
	}

	override onKeyDown(e: KeyboardEvent): boolean | void {
		if (e.key !== 'Enter' || !this.lastPointer) return;
		e.preventDefault();
		e.stopPropagation();
		// Snapping can be re-enabled while the pointer stays still.
		const pointer = this.lastPointer;
		const snap = pointer.snap ?? this.ctx.findSnap?.(this.ctx.viewport.worldToScreen(pointer.world)) ?? null;
		this.finishSegment({ ...pointer, snap });
		return true;
	}

	override renderPreview(ctx: ToolRenderContext): void {
		const start = this.getStartPoint();
		const geometry = start && this.getSegmentGeometry(start, ctx.cursorWorld, ctx.snap);
		const snap = geometry ? geometry.snap : this.initialSnap(ctx.cursorWorld, ctx.snap);
		if (snap && !snap.alignment)
			this.ctx.renderer.renderSnapIndicator(snap.screenPos, snap.feature?.kind ?? snap.type, false);
		if (snap?.extensionFrom && snap.id) {
			if (!geometry?.inference) this.highlightLine(ctx, snap.id);
			createSvgLine(
				ctx.viewport.worldToScreen(snap.extensionFrom),
				snap.screenPos,
				{
					stroke: COLORS.objectSnapStroke,
					'stroke-width': 1.5,
					'stroke-dasharray': '5 4',
					'pointer-events': 'none',
				},
				ctx.targetGroup
			);
		}
		if (!start || !geometry) {
			if (snap?.alignment) renderAlignment(ctx, snap);
			return;
		}
		const { end, inference } = geometry;
		const attrs = getPreviewStrokeAttrs(ctx.isConstruction, false, true);
		const s1 = ctx.viewport.worldToScreen(geometry.start);
		const s2 = ctx.viewport.worldToScreen(end);
		if (typeof this.start !== 'string') {
			createSvgCircle(s1, 3, { fill: attrs.stroke, 'pointer-events': 'none' }, ctx.targetGroup);
		}
		createSvgLine(s1, s2, applyDrawingLineStyle(attrs, this.ctx.lineType), ctx.targetGroup);
		if (this.ctx.lineType === 'cutting_plane') renderCuttingPlaneMarks(s1, s2, String(attrs.stroke), ctx.targetGroup);
		if (snap?.alignment) renderAlignment(ctx, snap);
		if (inference) this.renderDirection(ctx, inference, s1, s2);
		if (geometry.equal) {
			if (
				snap?.id !== geometry.equal.lineId &&
				(!inference || !('lineId' in inference) || inference.lineId !== geometry.equal.lineId)
			)
				this.highlightLine(ctx, geometry.equal.lineId);
			renderSnapMarker(ctx, 'equal', s2.clone().add(new Vec2(14, inference ? 14 : -14)));
		}
	}

	private highlightLine(ctx: ToolRenderContext, id: string): void {
		const segment = ctx.sketch.lines.get(id)?.toGeoCurve(ctx.sketch);
		if (!segment) return;
		createSvgLine(
			ctx.viewport.worldToScreen(segment.p1),
			ctx.viewport.worldToScreen(segment.p2),
			{ stroke: COLORS.objectSnapStroke, 'stroke-width': 3, opacity: 0.75, 'pointer-events': 'none' },
			ctx.targetGroup
		);
	}

	private renderDirection(
		ctx: ToolRenderContext,
		inference: LineDirectionSnap | CommonTangentSnap,
		start: Vec2,
		end: Vec2
	): void {
		const stroke = COLORS.objectSnapStroke;
		const highlightRound = (curve: TangentSnap['curve'], contact: Vec2) => {
			const center = highlightRoundCurve(ctx, curve);
			return contact.clone().sub(center).normalize().multiplyScalar(18);
		};
		if (inference.kind === 'commonTangent') {
			for (const [curve, contact] of [
				[inference.startCurve, start],
				[inference.endCurve, end],
			] as const) {
				const offset = highlightRound(curve, contact);
				createSvgCircle(
					contact,
					3,
					{ fill: COLORS.background, stroke, 'stroke-width': 1.5, 'pointer-events': 'none' },
					ctx.targetGroup
				);
				renderSnapMarker(ctx, 'tangent', contact.clone().add(offset));
			}
			return;
		}
		let offset: Vec2;
		if (inference.kind === 'tangent') {
			offset = highlightRound(inference.curve, inference.contact === 'start' ? start : end);
		} else {
			this.highlightLine(ctx, inference.lineId);
			offset = new Vec2(14, -14);
		}
		renderSnapMarker(ctx, inference.kind, end.clone().add(offset));
	}

	override cancel(): void {
		if (!this.start) return;
		this.ctx.sketch.rollbackTransaction();
		this.resetDrawing();
		this.ctx.requestRender();
	}

	private getStartPoint(): Vec2 | undefined {
		return typeof this.start === 'string' ? this.ctx.sketch.getPoint(this.start) : this.start?.worldPos;
	}

	private updateMeasurements(): void {
		const start = this.getStartPoint();
		if (!start || !this.lastPointer) return;
		const { start: from, end } = this.getSegmentGeometry(start, this.lastPointer.world, this.lastPointer.snap);
		this.popup.updateValueIfUnlocked('length', from.distanceTo(end));
		this.popup.updateValueIfUnlocked('angle', from.angleToPointDeg(end));
	}

	private initialSnap(world: Vec2, snap: SnapResult | null): LineSnap | null {
		if (this.ctx.isSnapModifierPressed) return null;
		snap = this.withoutDisabledSnap(snap);
		if (snap && snap.type !== 'grid' && !snap.alignment) return snap;
		return findLineGuides(this.ctx.sketch, this.ctx.viewport, world).extension ?? snap;
	}

	/** The pointer may still hold a grid or guide snap from before snapping was turned off. */
	private withoutDisabledSnap(snap: LineSnap | null): LineSnap | null {
		return this.ctx.isSnappingEnabled === false && (snap?.type === 'grid' || snap?.alignment) ? null : snap;
	}

	private getSegmentGeometry(start: Vec2, world: Vec2, snap: LineSnap | null): LineGeometry {
		snap = this.ctx.isSnapModifierPressed ? null : this.withoutDisabledSnap(snap);
		const length = this.popup.isLocked('length') ? this.popup.getNumericValue('length') : undefined;
		const angle = this.popup.isLocked('angle') ? this.popup.getNumericValue('angle') : undefined;
		// Snapping works from the first click to the cursor. Dimensions describe the whole line.
		const lengthScale = this.mode === 'midpoint' ? 2 : 1;
		const reach = length === undefined ? undefined : length / lengthScale;
		const canInfer = angle === undefined && !this.ctx.isSnapModifierPressed;
		// A guide must not mask a tangent, extension, direction or equal-length inference.
		const aligned = snap?.alignment && canInfer && length === undefined ? this.withoutOwnGuide(snap, world) : null;
		if (snap?.alignment) snap = null;
		if (canInfer && length === undefined && this.start && typeof this.start !== 'string' && snap) {
			const common = findCommonTangent(this.ctx.sketch, this.start, snap, world, this.ctx.viewport.zoom);
			if (common) return { start: common.start, end: common.end, length, angle, inference: common, snap: null };
		}
		const guides =
			!this.ctx.isSnapModifierPressed && length === undefined && (!snap || snap.type === 'grid')
				? findLineGuides(this.ctx.sketch, this.ctx.viewport, world, start, lengthScale)
				: undefined;
		if (guides?.extension && canInfer) snap = guides.extension;
		const inference = canInfer
			? findLineDirectionSnap(this.ctx.sketch, this.ctx.viewport, start, world, snap, reach, this.origins)
			: null;
		let end: Vec2;
		if (inference) {
			end = inference.end;
			if (snap?.type !== 'line' || inference.kind === 'tangent') snap = null;
		} else {
			if (guides?.equal && snap?.type === 'grid') snap = null;
			if (!snap && !guides?.equal) snap = aligned;
			end = this.resolveEnd(start, world, snap, reach, angle);
			if (snap && end.distanceTo(snap.worldPos) >= 1e-6) snap = null;
		}
		let equal = inference?.kind === 'tangent' ? undefined : guides?.equal;
		if (equal) {
			const direction = end.clone().sub(start).normalizeOrNull(1e-9);
			const axis = snap?.extensionFrom && end.clone().sub(snap.extensionFrom).normalize();
			// Rescaling may slide along an extension, but must never pull a point off it.
			if (direction && (!axis || Math.abs(direction.cross(axis)) < 1e-9)) {
				end = start.clone().addScaledVector(direction, equal.length / lengthScale);
			} else equal = undefined;
		}
		if (snap && snap.worldPos !== end)
			snap = { ...snap, worldPos: end, screenPos: this.ctx.viewport.worldToScreen(end) };
		const from = this.mode === 'midpoint' ? start.clone().multiplyScalar(2).sub(end) : start;
		return { start: from, end, length, angle, inference, snap, equal };
	}

	/** A guide from the start of the line itself would make it horizontal or vertical. */
	private withoutOwnGuide(snap: LineSnap, world: Vec2): LineSnap | null {
		if (isAutoConstraintEnabled('orientation')) return snap;
		const { x, y } = snap.alignment!;
		const alignment = { x: x === this.start ? undefined : x, y: y === this.start ? undefined : y };
		if (!alignment.x && !alignment.y) return null;
		const worldPos = new Vec2(alignment.x ? snap.worldPos.x : world.x, alignment.y ? snap.worldPos.y : world.y);
		return { ...snap, alignment, worldPos, screenPos: this.ctx.viewport.worldToScreen(worldPos) };
	}

	private resolveEnd(start: Vec2, world: Vec2, snap: SnapResult | null, length?: number, angle?: number) {
		const target = snap?.worldPos ?? world;
		if (angle !== undefined) {
			const radians = (angle * Math.PI) / 180;
			const direction = Vec2.fromPolar(1, radians);
			return start.clone().addScaledVector(direction, length ?? start.distanceTo(target));
		}

		const snapped = this.ctx.getAxisSnappedWorldPos?.(start, target, snap).pos ?? target;
		if (length === undefined) return snapped;
		const direction =
			new Vec2().subVectors(snapped, start).normalizeOrNull(1e-9) ??
			new Vec2().subVectors(world, start).normalizeOrNull(1e-9) ??
			new Vec2(1, 0);
		return start.clone().addScaledVector(direction, length);
	}

	private startSegment(point: string | SnapResult, client: Vec2, onTarget = false): void {
		this.start = point;
		this.startOnTarget = onTarget;
		this.lastPointer = { world: this.getStartPoint()!, snap: null, client };
		this.onStateChange?.();
		this.origins = this.mode === 'midpoint' ? [] : tangentOrigins(this.ctx.sketch, this.lastPointer.world);
		this.popup.resetField('length', 0);
		this.popup.resetField('angle', 0);
		if (this.popup.isOpen()) {
			this.popup.updatePosition(client);
			this.popup.focus('length');
		} else {
			this.popup.show(client);
		}
	}

	private finishSegment(pointer: LinePointer): boolean {
		const initial = this.getStartPoint();
		if (!initial || !this.start) return false;

		const { start, end, length, angle, inference, snap, equal } = this.getSegmentGeometry(
			initial,
			pointer.world,
			pointer.snap
		);
		if (length !== undefined && length <= 0) return false;
		if (start.distanceTo(end) < 1e-9) return false;

		const { sketch } = this.ctx;
		if (inference?.kind === 'commonTangent') {
			sketch.withDeferredSolve(() => {
				const a = sketch.addPoint(start);
				const b = sketch.addPoint(end);
				const line = sketch.addLine(a.id, b.id, this.ctx.lineType);
				for (const [point, curve] of [
					[a, inference.startCurve],
					[b, inference.endCurve],
				] as const) {
					sketch.addPointOnCircleConstraint(point.id, curve.id);
					sketch.addTangentConstraint(line.id, curve.id);
				}
			});
			sketch.commitTransaction();
			this.resetDrawing();
			this.ctx.requestRender();
			return true;
		}
		const anchorId = typeof this.start === 'string' ? this.start : sketch.addPoint(start).id;
		if (typeof this.start !== 'string') this.ctx.applySnapConstraintIfNeeded?.(anchorId, this.start);
		const startId = this.mode === 'midpoint' ? sketch.addPoint(start).id : anchorId;
		const hitAxis = snap?.type === 'line' && (snap.id === 'axis_x' || snap.id === 'axis_y');
		const hitPrimitive =
			snap?.type === 'point'
				? !!snap.reference ||
					(!!snap.id && snap.id !== 'origin' && snap.id !== startId && isPointAttachedToCurve(sketch, snap.id))
				: !!snap && !hitAxis && snap.type !== 'grid' && !snap.alignment;
		let endId: string;
		if (snap?.type === 'point' && snap.id && snap.id !== startId && sketch.points.has(snap.id)) {
			endId = snap.id;
		} else {
			endId = sketch.addPoint(end).id;
			this.ctx.applySnapConstraintIfNeeded?.(endId, snap);
		}

		const line = sketch.addLine(startId, endId, this.ctx.lineType);
		if (this.mode === 'midpoint') sketch.addMidpointConstraint(anchorId, line.id);
		if (angle !== undefined) {
			this.constrainAngle(line.id, angle);
		} else if (inference) {
			if (inference.kind === 'tangent') {
				const contact = inference.contact === 'start' ? startId : endId;
				const addTangent = () => {
					sketch.addPointOnCircleConstraint(contact, inference.curve.id);
					sketch.addTangentConstraint(line.id, inference.curve.id);
				};
				sketch.inferConstraints(() => sketch.withDeferredSolve(addTangent));
			} else if (inference.kind === 'parallel') {
				sketch.inferConstraints(() => sketch.addParallelConstraint(inference.lineId, line.id));
			} else sketch.inferConstraints(() => sketch.addPerpendicularConstraint(inference.lineId, line.id));
		} else if (!snap?.alignment && !snap?.extensionFrom && !this.ctx.isSnapModifierPressed) {
			// Inferring a near-axis direction must not move a snapped feature.
			const alreadyAligned = Math.abs(end.x - start.x) < 1e-9 || Math.abs(end.y - start.y) < 1e-9;
			if (alreadyAligned || (!this.startOnTarget && !snap?.reference && !snap?.feature && snap?.type !== 'point')) {
				this.ctx.applyAutoOrientationConstraint?.(startId, endId);
			}
		}
		if (equal) {
			const constraint = sketch.inferConstraints(() => sketch.addEqualLengthConstraint(equal.lineId, line.id));
			if (constraint) this.inferredEquals.push(constraint.id);
		}
		this.dropImpliedEquals();
		if (length !== undefined) {
			const constraint = sketch.addDistanceConstraint(startId, endId, length);
			const expression = this.popup.getExpression('length');
			if (constraint && expression) constraint.expression = expression;
		}
		sketch.commitTransaction();

		if (this.mode === 'midpoint' || hitPrimitive || (inference?.kind === 'tangent' && inference.contact === 'end')) {
			this.resetDrawing();
		} else {
			sketch.beginTransaction();
			this.startSegment(endId, pointer.client);
		}
		this.ctx.requestRender();
		return true;
	}

	/** Closing a rectangle with horizontal and vertical sides already makes its opposite sides equal. */
	private dropImpliedEquals(): void {
		if (!this.inferredEquals.length) return;
		const { sketch } = this.ctx;
		const alignment = getAxisAlignment(sketch);
		this.inferredEquals = this.inferredEquals.filter(id => {
			const equal = sketch.constraints.get(id);
			if (!(equal instanceof EqualLengthConstraint)) return false;
			if (!alignment.impliesEqualLength(equal)) return true;
			sketch.removeConstraint(id);
			return false;
		});
	}

	private constrainAngle(lineId: string, angle: number): void {
		// The angle dimension stores the magnitude and rotation direction separately.
		const turns = Math.round(angle / 360);
		const heading = angle - turns * 360;
		const sign = heading < 0 ? -1 : 1;
		const constraint = this.ctx.sketch.addAngleConstraint('axis_x', lineId, Math.abs(heading), undefined, 1, 1, sign);
		const expression = this.popup.getExpression('angle');
		if (!constraint || !expression) return;
		const wrapped = turns ? `(${expression}) - (${turns * 360})` : expression;
		constraint.expression = sign < 0 ? `-(${wrapped})` : wrapped;
	}

	private resetDrawing(): void {
		this.start = null;
		this.onStateChange?.();
		this.origins = [];
		this.inferredEquals = [];
		this.lastPointer = null;
		this.popup.hide();
		this.ctx.renderer.clearPreviews();
	}
}
