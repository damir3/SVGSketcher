import { arcThreePoint, arcTangent, arcCenter, pointAtDistance, viewOrientation } from '../../../math/construction';
import { concentricTarget, matchRadius, renderRoundSnap, type RadiusMatch } from '../../roundSnap';
import { BaseTool } from '../base';
import type { AlignmentMode, ToolContext, ToolMouseEvent, ToolRenderContext } from '../types';
import { Vec2 } from '../../../math/vector';
import { renderArcPreviewVisual } from '../../previewHelpers';
import { getRoundCurveLineType } from '../../../model/lineTypes';
import { createSvgCircle, createSvgLine } from '../../svg';
import { AUX_RAY_ATTRS, GUIDE_OUTLINE_ATTRS, getPreviewStrokeAttrs } from '../../styles';
import { ToolPopup } from '../../../ui/tool-popup';
import type { SketchDocument } from '../../../model/sketch';
import type { SketchLine, SketchArc } from '../../../model/types';
import { VariationToolPanel } from '../../../ui/panels/tools';
import { dispatchToolModeChange } from '../modeChangeEvent';

const TWO_PI = 2 * Math.PI;

export type ArcMode = 'three_point' | 'center' | 'tangent';

/** Positions of a centerpoint arc's own points that put its end exactly on the snapped position. */
interface CenterArcFit {
	center: Vec2;
	start: Vec2;
	radius: number;
}

interface ConnectedCurveInfo {
	entity: SketchLine | SketchArc;
	tangentDir: Vec2; // Outward unit tangent in world coordinates
}

/**
 * Finds an existing line or arc connected to ptId and returns its unit tangent vector at ptId.
 */
export function findConnectedCurveForTangent(sketch: SketchDocument, ptId: string): ConnectedCurveInfo | null {
	// 1. Check lines
	for (const line of sketch.lines.values()) {
		if (line.isSplineHandle) continue;
		if (line.p1Id === ptId || line.p2Id === ptId) {
			const p1 = sketch.points.get(line.p1Id);
			const p2 = sketch.points.get(line.p2Id);
			if (!p1 || !p2) continue;
			const tangentDir = (line.p1Id === ptId ? new Vec2().subVectors(p1, p2) : new Vec2().subVectors(p2, p1))
				.clone()
				.normalizeOrNull(1e-6);
			if (!tangentDir) continue;
			return {
				entity: line,
				tangentDir,
			};
		}
	}

	// 2. Check arcs
	for (const arc of sketch.arcs.values()) {
		if (arc.startPointId === ptId || arc.endPointId === ptId) {
			const center = sketch.points.get(arc.centerId);
			const pt = sketch.points.get(ptId);
			if (!center || !pt) continue;
			const radial = new Vec2().subVectors(pt, center);
			const rLen = radial.length();
			if (rLen < 1e-6) continue;

			const isCW = !!arc.clockwise;
			const forwardTangent = isCW
				? radial
						.clone()
						.perpendicular()
						.multiplyScalar(-1 / rLen)
				: radial.clone().perpendicular().divideScalar(rLen);
			const tangentDir = arc.endPointId === ptId ? forwardTangent : forwardTangent.clone().negate();
			return {
				entity: arc,
				tangentDir,
			};
		}
	}

	return null;
}

export class ArcTool extends BaseTool {
	readonly id = 'arc' as const;
	readonly popup = new ToolPopup<'radius' | 'angle'>({
		className: 'arc-popup',
		fields: [
			{ id: 'radius', label: 'Radius', type: 'dimension', unit: 'mm', min: 0.1, lockable: true },
			{ id: 'angle', label: 'Angle', type: 'dimension', unit: '°', min: 0.1, max: 359.9, lockable: true },
		],
		onKeyDown: e => this.sidebarPanel?.handleKeyDown?.(e) || this.onKeyDown(e),
	});
	private lastPointer: ToolMouseEvent | null = null;

	private _mode: ArcMode = 'center';
	private drawingStep: 0 | 1 | 2 = 0;

	// --- 3-Point Arc State ---
	private startPointId: string | null = null;
	private startWorldPos: Vec2 | null = null;
	private arcPoint2Id: string | null = null;
	private arcPoint2WorldPos: Vec2 | null = null;

	// --- Centerpoint Arc State ---
	private concentricId?: string;
	private equalRadiusId?: string;
	private centerId: string | null = null;
	private centerWorldPos: Vec2 | null = null;
	private arcPoint1Id: string | null = null;
	private arcPoint1WorldPos: Vec2 | null = null;
	private arcCenterPrevAngle: number | null = null;
	private arcCenterTotalAngle = 0;
	// Points this tool added for the arc, as opposed to reused vertices.
	private ownPointIds = new Set<string>();

	// --- Tangent Arc State ---
	private tangentStartPointId: string | null = null;
	private tangentStartWorldPos: Vec2 | null = null;
	private tangentDir: Vec2 | null = null;
	private connectedEntityId: string | null = null;

	onModeChange?: (mode: ArcMode) => void;
	onStateChange?: () => void;

	constructor(initialMode: ArcMode = 'center') {
		super();
		this._mode = initialMode;

		this.sidebarPanel = new VariationToolPanel<ArcMode>({
			title: 'Arc Tool',
			description: 'Select arc creation method:',
			dataAttribute: 'data-arc-mode',
			cancelButtonId: 'btn-arc-cancel-icon',
			modes: [
				{
					id: 'center',
					label: 'Center',
					title: 'Centerpoint Arc (Alt+1)',
					iconName: 'arc_center',
				},
				{
					id: 'three_point',
					label: '3-Point',
					title: '3-Point Arc (Alt+2)',
					iconName: 'arc',
				},
				{
					id: 'tangent',
					label: 'Tangent',
					title: 'Tangent Arc (Alt+3)',
					iconName: 'arc_tangent',
				},
			],
			getCurrentMode: () => this.mode,
			onSelectMode: mode => this.setMode(mode),
			onCancel: () => this.ctx?.setTool('select'),
			getHint: () => this.getStepHint(),
			bindStateChange: cb => {
				this.onStateChange = cb;
			},
		});
		const update = (field: 'radius' | 'angle') => {
			if (this.mode === 'three_point' && this.popup.isLocked(field)) {
				this.popup.setLocked(field === 'radius' ? 'angle' : 'radius', false);
			}
			if (this.lastPointer) this.syncPopup(this.lastPointer);
			this.ctx.requestRender();
		};
		this.popup.onChange = update;
		this.popup.onLockChange = update;
		this.popup.onCancel = () => this.ctx.setTool('select');
	}

	getStepHint(): string {
		const mode = this._mode;
		const step = this.drawingStep;
		if (mode === 'three_point') {
			if (step === 0) return '1. Click to place start point';
			if (step === 1) return '2. Click to place end point';
			return '3. Click to set arc radius and bulge';
		} else if (mode === 'center') {
			if (step === 0) return '1. Click to place center point';
			if (step === 1) return '2. Click to place start point (sets radius)';
			return '3. Click to place end point (sets sweep angle)';
		} else {
			if (step === 0) return '1. Click an endpoint of an existing line or arc';
			return '2. Click to place tangent arc end point';
		}
	}

	get mode(): ArcMode {
		return this._mode;
	}

	get step(): number {
		return this.drawingStep;
	}

	setMode(newMode: ArcMode): void {
		if (this._mode === newMode) return;
		this.cancel();
		this._mode = newMode;
		dispatchToolModeChange('arc', newMode);
		this.onModeChange?.(newMode);
		this.onStateChange?.();
		this.ctx?.requestRender();
	}

	override activate(ctx: ToolContext): void {
		super.activate(ctx);
		this.popup.setSketch(ctx.sketch);
	}

	override onKeyDown(e: KeyboardEvent): boolean | void {
		if (!this.popup.isOpen() || !this.lastPointer) return;
		if (e.key === 'Enter') {
			e.preventDefault();
			e.stopPropagation();
			const pointer = this.lastPointer;
			const refresh = this.shouldSnap() === 'no-grid' && (!pointer.snap || pointer.snap.alignment);
			const snap = refresh && this.ctx.findSnap ? this.ctx.findSnap(pointer.screen, undefined, false) : pointer.snap;
			this.onMouseDown({
				...pointer,
				snap,
				effectiveWorld: snap?.worldPos ?? pointer.world,
				effectiveScreen: snap?.screenPos ?? pointer.screen,
			});
			return true;
		}
		if (e.key === 'Tab') {
			e.preventDefault();
			e.stopPropagation();
			this.popup.cycleFocus(e.shiftKey);
			return true;
		}
	}

	private openPopup(e: ToolMouseEvent): void {
		this.popup.resetField('radius', 0);
		this.popup.resetField('angle', 0);
		this.popup.setFieldReadOnly('radius', false);
		this.popup.setFieldVisible('angle', this.mode !== 'center');
		this.popup.show(e.client);
	}

	private syncPopup(e: ToolMouseEvent): void {
		if (!this.popup.isOpen()) return;
		const point = this.shouldSnap() !== false ? e.effectiveWorld : e.world;
		if (this.mode === 'center' && this.centerWorldPos) {
			if (this.drawingStep === 1) {
				this.popup.updateValueIfUnlocked('radius', this.getCenterStart(this.centerWorldPos, point, e.snap).radius);
			} else if (this.arcPoint1WorldPos) {
				const { sweep, radius } = this.getCenterEnd(point, this.shouldSnap() !== false ? e.snap : null);
				this.popup.updateValueIfUnlocked('radius', radius);
				this.popup.updateValueIfUnlocked('angle', (sweep * 180) / Math.PI);
			}
		} else {
			const geometry =
				this.mode === 'three_point' ? this.getThreePointGeometry(point) : this.getTangentGeometry(point, e.snap);
			this.popup.updateValueIfUnlocked('radius', geometry?.radius ?? 0);
			this.popup.updateValueIfUnlocked('angle', ((geometry?.sweepAngle ?? 0) * 180) / Math.PI);
		}
		this.popup.updatePosition(e.client);
	}

	getAlignmentMode(): AlignmentMode {
		if (this.mode === 'three_point') return this.drawingStep < 2;
		if (this.drawingStep === 0) return this.mode === 'center';
		if (this.drawingStep === 2) {
			if (this.popup.isLocked('angle')) return false;
			const center = this.centerWorldPos!;
			return { center, radius: center.distanceTo(this.arcPoint1WorldPos!) };
		}
		if (this.popup.isLocked('radius') || this.popup.isLocked('angle')) return false;
		// Check the free radius only when a guide would otherwise hide an Equal Radius snap.
		return cursor =>
			this.mode === 'center'
				? !this.getCenterStart(this.centerWorldPos!, cursor, null).equal
				: !this.getTangentGeometry(cursor, null)?.equal;
	}

	override shouldSnap(): boolean | 'no-grid' {
		if (this._mode === 'three_point') {
			return this.drawingStep < 2 ? 'no-grid' : false;
		}
		return this.drawingStep === 0 ? true : 'no-grid';
	}

	override onMouseDown(e: ToolMouseEvent): void {
		this.lastPointer = e;
		switch (this._mode) {
			case 'three_point':
				this.onMouseDownThreePoint(e);
				break;
			case 'center':
				this.onMouseDownCenter(e);
				break;
			case 'tangent':
				this.onMouseDownTangent(e);
				break;
		}
	}

	override onMouseMove(e: ToolMouseEvent): void {
		this.lastPointer = e;
		if (this._mode === 'center' && this.drawingStep === 2 && this.centerWorldPos && this.arcPoint1WorldPos) {
			const effectiveWorld = this.shouldSnap() !== false ? e.effectiveWorld : e.world;
			this.updateCenterArcAngle(effectiveWorld);
		}
		this.syncPopup(e);
	}

	override renderPreview(ctx: ToolRenderContext): void {
		switch (this._mode) {
			case 'three_point':
				this.renderPreviewThreePoint(ctx);
				break;
			case 'center':
				this.renderPreviewCenter(ctx);
				break;
			case 'tangent':
				this.renderPreviewTangent(ctx);
				break;
		}
	}

	override cancel(): void {
		if (this.drawingStep > 0) {
			this.ctx.sketch.rollbackTransaction();
			this.resetState();
			this.ctx.renderer.clearPreviews();
			this.ctx.requestRender();
		}
	}

	private resetState(): void {
		this.drawingStep = 0;
		this.popup.hide();
		this.lastPointer = null;

		// 3-point
		this.startPointId = null;
		this.startWorldPos = null;
		this.arcPoint2Id = null;
		this.arcPoint2WorldPos = null;

		// center
		this.centerId = null;
		this.concentricId = undefined;
		this.equalRadiusId = undefined;
		this.centerWorldPos = null;
		this.arcPoint1Id = null;
		this.arcPoint1WorldPos = null;
		this.arcCenterPrevAngle = null;
		this.arcCenterTotalAngle = 0;
		this.ownPointIds.clear();

		// tangent
		this.tangentStartPointId = null;
		this.tangentStartWorldPos = null;
		this.tangentDir = null;
		this.connectedEntityId = null;

		this.onStateChange?.();
	}

	// =========================================================================
	// 3-Point Arc Implementation
	// =========================================================================

	private onMouseDownThreePoint(e: ToolMouseEvent): void {
		const { sketch } = this.ctx;
		const snap = this.shouldSnap() !== false ? e.snap : null;
		const world = e.world;

		if (this.drawingStep === 0) {
			sketch.beginTransaction();
			const pt = this.acquirePoint(snap?.worldPos ?? world, snap);
			this.startPointId = pt.id;
			this.startWorldPos = pt.pos;
			this.drawingStep = 1;
			this.onStateChange?.();
			this.ctx.requestRender();
		} else if (this.drawingStep === 1) {
			const p1World = this.startWorldPos!;
			const effectiveWorld = snap ? snap.worldPos : world;
			if (p1World.distanceTo(effectiveWorld) < 2) {
				return;
			}

			const pt = this.acquirePoint(effectiveWorld, snap, true, this.startPointId);
			this.arcPoint2Id = pt.id;
			this.arcPoint2WorldPos = pt.pos;
			this.drawingStep = 2;
			this.openPopup(e);
			this.onStateChange?.();
			this.ctx.requestRender();
		} else if (this.drawingStep === 2) {
			const geometry = this.getThreePointGeometry(world);
			if (!geometry) {
				this.ctx.showToast('Cannot form an arc with this radius or angle');
				return;
			}

			const center = sketch.addPoint(geometry.center);
			const arc = sketch.addArc(
				center.id,
				this.startPointId!,
				this.arcPoint2Id!,
				geometry.radius,
				geometry.clockwise,
				getRoundCurveLineType(this.ctx.lineType)
			);
			this.finalizeArcCommit(arc, '3-point arc created', geometry.equal?.id);
		}
	}

	private getThreePointGeometry(cursor: Vec2): RadiusMatch<NonNullable<ReturnType<typeof arcThreePoint>>> | null {
		const start = this.startWorldPos,
			end = this.arcPoint2WorldPos;
		if (!start || !end) return null;
		const orientation = viewOrientation(this.ctx.viewport);
		const radius = this.popup.isLocked('radius')
			? this.popup.getNumericValue('radius', start.distanceTo(end) / 2)
			: undefined;
		const angle = this.popup.isLocked('angle') ? (this.popup.getNumericValue('angle', 90) * Math.PI) / 180 : undefined;
		const build = (r?: number) => arcThreePoint(start, end, cursor, { radius: r, angle }, orientation);
		const geometry = build(radius);
		return geometry && radius === undefined && angle === undefined ? matchRadius(this.ctx, geometry, build) : geometry;
	}

	private renderPreviewThreePoint(ctx: ToolRenderContext): void {
		const start = this.startWorldPos;
		if (!start) return;
		const { viewport, targetGroup, isConstruction } = ctx;
		const cursor = this.shouldSnap() !== false && ctx.snap ? ctx.snap.worldPos : ctx.cursorWorld;
		const end = this.arcPoint2WorldPos ?? cursor;
		const geometry = this.getThreePointGeometry(cursor);
		const s1 = viewport.worldToScreen(start);
		const s2 = viewport.worldToScreen(end);
		if (!geometry) {
			createSvgLine(s1, s2, getPreviewStrokeAttrs(isConstruction, false, true), targetGroup);
			return;
		}
		renderArcPreviewVisual(
			targetGroup,
			viewport.worldToScreen(geometry.center),
			s1,
			s2,
			geometry.radius * viewport.zoom,
			geometry.clockwise,
			getRoundCurveLineType(this.ctx.lineType)
		);
		renderRoundSnap(ctx, 'equal', geometry.equal);
	}

	// =========================================================================
	// Centerpoint Arc Implementation
	// =========================================================================

	private onMouseDownCenter(e: ToolMouseEvent): void {
		const { sketch } = this.ctx;
		const snap = this.shouldSnap() !== false ? e.snap : null;
		const world = e.world;

		if (this.drawingStep === 0) {
			sketch.beginTransaction();
			this.concentricId = concentricTarget(this.ctx, snap)?.id;
			const pt = this.acquirePoint(snap?.worldPos ?? world, snap, !this.concentricId);
			this.centerId = pt.id;
			this.centerWorldPos = pt.pos;
			this.drawingStep = 1;
			this.openPopup(e);
			this.onStateChange?.();
			this.ctx.requestRender();
		} else if (this.drawingStep === 1) {
			const center = this.centerWorldPos!;
			const cursor = snap?.worldPos ?? world;
			const locked = this.popup.isLocked('radius');
			if (!locked && center.distanceTo(cursor) < 2) return;

			const { start, equal } = this.getCenterStart(center, cursor, snap);
			this.equalRadiusId = equal?.id;
			const startId = this.acquirePoint(start, snap, !locked, this.centerId).id;
			this.arcPoint1Id = startId;
			this.arcPoint1WorldPos = start;
			this.arcCenterPrevAngle = this.ctx.viewport
				.worldToScreen(center)
				.angleToPoint(this.ctx.viewport.worldToScreen(start));
			this.arcCenterTotalAngle = 0;
			this.drawingStep = 2;
			this.popup.updateValueIfUnlocked('radius', center.distanceTo(start));
			this.popup.setFieldReadOnly('radius', true);
			this.popup.setFieldVisible('angle', true);
			this.popup.updatePosition(e.client);
			this.popup.focus('angle');
			this.onStateChange?.();
			this.ctx.requestRender();
		} else if (this.drawingStep === 2) {
			const cursor = snap?.worldPos ?? world;
			this.updateCenterArcAngle(cursor);
			const { center, start, end, radius, clockwise, sweep } = this.getCenterEnd(cursor, snap);
			if (sweep < 1e-6) return;
			// Attach the end only where the arc really passes, so that solving does not move other geometry.
			const useSnap = !this.popup.isLocked('angle') && end.distanceTo(cursor) < 1e-6;
			// A vertex takes precedence over a radius that was only matched to another curve.
			if (Math.abs(radius - this.centerWorldPos!.distanceTo(this.arcPoint1WorldPos!)) > 1e-6) {
				this.equalRadiusId = undefined;
			}
			if (this.ownPointIds.has(this.centerId!)) sketch.points.get(this.centerId!)!.copy(center);
			if (this.ownPointIds.has(this.arcPoint1Id!)) sketch.points.get(this.arcPoint1Id!)!.copy(start);

			const endId = this.acquirePoint(end, snap, useSnap, this.centerId, this.arcPoint1Id).id;
			const arc = sketch.addArc(
				this.centerId!,
				this.arcPoint1Id!,
				endId,
				radius,
				clockwise,
				getRoundCurveLineType(this.ctx.lineType)
			);
			this.finalizeArcCommit(arc, 'Centerpoint arc created', this.equalRadiusId);
		}
	}

	private getCenterStart(
		center: Vec2,
		cursor: Vec2,
		snap: ToolMouseEvent['snap']
	): RadiusMatch<{ center: Vec2; radius: number; start: Vec2 }> {
		const atRadius = (radius: number) => ({ center, radius, start: pointAtDistance(center, cursor, radius) });
		if (this.popup.isLocked('radius')) return atRadius(this.popup.getNumericValue('radius', 0.1));
		const geometry = { center, radius: center.distanceTo(cursor), start: cursor };
		if (snap || geometry.radius < 2) return geometry;
		return matchRadius(this.ctx, geometry, r => (r >= 2 ? atRadius(r) : null));
	}

	private getCenterEnd(cursor: Vec2, snap: ToolMouseEvent['snap']) {
		const fit = this.fitCenterArc(snap);
		const center = fit?.center ?? this.centerWorldPos!;
		const start = fit?.start ?? this.arcPoint1WorldPos!;
		const geometry = arcCenter(
			center,
			start,
			cursor,
			this.arcCenterTotalAngle,
			this.popup.isLocked('angle') ? (this.popup.getNumericValue('angle', 90) * Math.PI) / 180 : undefined,
			viewOrientation(this.ctx.viewport)
		);
		return { ...geometry, center, start, end: fit && snap ? snap.worldPos.clone() : geometry.end };
	}

	/**
	 * Adjusts the new arc so that it ends at the snapped position without moving existing geometry. A radius that
	 * was not entered follows the snap, an entered one is kept by moving the center. Returns null if the arc
	 * cannot reach the position with the points that are still free.
	 */
	private fitCenterArc(snap: ToolMouseEvent['snap']): CenterArcFit | null {
		if (!snap?.id || this.popup.isLocked('angle')) return null;
		const center = this.centerWorldPos!;
		const start = this.arcPoint1WorldPos!;
		const end = snap.worldPos;
		const radius = center.distanceTo(start);
		const endRadius = center.distanceTo(end);
		if (Math.abs(endRadius - radius) < 1e-6) return { center, start, radius };
		const radiusEntered = this.popup.isLocked('radius');
		// A curve can be met at many places, which is no reason to give up the radius.
		const isVertex = snap.type === 'point' || Boolean(snap.feature);
		if (!isVertex && (radiusEntered || this.equalRadiusId)) return null;

		if (!radiusEntered && endRadius > 1e-3) {
			const moved = pointAtDistance(center, start, endRadius);
			if (this.canMoveOwnPoint(this.arcPoint1Id!, moved)) return { center, start: moved, radius: endRadius };
		}

		if (this.concentricId) return null;
		const moved = this.centersThrough(start, end, center, radiusEntered ? radius : undefined).find(position =>
			this.canMoveOwnPoint(this.centerId!, position)
		);
		return moved ? { center: moved, start, radius: moved.distanceTo(start) } : null;
	}

	/** Centers at equal distances from both ends, preferably the one closest to where the center was placed. */
	private centersThrough(start: Vec2, end: Vec2, center: Vec2, radius?: number): Vec2[] {
		const chord = new Vec2().subVectors(end, start);
		const length = chord.length();
		if (length < 1e-6) return [];
		const middle = start.clone().lerp(end, 0.5);
		const normal = new Vec2(-chord.y / length, chord.x / length);
		const toCenter = new Vec2().subVectors(center, middle);
		const closest = toCenter.dot(normal);
		const offsets = [closest];
		if (radius !== undefined) {
			const square = radius * radius - (length * length) / 4;
			if (square < -1e-9) return [];
			offsets[0] = Math.sqrt(Math.max(0, square)) * (closest < 0 ? -1 : 1);
		} else {
			// A center aligned with another point can still slide along the guide.
			if (Math.abs(normal.x) > 1e-3) offsets.push(toCenter.x / normal.x);
			if (Math.abs(normal.y) > 1e-3) offsets.push(toCenter.y / normal.y);
		}
		return offsets.map(offset => middle.clone().add(normal.clone().multiplyScalar(offset)));
	}

	/** Whether the point belongs to the arc being drawn and its constraints still hold at the new position. */
	private canMoveOwnPoint(id: string, position: Vec2): boolean {
		if (!this.ownPointIds.has(id)) return false;
		const { sketch } = this.ctx;
		const constraints = [...sketch.constraints.values()].filter(c => c.entityIds.includes(id));
		if (!constraints.length) return true;
		const values = new Map(sketch.paramManager.getCurrentValues());
		values.set(`${id}.x`, position.x).set(`${id}.y`, position.y);
		return constraints.every(c => c.evaluate(values).every(residual => Math.abs(residual) < 1e-6));
	}

	private updateCenterArcAngle(effectiveWorld: Vec2): void {
		const centerWorld = this.centerWorldPos!;
		const startWorld = this.arcPoint1WorldPos!;

		const sCenter = this.ctx.viewport.worldToScreen(centerWorld);
		const sStart = this.ctx.viewport.worldToScreen(startWorld);
		const sCur = this.ctx.viewport.worldToScreen(effectiveWorld);

		const as = sCenter.angleToPoint(sStart);
		const acur = sCenter.angleToPoint(sCur);

		if (this.arcCenterPrevAngle === null) {
			this.arcCenterPrevAngle = as;
			this.arcCenterTotalAngle = 0;
		}

		let dAngle = acur - this.arcCenterPrevAngle;
		while (dAngle > Math.PI) dAngle -= TWO_PI;
		while (dAngle < -Math.PI) dAngle += TWO_PI;

		this.arcCenterTotalAngle += dAngle;
		this.arcCenterPrevAngle = acur;
		this.arcCenterTotalAngle = this.arcCenterTotalAngle % TWO_PI;
	}

	private renderPreviewCenter(ctx: ToolRenderContext): void {
		const center = this.centerWorldPos;
		if (!center) {
			renderRoundSnap(ctx, 'concentric', concentricTarget(this.ctx, ctx.snap));
			return;
		}
		const cursor = ctx.snap?.worldPos ?? ctx.cursorWorld;
		const { viewport, targetGroup } = ctx;
		const sc = viewport.worldToScreen(center);
		if (this.drawingStep === 1) {
			const { start, equal } = this.getCenterStart(center, cursor, ctx.snap);
			const ss = viewport.worldToScreen(start);
			createSvgCircle(sc, sc.distanceTo(ss), GUIDE_OUTLINE_ATTRS, targetGroup);
			createSvgLine(sc, ss, AUX_RAY_ATTRS, targetGroup);
			renderRoundSnap(ctx, 'equal', equal, ss);
		} else if (this.arcPoint1WorldPos) {
			const { center: arcCenterPos, start, end, radius, clockwise } = this.getCenterEnd(cursor, ctx.snap);
			renderArcPreviewVisual(
				targetGroup,
				viewport.worldToScreen(arcCenterPos),
				viewport.worldToScreen(start),
				viewport.worldToScreen(end),
				radius * viewport.zoom,
				clockwise,
				getRoundCurveLineType(this.ctx.lineType)
			);
		}
	}

	// =========================================================================
	// Tangent Arc Implementation
	// =========================================================================

	private onMouseDownTangent(e: ToolMouseEvent): void {
		const { sketch } = this.ctx;
		const snap = this.shouldSnap() !== false ? e.snap : null;
		const world = e.world;
		const screen = e.screen;

		if (this.drawingStep === 0) {
			// Find existing point under cursor
			let ptId: string | null = null;
			let ptPos: Vec2 | null = null;

			if (snap && !snap.reference && snap.type === 'point' && snap.id) {
				ptId = snap.id;
				ptPos = snap.worldPos;
			} else {
				const nearPt = this.ctx.findPointNear(screen);
				if (nearPt) {
					ptId = nearPt.id;
					ptPos = nearPt.clone();
				}
			}

			if (!ptId || !ptPos) {
				this.ctx.showToast('Click an endpoint of an existing line or arc');
				return;
			}

			const curveInfo = findConnectedCurveForTangent(sketch, ptId);
			if (!curveInfo) {
				this.ctx.showToast('Selected point is not an endpoint of any line or arc');
				return;
			}

			sketch.beginTransaction();
			this.tangentStartPointId = ptId;
			this.tangentStartWorldPos = ptPos;
			this.tangentDir = curveInfo.tangentDir;
			this.connectedEntityId = curveInfo.entity.id;
			this.drawingStep = 1;
			this.openPopup(e);
			this.onStateChange?.();
			this.ctx.requestRender();
		} else if (this.drawingStep === 1) {
			const geom = this.getTangentGeometry(snap?.worldPos ?? world, snap);
			if (!geom) {
				return;
			}

			const useSnap = !this.popup.isLocked('radius') && !this.popup.isLocked('angle');
			const endPointId = this.acquirePoint(geom.end, snap, useSnap, this.tangentStartPointId).id;

			const centerPt = sketch.addPoint(geom.center);
			const arc = sketch.addArc(
				centerPt.id,
				this.tangentStartPointId!,
				endPointId,
				geom.radius,
				geom.clockwise,
				getRoundCurveLineType(this.ctx.lineType)
			);

			// Automatically add tangent constraint between the connected curve and the new arc
			if (this.connectedEntityId) {
				const connectedId = this.connectedEntityId;
				sketch.inferConstraints(() => sketch.addTangentConstraint(connectedId, arc.id));
			}

			this.finalizeArcCommit(arc, 'Tangent arc created', geom.equal?.id);
		}
	}

	private getTangentGeometry(cursor: Vec2, snap: ToolMouseEvent['snap']) {
		const start = this.tangentStartWorldPos,
			tangent = this.tangentDir;
		if (!start || !tangent) return null;
		const orientation = viewOrientation(this.ctx.viewport);
		const radius = this.popup.isLocked('radius') ? this.popup.getNumericValue('radius', 1) : undefined;
		const angle = this.popup.isLocked('angle') ? (this.popup.getNumericValue('angle', 90) * Math.PI) / 180 : undefined;
		const build = (r?: number) => arcTangent(start, cursor, tangent, { radius: r, angle }, orientation);
		const base = build(radius);
		if (!base) return null;
		const geometry: RadiusMatch<typeof base> =
			!snap && radius === undefined && angle === undefined ? matchRadius(this.ctx, base, build) : base;
		const vp = this.ctx.viewport;
		return {
			...geometry,
			sCenter: vp.worldToScreen(geometry.center),
			s1: vp.worldToScreen(start),
			s2: vp.worldToScreen(geometry.end),
		};
	}

	private renderPreviewTangent(ctx: ToolRenderContext): void {
		const start = this.tangentStartWorldPos;
		if (!start) return;
		const cursor = ctx.snap?.worldPos ?? ctx.cursorWorld;
		const geometry = this.getTangentGeometry(cursor, ctx.snap);
		if (geometry) {
			renderArcPreviewVisual(
				ctx.targetGroup,
				geometry.sCenter,
				geometry.s1,
				geometry.s2,
				geometry.radius * ctx.viewport.zoom,
				geometry.clockwise,
				getRoundCurveLineType(this.ctx.lineType)
			);
			renderRoundSnap(ctx, 'equal', geometry.equal, geometry.s2);
		} else {
			createSvgLine(
				ctx.viewport.worldToScreen(start),
				ctx.viewport.worldToScreen(cursor),
				getPreviewStrokeAttrs(ctx.isConstruction, false, true),
				ctx.targetGroup
			);
		}
	}

	private constrainDimensions(arc: SketchArc): void {
		const { sketch } = this.ctx;
		if (this.popup.isLocked('radius')) {
			const constraint = sketch.addRadiusConstraint(arc.id, arc.radius);
			const expression = this.popup.getExpression('radius');
			if (constraint) {
				if (expression) constraint.expression = expression;
				const cursor = this.lastPointer?.screen ?? this.ctx.viewport.worldToScreen(sketch.points.get(arc.endPointId)!);
				constraint.placeLabelInsideNear(cursor, sketch, this.ctx.viewport);
			}
		}
		if (this.popup.isLocked('angle')) {
			const center = sketch.points.get(arc.centerId)!;
			const start = sketch.points.get(arc.startPointId)!;
			const end = sketch.points.get(arc.endPointId)!;
			const angle = this.popup.getNumericValue('angle', 90);
			const sign =
				new Vec2().subVectors(start, center).cross(new Vec2().subVectors(end, center)) * (angle > 180 ? -1 : 1);
			const constraint = sketch.addArcAngleConstraint(arc.id, angle, arc.radius * 0.5, sign);
			const expression = this.popup.getExpression('angle');
			if (constraint && expression) constraint.expression = expression;
		}
	}

	private acquirePoint(
		fallbackPos: Vec2,
		snap: ToolMouseEvent['snap'],
		allowSnap = true,
		...excludeIds: Array<string | null>
	): { id: string; pos: Vec2 } {
		const { sketch } = this.ctx;
		if (allowSnap && snap?.type === 'point' && snap.id && !excludeIds.includes(snap.id) && sketch.points.has(snap.id)) {
			return { id: snap.id, pos: snap.worldPos };
		}
		const pt = sketch.addPoint(fallbackPos);
		this.ownPointIds.add(pt.id);
		if (allowSnap) this.ctx.applySnapConstraintIfNeeded?.(pt.id, snap);
		return { id: pt.id, pos: pt.clone() };
	}

	private finalizeArcCommit(arc: SketchArc, toastMessage: string, equalId?: string): void {
		const { sketch } = this.ctx;
		sketch.inferConstraints(() => {
			if (this.concentricId) sketch.addConcentricConstraint(this.concentricId, arc.id);
			if (equalId) sketch.addEqualRadiusConstraint(equalId, arc.id);
		});
		this.constrainDimensions(arc);
		this.ctx.sketch.commitTransaction();
		this.resetState();
		this.ctx.requestRender();
		this.ctx.showToast(toastMessage);
	}
}
