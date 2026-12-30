import { DEFAULT_ZOOM } from '../constants';
import { Vec2, type XY } from '../math/vector';
import { getGridStep } from './gridSpacing';
import type { AABB } from '../math/aabb';
import type { ViewportState } from '../model/types';

export class Viewport {
	// Screen offsets from the last badge layout, including collision adjustments.
	pointBadgeOffsets?: Map<string, Vec2>;
	width: number;
	height: number;
	panX = 0; // World origin X on screen
	panY = 0; // World origin Y on screen
	zoom = DEFAULT_ZOOM; // Screen pixels per world unit

	private resizeFrame?: { width: number; height: number; panX: number; panY: number; zoom: number };
	private animationFrameId: number | null = null;

	constructor(width = 800, height = 600) {
		this.width = width;
		this.height = height;
		this.centerOrigin();
	}

	cancelAnimation(): void {
		if (this.animationFrameId !== null) {
			if (typeof cancelAnimationFrame !== 'undefined') {
				cancelAnimationFrame(this.animationFrameId);
			}
			this.animationFrameId = null;
		}
	}

	animateTo(targetPanX: number, targetPanY: number, targetZoom: number, duration = 700, onUpdate?: () => void): void {
		this.cancelAnimation();

		const startPan = new Vec2(this.panX, this.panY);
		const startZoom = this.zoom;
		const dPan = new Vec2(Math.abs(startPan.x - targetPanX), Math.abs(startPan.y - targetPanY));
		const dZoom = Math.abs(startZoom - targetZoom);

		if (
			(dPan.x < 0.5 && dPan.y < 0.5 && dZoom < 0.001) ||
			typeof requestAnimationFrame === 'undefined' ||
			typeof performance === 'undefined'
		) {
			this.panX = targetPanX;
			this.panY = targetPanY;
			this.zoom = targetZoom;
			onUpdate?.();
			return;
		}

		const startTime = performance.now();
		const easeInOut = (t: number, power: number) =>
			t < 0.5 ? Math.pow(2 * t, power) / 2 : 1 - Math.pow(-2 * t + 2, power) / 2;

		const step = (now: number) => {
			const elapsed = now - startTime;
			const progress = Math.min(1, Math.max(0, elapsed / duration));
			const eased = easeInOut(progress, 3);

			if (progress < 1) {
				this.panX = startPan.x + (targetPanX - startPan.x) * eased;
				this.panY = startPan.y + (targetPanY - startPan.y) * eased;
				this.zoom = startZoom + (targetZoom - startZoom) * eased;
				onUpdate?.();
				this.animationFrameId = requestAnimationFrame(step);
			} else {
				this.panX = targetPanX;
				this.panY = targetPanY;
				this.zoom = targetZoom;
				onUpdate?.();
				this.animationFrameId = null;
			}
		};

		this.animationFrameId = requestAnimationFrame(step);
	}

	resize(width: number, height: number): boolean {
		if (width <= 0 || height <= 0 || (width === this.width && height === this.height)) return false;

		const center = this.screenToWorld(new Vec2(this.width / 2, this.height / 2));
		let frame = this.resizeFrame;
		// Keep the same world bounds across resize events until the camera moves.
		if (!frame || frame.panX !== this.panX || frame.panY !== this.panY || frame.zoom !== this.zoom) {
			frame = {
				width: this.width / this.zoom,
				height: this.height / this.zoom,
				panX: this.panX,
				panY: this.panY,
				zoom: this.zoom,
			};
			this.resizeFrame = frame;
		}

		this.width = width;
		this.height = height;
		this.zoom = Math.min(width / frame.width, height / frame.height);
		this.panX = width / 2 - center.x * this.zoom;
		this.panY = height / 2 + center.y * this.zoom;
		frame.panX = this.panX;
		frame.panY = this.panY;
		frame.zoom = this.zoom;
		return true;
	}

	getState(): ViewportState {
		const { panX, panY, zoom, width, height } = this;
		return { panX, panY, zoom, width, height };
	}

	/**
	 * Shows the saved world area in the current canvas, whatever its size.
	 * Returns false when the state does not tell which area was visible.
	 */
	restoreState(state: ViewportState): boolean {
		const { panX, panY, zoom, width = 0, height = 0 } = state;
		if (![panX, panY, zoom, width, height].every(Number.isFinite)) return false;
		if (zoom <= 0 || width <= 0 || height <= 0) return false;

		this.cancelAnimation();
		const current = { width: this.width, height: this.height };
		Object.assign(this, { panX, panY, zoom, width, height });
		this.resizeFrame = undefined;
		this.resize(current.width, current.height);
		return true;
	}

	centerOrigin(): void {
		this.panX = this.width / 2;
		this.panY = this.height / 2;
	}

	getTargetFit(bounds: AABB, padding = 80, minZoom = 0.05): { panX: number; panY: number; zoom: number } {
		const { min, max } = bounds;
		const boxWidth = max.x - min.x;
		const boxHeight = max.y - min.y;

		const availWidth = Math.min(this.width, Math.max(this.width - padding * 2, 50));
		const availHeight = Math.min(this.height, Math.max(this.height - padding * 2, 50));

		const effectiveWidth = Math.max(boxWidth, 20);
		const effectiveHeight = Math.max(boxHeight, 20);

		const zoomX = availWidth / effectiveWidth;
		const zoomY = availHeight / effectiveHeight;
		const fitZoom = Math.min(zoomX, zoomY);

		const zoom = Math.min(Math.max(fitZoom, minZoom), 50.0);

		const center = new Vec2().midpoint(min, max);
		const panX = this.width / 2 - center.x * zoom;
		const panY = this.height / 2 + center.y * zoom;

		return { panX, panY, zoom };
	}

	/**
	 * The least change of the view that shows an area, or null if it is seen well. A gap in it gets wide enough to see.
	 * A move to another place comes with a zoom of at most `maxZoom`, to see what is around it.
	 */
	getTargetReveal(bounds: AABB, gap = 0, maxZoom = Infinity): { panX: number; panY: number; zoom: number } | null {
		const margin = 40;
		const visibleGap = 12;
		const { min, max } = bounds;
		const fit = Math.min(
			Math.max(this.width - 2 * margin, 50) / Math.max(max.x - min.x, 1e-9),
			Math.max(this.height - 2 * margin, 50) / Math.max(max.y - min.y, 1e-9)
		);
		let zoom = Math.min(this.zoom, fit);
		const topLeft = this.worldToScreen(new Vec2(min.x, max.y));
		const bottomRight = this.worldToScreen(new Vec2(max.x, min.y));
		const isInside =
			topLeft.x >= margin - 1 &&
			topLeft.y >= margin - 1 &&
			bottomRight.x <= this.width - margin + 1 &&
			bottomRight.y <= this.height - margin + 1;
		if (!isInside) zoom = Math.min(zoom, maxZoom);
		if (gap > 0 && gap * zoom < visibleGap) zoom = Math.max(zoom, Math.min((3 * visibleGap) / gap, 200, fit));
		if (zoom === this.zoom && isInside) return null;
		const center = new Vec2().midpoint(min, max);
		return { panX: this.width / 2 - center.x * zoom, panY: this.height / 2 + center.y * zoom, zoom };
	}

	fitToBounds(bounds: AABB, padding = 80): void {
		const target = this.getTargetFit(bounds, padding);
		this.zoom = target.zoom;
		this.panX = target.panX;
		this.panY = target.panY;
	}

	screenToWorld(screen: XY): Vec2 {
		// CAD standard: Y points UP in world coordinates
		return new Vec2((screen.x - this.panX) / this.zoom, -(screen.y - this.panY) / this.zoom);
	}

	worldToScreen(world: XY): Vec2 {
		return new Vec2(this.panX + world.x * this.zoom, this.panY - world.y * this.zoom);
	}

	zoomAt(screen: XY, factor: number): void {
		const worldBefore = this.screenToWorld(screen);
		const minZoom = Math.min(this.zoom, 0.05);
		const newZoom = Math.min(Math.max(this.zoom * factor, minZoom), 200.0);
		this.zoom = newZoom;
		const screenAfter = this.worldToScreen(worldBefore);
		this.panX += screen.x - screenAfter.x;
		this.panY += screen.y - screenAfter.y;
	}

	pan(deltaScreenX: number, deltaScreenY: number): void {
		this.panX += deltaScreenX;
		this.panY += deltaScreenY;
	}

	getGridStep(): { step: number; subStep: number } {
		return getGridStep(this.zoom);
	}
}
