import { BaseTool } from '../base';
import { AABB } from '../../../math/aabb';
import { hitGizmoHandle } from '../../modifyPreviews';
import type { ToolMouseEvent } from '../types';
import { Vec2 } from '../../../math/vector';
import { ToolPopup, type ScreenBoundingBox } from '../../../ui/tool-popup';
import type { HoverTarget } from '../hoverTarget';
import {
	getConnectedPrimitivesForPoint,
	calculateFilletGeometry,
	findMaxFilletRadius,
	commitFilletsToSketch,
	createFilletCandidate,
	findFilletCandidateForPoint,
	getFilletOptions,
	type FilletCandidate,
	type FilletResult,
} from '../../../math/fillet';

export class FilletTool extends BaseTool {
	readonly id = 'fillet' as const;

	override hasUnfinishedWork(): boolean {
		return this.pendingFillets.length > 0 || this.filletFirstPrimitive !== null;
	}

	shouldExitOnUndo(): boolean {
		return true;
	}

	readonly popup: ToolPopup<'radius'>;
	filletRadius = 10.0;
	pendingFillets: FilletCandidate[] = [];
	activeFilletId: string | null = null;
	filletFirstPrimitive: { type: 'line' | 'arc' | 'spline'; id: string; clickPos: Vec2 } | null = null;
	filletGizmoDragState: {
		startMouseWorld: Vec2;
		startRadius: number;
		radiusPerWorldUnit: Vec2;
	} | null = null;

	constructor() {
		super();
		this.popup = new ToolPopup<'radius'>({
			className: 'fillet-popup',
			draggable: true,
			defaultOffset: new Vec2(150, 40),
			fields: [
				{
					id: 'radius',
					label: 'Radius',
					type: 'dimension',
					unit: 'mm',
					defaultValue: 10.0,
				},
			],
		});
		this.popup.onChange = () => {
			const radius = this.popup.getNumericValue('radius', 10);
			this.filletRadius = radius <= 0.01 ? 1 : radius;
			this.recalculatePendingFillets();
			const activePf = this.getActivePendingFillet();
			if (activePf && !activePf.result) {
				const maxR = this.findMaxRadiusForCandidate(activePf, radius);
				this.popup.setError(true, maxR !== null ? `Max: ${maxR.toFixed(1)} mm` : 'Radius too large');
			} else {
				this.popup.setError(false);
			}
			this.ctx.requestRender();
		};
		this.popup.onCommit = () => {
			const invalidPf = this.pendingFillets.find(pf => !pf.result);
			if (invalidPf) {
				const maxR = this.findMaxRadiusForCandidate(invalidPf, this.filletRadius);
				if (maxR !== null) {
					this.filletRadius = maxR;
					this.recalculatePendingFillets();
					this.popup.setValue('radius', maxR);
					this.popup.setError(false);
					if (this.commit()) {
						this.ctx.setTool('select');
						this.ctx.showToast(`Committed with maximum possible radius (${maxR.toFixed(1)} mm)`);
					}
				} else {
					this.ctx.showToast('Cannot commit: radius too large for corner');
				}
				return;
			}
			if (this.commit()) this.ctx.setTool('select');
		};
		this.popup.onCancel = () => {
			this.cancel();
		};
	}

	override activate(ctx: any): void {
		super.activate(ctx);
		this.popup.setSketch(this.ctx.sketch);
		this.ctx.sketch.clearSelection();
		if (this.filletRadius <= 0.1 || !isFinite(this.filletRadius)) {
			this.filletRadius = 10.0;
		}
	}

	override deactivate(): void {
		this.cancel();
		super.deactivate();
	}

	override getRenderOptions(): Record<string, unknown> {
		return {
			filletState: {
				pendingFillets: this.pendingFillets,
				activeFilletId: this.activeFilletId,
				selectedPrimitive1: this.filletFirstPrimitive,
			},
		};
	}

	override onMouseDown(e: ToolMouseEvent): void {
		const screen = e.screen;
		const world = e.world;

		// 1. Check for Fillet Gizmo handle dragging
		const gh = hitGizmoHandle(screen, [this.ctx.renderer.filletGizmoHandle]);
		if (gh) {
			const active = this.getActivePendingFillet();
			const inward = gh.worldBisectorDir.clone().negate();
			const travelPerRadius =
				active?.result && active.primitive1.type === 'line' && active.primitive2.type === 'line'
					? new Vec2().subVectors(gh.worldMidArc, active.result.cornerVertex).dot(inward) / gh.radius
					: 1;
			const gain = travelPerRadius > 1e-6 ? 1 / travelPerRadius : 1;
			this.filletGizmoDragState = {
				startMouseWorld: world,
				startRadius: gh.radius,
				radiusPerWorldUnit: inward.clone().multiplyScalar(gain),
			};
			this.ctx.setCursor('grabbing');
			e.raw.preventDefault();
			e.raw.stopPropagation();
			return;
		}

		// 2. Point or primitive selection
		if (!this.filletFirstPrimitive) {
			const nearPt = this.ctx.findPointNear(screen);
			if (nearPt) {
				const conn = getConnectedPrimitivesForPoint(this.ctx.sketch, nearPt.id);
				if (conn.valid) {
					this.addFilletForPoint(nearPt.id);
					return;
				}
			}

			const hitPrim = this.findFilletPrimitiveNearScreen(screen);
			if (hitPrim) {
				this.filletFirstPrimitive = {
					type: hitPrim.type,
					id: hitPrim.id,
					clickPos: world,
				};
				this.ctx.requestRender();
				return;
			}
		} else {
			const hitPrim = this.findFilletPrimitiveNearScreen(screen);
			if (hitPrim) {
				if (hitPrim.id === this.filletFirstPrimitive.id) {
					this.filletFirstPrimitive = null;
					this.ctx.requestRender();
					return;
				} else {
					this.addFilletForPrimitives(
						this.filletFirstPrimitive,
						{ type: hitPrim.type, id: hitPrim.id },
						this.filletFirstPrimitive.clickPos,
						world
					);
					this.filletFirstPrimitive = null;
					return;
				}
			}
		}
	}

	getGizmoBoundingBox(): ScreenBoundingBox | null {
		if (!this.ctx || this.pendingFillets.length === 0) return null;

		const activePf = this.getActivePendingFillet();
		if (!activePf) return null;

		const pts: Vec2[] = [];

		if (activePf.result) {
			pts.push(this.ctx.viewport.worldToScreen(activePf.result.midArc));
			pts.push(this.ctx.viewport.worldToScreen(activePf.result.center));
		}
		if (activePf.vertexPointId) {
			const pt = this.ctx.sketch.points.get(activePf.vertexPointId);
			if (pt) pts.push(this.ctx.viewport.worldToScreen(pt));
		}
		if (activePf.clickPos1) {
			pts.push(this.ctx.viewport.worldToScreen(activePf.clickPos1));
		}
		if (this.ctx.renderer?.filletGizmoHandle) {
			const gh = this.ctx.renderer.filletGizmoHandle;
			pts.push(new Vec2(gh.screenX - 16, gh.screenY - 16));
			pts.push(new Vec2(gh.screenX + 16, gh.screenY + 16));
		}

		if (pts.length === 0) return null;

		return AABB.fromPoints(pts);
	}

	updatePopupPosition(): void {
		if (this.popup.isOpen() && this.pendingFillets.length > 0) {
			const bbox = this.getGizmoBoundingBox();
			if (bbox) {
				this.popup.updatePosition(bbox);
			}
		}
	}

	override onMouseMove(e: ToolMouseEvent): void {
		const screen = e.screen;
		const world = e.world;

		// Gizmo drag handling
		if (this.filletGizmoDragState) {
			const { startMouseWorld, startRadius, radiusPerWorldUnit } = this.filletGizmoDragState;
			const delta = new Vec2().subVectors(world, startMouseWorld).dot(radiusPerWorldUnit);
			const newRadius = Math.max(0.5, startRadius + delta);
			if (Math.abs(newRadius - this.filletRadius) > 1e-4) {
				const oldRadius = this.filletRadius;
				this.filletRadius = newRadius;
				this.recalculatePendingFillets();
				const activePf = this.getActivePendingFillet();
				if (activePf && !activePf.result && newRadius > oldRadius) {
					this.filletRadius = oldRadius;
					this.recalculatePendingFillets();
				}
				this.popup.setValue('radius', this.filletRadius);
				this.ctx.requestRender();
			}
			return;
		}

		// Update cursor: crosshair in selection mode, default in other cases (grab/grabbing on gizmos)
		const isOverGizmo = hitGizmoHandle(screen, [this.ctx.renderer.filletGizmoHandle]) !== null;

		if (isOverGizmo) {
			this.ctx.setCursor('grab');
		} else if (this.pendingFillets.length === 0 || this.filletFirstPrimitive) {
			this.ctx.setCursor('crosshair');
		} else {
			this.ctx.setCursor('default');
		}

		this.updatePopupPosition();
	}

	override onMouseUp(_e: ToolMouseEvent): void {
		if (this.filletGizmoDragState) {
			this.filletGizmoDragState = null;
			this.ctx.setCursor('default');
			this.ctx.requestRender();
		}
	}

	override onKeyDown(e: KeyboardEvent): boolean | void {
		if (e.key === 'Tab') {
			if (this.popup.isOpen()) {
				e.preventDefault();
				this.popup.focus();
				return true;
			}
		} else if (e.key === 'Enter' && this.pendingFillets.length > 0) {
			e.preventDefault();
			this.popup.onCommit?.();
			return true;
		}
	}

	override commit(): boolean {
		if (!this.pendingFillets.some(pf => pf.result)) return false;
		const results = commitFilletsToSketch(this.ctx.sketch, this.pendingFillets, this.popup.getExpression('radius'));
		if (!results) {
			this.ctx.showToast('Cannot apply these fillets to the shared curve');
			return false;
		}

		this.ctx.showToast(`Created ${this.pendingFillets.length} fillet${this.pendingFillets.length > 1 ? 's' : ''}`);
		this.cancel();
		return true;
	}

	override cancel(): void {
		this.ctx?.highlightManager?.clear();
		if (this.filletFirstPrimitive !== null) {
			this.filletFirstPrimitive = null;
			this.ctx.requestRender();
			return;
		}
		if (this.pendingFillets.some(pf => !pf.result)) {
			this.filletRadius = 10.0;
		}
		this.pendingFillets = [];
		this.activeFilletId = null;
		this.filletGizmoDragState = null;
		this.popup.hide();
		this.ctx.renderer.clearPreviews();
		this.ctx?.setCursor(this.defaultCursor);
		this.ctx.requestRender();
	}

	override isHighlightEnabled(): boolean {
		return this.pendingFillets.length === 0 && !this.filletGizmoDragState;
	}

	override canHighlight(target: HoverTarget): boolean {
		if (this.pendingFillets.length > 0 || this.filletGizmoDragState) return false;
		if (target.type === 'point') {
			if (this.filletFirstPrimitive) return false;
			const conn = getConnectedPrimitivesForPoint(this.ctx.sketch, target.id);
			return conn.valid;
		}
		if (target.type === 'line' || target.type === 'arc' || target.type === 'spline') {
			if (target.type === 'line') {
				const line = this.ctx.sketch.lines.get(target.id);
				if (line?.isSplineHandle) return false;
			}
			return true;
		}
		return false;
	}

	private findFilletPrimitiveNearScreen(screen: Vec2): { type: 'line' | 'arc' | 'spline'; id: string } | null {
		const line = this.ctx.findLineNear(screen);
		if (line && !line.isSplineHandle) {
			return { type: 'line', id: line.id };
		}
		const arc = this.ctx.findArcNear(screen);
		if (arc) {
			return { type: 'arc', id: arc.id };
		}
		const spline = this.ctx.findSplineNear(screen);
		if (spline) {
			return { type: 'spline', id: spline.id };
		}
		return null;
	}

	private getActivePendingFillet(): FilletCandidate | undefined {
		return this.pendingFillets.find(pf => pf.id === this.activeFilletId) ?? this.pendingFillets.at(-1);
	}

	private findMaxRadiusForCandidate(pf: FilletCandidate, initialMax: number): number | null {
		const c1 = this.ctx.toGeoCurve(pf.primitive1.type, pf.primitive1.id);
		const c2 = this.ctx.toGeoCurve(pf.primitive2.type, pf.primitive2.id);
		return c1 && c2 ? findMaxFilletRadius(c1, c2, getFilletOptions(this.ctx.sketch, pf), initialMax, 0.1) : null;
	}

	private removePendingFilletAt(existingIdx: number): boolean {
		if (existingIdx === -1) return false;
		this.pendingFillets.splice(existingIdx, 1);
		if (this.pendingFillets.length === 0) {
			this.popup.hide();
			this.activeFilletId = null;
			this.ctx.setCursor(this.defaultCursor);
		} else {
			this.activeFilletId = this.pendingFillets[this.pendingFillets.length - 1].id;
		}
		this.ctx.requestRender();
		return true;
	}

	private commitPendingCandidate(candidate: FilletCandidate, fallbackWorldPos: Vec2): void {
		const c1 = this.ctx.toGeoCurve(candidate.primitive1.type, candidate.primitive1.id);
		const c2 = this.ctx.toGeoCurve(candidate.primitive2.type, candidate.primitive2.id);
		let candidateResult: FilletResult | null = null;
		if (c1 && c2) {
			const filletOpts = getFilletOptions(this.ctx.sketch, candidate);
			candidateResult = calculateFilletGeometry(c1, c2, this.filletRadius, filletOpts);
			if (!candidateResult) {
				const maxR = findMaxFilletRadius(c1, c2, filletOpts, Math.max(100, this.filletRadius), 0.1);
				if (maxR === null) {
					this.ctx.showToast('Cannot fillet this corner (curves are parallel or collinear)');
					return;
				}
				this.filletRadius = Math.min(this.filletRadius, maxR);
				candidateResult = calculateFilletGeometry(c1, c2, this.filletRadius, filletOpts);
				this.ctx.showToast(`Radius adjusted to ${this.filletRadius.toFixed(1)} mm for this corner`);
			}
		}

		candidate.result = candidateResult;
		this.pendingFillets.push(candidate);
		this.activeFilletId = candidate.id;
		this.ctx.setCursor('default');

		const sPos = candidate.result
			? this.ctx.viewport.worldToScreen(candidate.result.midArc)
			: this.ctx.viewport.worldToScreen(fallbackWorldPos);

		const bbox = this.getGizmoBoundingBox();
		if (this.pendingFillets.length === 1) {
			this.popup.setLocked('radius', false);
			this.popup.setValue('radius', this.filletRadius);
			this.popup.show(bbox ?? sPos);
		} else {
			this.popup.updatePosition(bbox ?? sPos);
		}

		this.ctx.requestRender();
	}

	private addFilletForPoint(pointId: string): void {
		const conn = getConnectedPrimitivesForPoint(this.ctx.sketch, pointId);
		if (!conn.valid || conn.primitives.length !== 2) return;

		if (
			this.removePendingFilletAt(
				this.pendingFillets.findIndex(pf => pf.vertexPointId && conn.pointIds.has(pf.vertexPointId))
			)
		) {
			return;
		}

		const pt = this.ctx.sketch.points.get(pointId);
		const candidate = findFilletCandidateForPoint(this.ctx.sketch, pointId);
		if (pt && candidate) this.commitPendingCandidate(candidate, pt);
	}

	private addFilletForPrimitives(
		prim1: { type: 'line' | 'arc' | 'spline'; id: string },
		prim2: { type: 'line' | 'arc' | 'spline'; id: string },
		clickPos1: Vec2,
		clickPos2: Vec2
	): void {
		if (
			this.removePendingFilletAt(
				this.pendingFillets.findIndex(
					pf =>
						(pf.primitive1.id === prim1.id && pf.primitive2.id === prim2.id) ||
						(pf.primitive1.id === prim2.id && pf.primitive2.id === prim1.id)
				)
			)
		) {
			return;
		}

		const candidate = createFilletCandidate(this.ctx.sketch, prim1, prim2, clickPos1, clickPos2);
		const corner = candidate.vertexPointId ? this.ctx.sketch.points.get(candidate.vertexPointId) : undefined;
		this.commitPendingCandidate(candidate, corner ?? clickPos1);
	}

	private recalculatePendingFillets(): void {
		for (const pf of this.pendingFillets) {
			const c1 = this.ctx.toGeoCurve(pf.primitive1.type, pf.primitive1.id);
			const c2 = this.ctx.toGeoCurve(pf.primitive2.type, pf.primitive2.id);
			if (c1 && c2) {
				pf.result = calculateFilletGeometry(c1, c2, this.filletRadius, getFilletOptions(this.ctx.sketch, pf));
			}
		}
	}
}
