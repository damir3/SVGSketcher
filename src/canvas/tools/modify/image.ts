import { Vec2 } from '../../../math/vector';
import { calibrateImage, getImagePivotOffset, MIN_IMAGE_SIZE, type SketchImage } from '../../../model/image';
import { ImageTraceModal, type ImageTracePreview } from '../../../ui/image-trace-modal';
import { getToolIcon } from '../../../ui/panels/tools/iconProvider';
import { renderTracePreviewVisual } from '../../previewHelpers';
import { getTransformGizmo, hitTransformGizmo, renderTransformGizmo } from '../../transformGizmo';
import { BaseTool } from '../base';
import type { ToolMouseEvent, ToolRenderContext } from '../types';
import { ImageCalibration } from './imageCalibration';

const FIELDS = [
	{ key: 'x', label: 'Position X', unit: 'mm', title: 'Pivot X coordinate in the sketch' },
	{ key: 'y', label: 'Position Y', unit: 'mm', title: 'Pivot Y coordinate in the sketch' },
	{ key: 'pivotX', label: 'Pivot Offset X', unit: 'px', title: 'Offset from the image center, positive to the right' },
	{ key: 'pivotY', label: 'Pivot Offset Y', unit: 'px', title: 'Offset from the image center, positive downward' },
	{ key: 'scale', label: 'Scale', unit: '×' },
	{ key: 'aspect', label: 'Aspect', unit: '' },
	{ key: 'angle', label: 'Angle', unit: '°' },
	{ key: 'opacity', label: 'Opacity', unit: '%' },
] as const;
type ImageField = (typeof FIELDS)[number]['key'];

type Drag =
	| { type: 'move'; start: Vec2 }
	| { type: 'rotate'; pivot: Vec2; lastAngle: number }
	| { type: 'scale'; start: Vec2; direction: Vec2 };

function calibrationHint({ count }: ImageCalibration): string {
	if (count === 0) return 'Click a point on the image. Two points far apart give a more exact size.';
	if (count === 1) return 'Click the second point, at a known distance from the first.';
	return 'Type the real distance. To correct a point, zoom in and drag it.';
}

function transformAboutPivot(image: SketchImage, changes: Partial<Pick<SketchImage, 'width' | 'height' | 'angle'>>) {
	const offsetBefore = getImagePivotOffset(image);
	const offsetAfter = getImagePivotOffset({ ...image, ...changes });
	return { ...changes, ...new Vec2().addVectors(image, new Vec2().subVectors(offsetBefore, offsetAfter)) };
}

export class ImageTool extends BaseTool {
	readonly id = 'image' as const;
	override readonly defaultCursor = 'default';
	readonly keepPreviewOutsideCanvas = true;
	imageId: string | null = null;
	private drag: Drag | null = null;
	private draft: SketchImage | null = null;
	private calibration: ImageCalibration | null = null;
	private container?: HTMLElement;
	private readonly replaceImage: (id: string, byLink: boolean) => void;
	private traceModal?: ImageTraceModal;
	private tracePreview: ImageTracePreview | null = null;

	constructor(replaceImage: (id: string, byLink: boolean) => void) {
		super();
		this.replaceImage = replaceImage;
		this.sidebarPanel = {
			render: () => this.renderPanel(),
			bindEvents: container => this.bindPanel(container),
		};
	}

	private get image(): SketchImage | undefined {
		return this.imageId ? this.ctx?.sketch.images.get(this.imageId) : undefined;
	}

	override shouldSnap(): boolean {
		return false;
	}

	override isBusy(): boolean {
		return this.drag !== null || this.calibration !== null;
	}

	shouldExitOnUndo(sketch: { images: ReadonlyMap<string, unknown> }): boolean {
		return Boolean(this.imageId && !sketch.images.has(this.imageId));
	}

	override deactivate(): void {
		this.container?.querySelector<HTMLInputElement>('.image-tool-card input:focus')?.blur();
		this.traceModal?.close();
		this.tracePreview = null;
		this.calibration = null;
		this.drag = null;
		this.draft = null;
		this.container = undefined;
	}

	override cancel(): void {
		if (this.traceModal?.openState) {
			this.traceModal.close();
			return;
		}
		if (this.calibration) {
			this.endCalibration();
			return;
		}
		this.ctx.setTool('select');
	}

	override getRenderOptions(): Record<string, unknown> {
		if (this.draft) return { imagePreview: this.draft };
		const image = this.image;
		if (image && this.tracePreview?.imageId === image.id) {
			return { imagePreview: { ...image, opacity: Math.min(image.opacity, 0.35) } };
		}
		return { imagePreview: null };
	}

	private getGizmo(image: SketchImage) {
		const { viewport } = this.ctx;
		return getTransformGizmo(
			viewport.worldToScreen(image),
			new Vec2((image.width * viewport.zoom) / 2, (image.height * viewport.zoom) / 2),
			image.angle,
			{ exactBounds: true, pivot: viewport.worldToScreen(new Vec2().addVectors(image, getImagePivotOffset(image))) }
		);
	}

	override renderPreview(ctx: ToolRenderContext): void {
		const image = this.draft ?? this.image;
		if (!image) return;
		if (this.calibration) {
			this.calibration.render(ctx, image);
			return;
		}
		renderTransformGizmo(this.getGizmo(image), ctx.targetGroup);
		if (this.tracePreview?.imageId === image.id && this.tracePreview.result && this.tracePreview.postprocess) {
			renderTracePreviewVisual(
				ctx.targetGroup,
				ctx.viewport,
				this.tracePreview.result,
				image,
				this.tracePreview.settings.construction,
				this.tracePreview.postprocess
			);
		}
	}

	openConvertModal(): void {
		const image = this.image;
		if (!image || !image.objectUrl) return;
		if (!this.traceModal) {
			this.traceModal = new ImageTraceModal(this.ctx.sketch, {
				onPreviewChange: preview => {
					this.tracePreview = preview;
					this.ctx.requestRender();
				},
				onConverted: () => {
					this.tracePreview = null;
					this.ctx.setTool('select');
				},
			});
		}
		this.traceModal.open(image.id);
	}

	override onMouseDown(e: ToolMouseEvent): boolean {
		const image = this.image;
		if (!image) return false;
		if (this.calibration) {
			this.calibration.press(e, image, this.ctx.viewport.zoom);
			this.updateCalibration();
			return true;
		}
		const handle = hitTransformGizmo(e.screen, this.getGizmo(image));
		if (!handle) return false;
		if (handle.type === 'move') this.drag = { type: 'move', start: e.world };
		else if (handle.type === 'rotate') {
			const pivot = new Vec2().addVectors(image, getImagePivotOffset(image));
			this.drag = { type: 'rotate', pivot, lastAngle: pivot.angleToPoint(e.world) };
		} else this.drag = { type: 'scale', start: e.screen, direction: handle.direction };
		this.draft = { ...image };
		this.ctx.setCursor(handle.type === 'rotate' ? 'grabbing' : handle.cursor);
		return true;
	}

	override onMouseMove(e: ToolMouseEvent): void {
		const image = this.image;
		if (!image) return;
		if (this.calibration) {
			if (this.calibration.move(e, image)) this.updateCalibration();
			this.ctx.setCursor(this.calibration.cursorAt(e, image, this.ctx.viewport.zoom));
			return;
		}
		const { drag, draft } = this;
		if (!drag || !draft) {
			const handle = hitTransformGizmo(e.screen, this.getGizmo(image));
			this.ctx.setCursor(handle?.cursor ?? this.defaultCursor);
			return;
		}

		if (drag.type === 'move') {
			const offset = new Vec2().subVectors(e.world, drag.start);
			draft.x = image.x + offset.x;
			draft.y = image.y + offset.y;
		} else if (drag.type === 'rotate') {
			const angle = drag.pivot.angleToPoint(e.world);
			const delta = angle - drag.lastAngle;
			const nextAngle = draft.angle + (Math.atan2(Math.sin(delta), Math.cos(delta)) * 180) / Math.PI;
			Object.assign(draft, transformAboutPivot(image, { angle: nextAngle }));
			drag.lastAngle = angle;
		} else {
			const delta = new Vec2().subVectors(e.screen, drag.start).dot(drag.direction) / drag.direction.lengthSq();
			const scale = Math.max(MIN_IMAGE_SIZE / Math.min(image.width, image.height), 1 + delta);
			Object.assign(draft, transformAboutPivot(image, { width: image.width * scale, height: image.height * scale }));
		}
		this.updateFields(draft);
		this.ctx.renderer.renderImages(this.ctx.sketch, this.ctx.viewport, draft);
	}

	override onMouseUp(e: ToolMouseEvent): void {
		if (this.calibration) {
			// Only now: the press on the canvas would take the focus away again.
			if (this.calibration.release() && this.calibration.pair) this.focusDistance();
			return;
		}
		if (!this.drag || !this.draft) return;
		const { id, x, y, width, height, angle } = this.draft;
		this.drag = null;
		this.draft = null;
		this.ctx.sketch.updateImage(id, { x, y, width, height, angle });
		this.onMouseMove(e);
	}

	private startCalibration(): void {
		if (!this.image) return;
		this.calibration = new ImageCalibration();
		this.redrawPanel();
		this.ctx.requestRender();
	}

	private endCalibration(): void {
		this.calibration = null;
		this.ctx.setCursor(this.defaultCursor);
		this.redrawPanel();
		this.ctx.requestRender();
	}

	/** Applies the distance that was typed, on Enter too. */
	override commit(): void {
		const image = this.image;
		const { calibration } = this;
		const pair = calibration?.pair;
		if (!image || !calibration || !pair) return;
		const changes = calibrateImage(image, pair, Number(calibration.typed.trim().replace(',', '.')));
		if (!changes) {
			this.container?.querySelector('#image-distance')?.setAttribute('aria-invalid', 'true');
			this.focusDistance();
			return;
		}
		// The image stays the same on the screen, and it is the scale of the view that changes.
		const { viewport } = this.ctx;
		const place = viewport.worldToScreen(new Vec2(changes.x, changes.y));
		const before = viewport.worldToScreen(image);
		viewport.zoomAt(place, image.width / changes.width);
		viewport.pan(before.x - place.x, before.y - place.y);
		this.calibration = null;
		this.ctx.sketch.updateImage(image.id, changes);
		this.endCalibration();
	}

	private focusDistance(): void {
		const input = this.container?.querySelector<HTMLInputElement>('#image-distance');
		input?.focus();
		input?.select();
	}

	/** Shows what has changed about the two places. */
	private updateCalibration(): void {
		const { image, calibration } = this;
		const card = this.container?.querySelector('.image-tool-card');
		if (!image || !calibration || !card) return;
		card.querySelector('.image-calibration-hint')!.textContent = calibrationHint(calibration);
		card.querySelector('.image-measured')!.textContent = this.formatMeasured();
		card.querySelectorAll<HTMLInputElement | HTMLButtonElement>('#image-distance, .image-apply').forEach(field => {
			field.disabled = !calibration.pair;
		});
	}

	private formatMeasured(): string {
		const measured = this.image && this.calibration?.measure(this.image);
		return measured ? `${Number(measured.toPrecision(5))} mm` : '—';
	}

	/** The sidebar draws itself only when the sketch or the tool changes. */
	private redrawPanel(): void {
		const card = this.container?.querySelector('.image-tool-card');
		if (!card || !this.container) return;
		card.outerHTML = this.renderPanel();
		this.bindPanel(this.container);
	}

	private renderCalibration(calibration: ImageCalibration): string {
		const disabled = calibration.pair ? '' : 'disabled';
		return `
			<div class="sidebar-panel-card tool-panel-card image-tool-card">
				<div class="panel-card-header">
					<div class="panel-card-title"><span class="panel-card-icon">${getToolIcon('dimension')}</span><span>Calibrate Image</span></div>
					<button type="button" class="btn-panel-close image-close" title="Cancel (Esc)" aria-label="Cancel">✕</button>
				</div>
				<div class="mirror-hint image-calibration-hint" aria-live="polite">${calibrationHint(calibration)}</div>
				<div class="panel-params-list">
					<div class="pattern-param-row">
						<span class="pattern-param-label">Now</span>
						<span class="pattern-param-label image-measured">${this.formatMeasured()}</span>
					</div>
					<div class="pattern-param-row">
						<label class="pattern-param-label" for="image-distance">Real Distance</label>
						<div class="pattern-input-suffix-wrapper">
							<input class="pattern-num-input" id="image-distance" type="text" inputmode="decimal" autocomplete="off" ${disabled}>
							<span class="pattern-input-suffix">mm</span>
						</div>
					</div>
				</div>
				<div class="mirror-actions">
					<button type="button" class="btn-mirror-cancel image-cancel">Cancel</button>
					<button type="button" class="btn-mirror-ok image-apply" ${disabled}>Apply</button>
				</div>
			</div>
		`;
	}

	private bindCalibration(container: HTMLElement, calibration: ImageCalibration): void {
		container.querySelector('.image-cancel')?.addEventListener('click', () => this.cancel());
		container.querySelector('.image-apply')?.addEventListener('click', () => this.commit());
		const input = container.querySelector<HTMLInputElement>('#image-distance');
		if (!input) return;
		input.value = calibration.typed;
		input.addEventListener('input', () => {
			calibration.typed = input.value;
			input.removeAttribute('aria-invalid');
		});
		input.addEventListener('keydown', e => {
			if (e.key !== 'Enter') return;
			e.preventDefault();
			e.stopPropagation();
			this.commit();
		});
	}

	private formatField(key: ImageField, image: SketchImage): string {
		let value: number;
		switch (key) {
			case 'x':
			case 'y':
				value = image[key] + getImagePivotOffset(image)[key];
				break;
			case 'scale':
				if (!image.naturalWidth) return '';
				value = image.width / image.naturalWidth;
				break;
			case 'aspect':
				value = image.width / image.height;
				break;
			case 'opacity':
				value = image.opacity * 100;
				break;
			default:
				value = image[key] ?? 0;
		}
		return String(Number(value.toPrecision(10)));
	}

	private commitField(image: SketchImage, key: ImageField, value: number): void {
		if (!Number.isFinite(value)) return;
		if (key === 'x' || key === 'y') {
			this.ctx.sketch.updateImage(image.id, { [key]: value - getImagePivotOffset(image)[key] });
		} else if (key === 'scale') {
			if (value <= 0 || !image.naturalWidth) return;
			const width = value * image.naturalWidth;
			const height = image.height * (width / image.width);
			if (Number.isFinite(width) && Number.isFinite(height) && Math.min(width, height) >= MIN_IMAGE_SIZE) {
				this.ctx.sketch.updateImage(image.id, transformAboutPivot(image, { width, height }));
			}
		} else if (key === 'aspect') {
			if (value <= 0) return;
			const height = image.width / value;
			if (Number.isFinite(height) && height >= MIN_IMAGE_SIZE) {
				this.ctx.sketch.updateImage(image.id, transformAboutPivot(image, { height }));
			}
		} else if (key === 'angle') {
			this.ctx.sketch.updateImage(image.id, transformAboutPivot(image, { angle: value }));
		} else {
			this.ctx.sketch.updateImage(image.id, {
				[key]: key === 'opacity' ? Math.max(0, Math.min(100, value)) / 100 : value,
			});
		}
	}

	private updateFields(image: SketchImage): void {
		for (const { key } of FIELDS) {
			const input = this.container?.querySelector<HTMLInputElement>(`#image-${key}`);
			if (input) input.value = this.formatField(key, image);
		}
	}

	private renderPanel(): string {
		const image = this.image;
		if (!image) return '';
		if (this.calibration) return this.renderCalibration(this.calibration);
		return `
			<div class="sidebar-panel-card tool-panel-card image-tool-card">
				<div class="panel-card-header">
					<div class="panel-card-title"><span class="panel-card-icon">${getToolIcon('image')}</span><span>Image</span></div>
					<button type="button" class="btn-panel-close image-close" title="Close (Esc)">✕</button>
				</div>
				<div class="panel-params-list">
					<div class="pattern-param-row">
						<span class="pattern-param-label">Source Size</span>
						<span class="pattern-param-label">${image.naturalWidth && image.naturalHeight ? `${image.naturalWidth} × ${image.naturalHeight} px` : '—'}</span>
					</div>
					${FIELDS.map(field => {
						const { key, label, unit } = field;
						const disabled =
							((key === 'scale' || key === 'pivotX') && !image.naturalWidth) ||
							(key === 'pivotY' && !image.naturalHeight);
						return `
						<div class="pattern-param-row">
							<label class="pattern-param-label" for="image-${key}" ${'title' in field ? `title="${field.title}"` : ''}>${label}</label>
							<div class="pattern-input-suffix-wrapper">
								<input class="pattern-num-input" id="image-${key}" type="number" step="any" ${key === 'opacity' ? 'min="0" max="100"' : ''} ${disabled ? 'disabled' : ''} value="${this.formatField(key, image)}">
								<span class="pattern-input-suffix">${unit}</span>
							</div>
						</div>
					`;
					}).join('')}
				</div>
				<div class="mirror-actions">
					<button type="button" class="btn-mirror-cancel image-calibrate" ${image.objectUrl ? 'title="Set the size by two points with a known distance"' : 'disabled title="Choose the image file or give its link first."'}>Calibrate…</button>
					<button type="button" class="btn-mirror-cancel image-replace">Replace Image</button>
					<button type="button" class="btn-mirror-cancel image-replace-link" title="Replace the image with one from the web">From Link…</button>
					<button type="button" class="btn-mirror-cancel image-convert" ${image.objectUrl ? '' : 'disabled title="Choose the image file or give its link first."'}>Convert to Primitives</button>
				</div>
				${image.objectUrl ? '' : '<div class="mirror-hint">Choose the image file or give its link to restore the reference.</div>'}
			</div>
		`;
	}

	private bindPanel(container: HTMLElement): void {
		this.container = container;
		container.querySelector('.image-close')?.addEventListener('click', () => this.cancel());
		if (this.calibration) this.bindCalibration(container, this.calibration);
		container.querySelector('.image-calibrate')?.addEventListener('click', () => this.startCalibration());
		container.querySelector('.image-convert')?.addEventListener('click', () => this.openConvertModal());
		for (const [button, byLink] of [
			['.image-replace', false],
			['.image-replace-link', true],
		] as const) {
			container.querySelector(button)?.addEventListener('click', () => {
				if (this.imageId) this.replaceImage(this.imageId, byLink);
			});
		}
		container.querySelector('.image-tool-card')?.addEventListener('keydown', event => {
			const e = event as KeyboardEvent;
			if (e.key !== 'Escape') return;
			e.preventDefault();
			e.stopPropagation();
			this.cancel();
		});
		for (const { key } of FIELDS) {
			const input = container.querySelector<HTMLInputElement>(`#image-${key}`);
			if (!input) continue;
			const commit = () => {
				const image = this.image;
				if (!image) return;
				this.commitField(image, key, input.valueAsNumber);
				this.updateFields(this.image ?? image);
			};
			input.addEventListener('change', commit);
			input.addEventListener('keydown', e => {
				if (e.key !== 'Enter') return;
				e.preventDefault();
				e.stopPropagation();
				commit();
			});
		}
	}
}
