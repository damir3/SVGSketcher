import { Vec2 } from '../math/vector';
import type { TracePostprocessKernel } from '../kernel/tracePostprocessTypes';
import type { SketchImage } from '../model/image';
import {
	buildTraceGeometry,
	cloneTraceSettings,
	convertTraceToSplines,
	decodeImageForTrace,
	DEFAULT_TRACE_SETTINGS,
	filterTracePrimitives,
	getAutoMinSegment,
	getTracePrimitiveCount,
	ImageTraceRunner,
	TRACE_PRIMITIVE_WARNING,
	type CenterlineAlgorithm,
	type ImageAfterConvert,
	type ImageTraceSettings,
	type OutlineAlgorithm,
	type TraceMode,
	type TraceResult,
} from '../model/imageTrace';
import type { SketchDocument } from '../model/sketch';
import { getToolIcon } from './panels/tools/iconProvider';
import { showToast } from './toast';

export interface ImageTracePreview {
	imageId: string;
	result: TraceResult | null;
	settings: ImageTraceSettings;
	postprocess: TracePostprocessKernel | null;
}

export interface ImageTraceModalCallbacks {
	onPreviewChange: (preview: ImageTracePreview | null) => void;
	onConverted: (imageId: string) => void;
}

const DEBOUNCE_MS = 60;

export class ImageTraceModal {
	private container: HTMLElement | null = null;
	private dialogEl: HTMLElement | null = null;
	private sketch: SketchDocument;
	private callbacks: ImageTraceModalCallbacks;
	private runner = new ImageTraceRunner();
	private settings: ImageTraceSettings = cloneTraceSettings(DEFAULT_TRACE_SETTINGS);
	private currentImageId: string | null = null;
	private unfilteredResult: TraceResult | null = null;
	private splineResult: TraceResult | null = null;
	private latestResult: TraceResult | null = null;
	private postprocess: TracePostprocessKernel | null = null;
	private isTracing = false;
	private isOpen = false;
	private debounceTimer: ReturnType<typeof setTimeout> | null = null;
	private traceEpoch = 0;
	private dragOffset: { x: number; y: number } | null = null;

	constructor(sketch: SketchDocument, callbacks: ImageTraceModalCallbacks) {
		this.sketch = sketch;
		this.callbacks = callbacks;
		if (typeof document !== 'undefined') {
			this.container = document.createElement('div');
			this.container.className = 'trace-modal-layer hidden';
			document.body.appendChild(this.container);
			this.render();
			this.bindEvents();
		}
	}

	get openState(): boolean {
		return this.isOpen;
	}

	open(imageId: string): void {
		const image = this.sketch.images.get(imageId);
		if (!image || !image.objectUrl) {
			showToast('Choose the local image file first to convert it.');
			return;
		}
		this.currentImageId = imageId;
		this.unfilteredResult = null;
		this.splineResult = null;
		this.latestResult = null;
		this.postprocess = null;
		this.isOpen = true;
		this.container?.classList.remove('hidden');
		this.syncControlsFromSettings();
		this.scheduleTrace(true);
	}

	close(): void {
		if (!this.isOpen) return;
		this.isOpen = false;
		this.traceEpoch++;
		if (this.debounceTimer !== null) {
			clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}
		this.runner.dispose();
		this.currentImageId = null;
		this.unfilteredResult = null;
		this.splineResult = null;
		this.latestResult = null;
		this.postprocess = null;
		this.isTracing = false;
		this.container?.classList.add('hidden');
		this.callbacks.onPreviewChange(null);
	}

	private get currentImage(): SketchImage | undefined {
		return this.currentImageId ? this.sketch.images.get(this.currentImageId) : undefined;
	}

	private render(): void {
		if (!this.container) return;
		const check = (cls: string, id: string, label: string, title = '') =>
			`<label class="${cls}"${title ? ` title="${title}"` : ''}><input type="checkbox" id="${id}" /><span>${label}</span></label>`;
		const sliderRow = (
			id: string,
			label: string,
			rMin: number,
			rMax: number,
			step: number,
			unit = '',
			nMin = rMin,
			nMax = rMax,
			title = '',
			autoId = '',
			autoTitle = ''
		) => {
			const lbl = `<label class="trace-label" for="${id}"${title ? ` title="${title}"` : ''}>${label}</label>`;
			const head = autoId
				? `<div class="trace-label-with-toggle">${lbl}${check('trace-inline-check', autoId, 'Auto', autoTitle)}</div>`
				: lbl;
			const unitSpan = unit ? `<span class="trace-unit">${unit}</span>` : '';
			return `<div class="trace-row">${head}<div class="trace-slider-group"><input type="range" id="${id}-range" min="${rMin}" max="${rMax}" step="${step}" /><input type="number" class="trace-num-input" id="${id}" min="${nMin}" max="${nMax}" step="${step}" />${unitSpan}</div></div>`;
		};

		this.container.innerHTML = `
			<div class="trace-modal-dialog" role="dialog" aria-modal="false" aria-labelledby="trace-modal-title">
				<div class="trace-modal-header" data-trace-drag-handle>
					<div class="param-modal-title-wrap">
						<div class="param-modal-icon">${getToolIcon('image')}</div>
						<div>
							<h2 id="trace-modal-title" class="param-modal-title">Convert Image to Primitives</h2>
							<div class="trace-modal-subtitle" id="trace-modal-image-name"></div>
						</div>
					</div>
					<button type="button" class="btn-modal-close" id="btn-close-trace-modal" title="Close (Esc)" aria-label="Close">✕</button>
				</div>

				<div class="trace-modal-body">
					<div class="trace-section">
						<div class="trace-section-title">Trace Mode & Algorithm</div>
						<div class="trace-row">
							<span class="trace-label">Mode</span>
							<div class="tool-mode-selector trace-mode-selector">
								<button type="button" class="tool-mode-button trace-mode-button" data-trace-mode="outline" title="Trace boundary contours of filled regions">
									<span class="tool-mode-label">Outline</span>
								</button>
								<button type="button" class="tool-mode-button trace-mode-button" data-trace-mode="centerline" title="Thin lines to a skeleton and trace centerlines">
									<span class="tool-mode-label">Centerline</span>
								</button>
							</div>
						</div>
						<div class="trace-row" id="trace-outline-algo-row">
							<label class="trace-label" for="trace-outline-algo">Contour Algorithm</label>
							<select class="trace-select" id="trace-outline-algo">
								<option value="marching-squares">Marching Squares (Subpixel)</option>
								<option value="pixel-edges">Pixel Edges (Exact)</option>
							</select>
						</div>
						<div class="trace-row hidden" id="trace-centerline-algo-row">
							<label class="trace-label" for="trace-centerline-algo">Skeleton Algorithm</label>
							<select class="trace-select" id="trace-centerline-algo">
								<option value="zhang-suen">Zhang–Suen Thinning</option>
								<option value="guo-hall">Guo–Hall Thinning</option>
							</select>
						</div>
						<div class="trace-row">
							<label class="trace-label" for="trace-max-res">Max Resolution</label>
							<select class="trace-select" id="trace-max-res">
								<option value="500">500 px (Fast)</option>
								<option value="1000">1000 px (Balanced)</option>
								<option value="1500">1500 px (Detailed)</option>
								<option value="2000">2000 px (High)</option>
							</select>
						</div>
					</div>

					<div class="trace-section">
						<div class="trace-section-title">Binarization & Cleanup</div>
						${sliderRow('trace-threshold', 'Threshold', 1, 255, 1, '', 1, 255, '', 'trace-auto-threshold', "Compute threshold automatically using Otsu's method")}
						<div class="trace-row">${check('trace-check-row', 'trace-invert', 'Invert (light lines on dark background)')}</div>
						${sliderRow('trace-blur', 'Blur', 0, 5, 0.5, 'px')}
						${sliderRow('trace-despeckle', 'Despeckle', 0, 200, 1, 'px²', 0, 500, 'Ignore specks and holes smaller than this area')}
					</div>

					<div class="trace-section">
						<div class="trace-section-title">Curve Fitting & Primitives</div>
						${sliderRow('trace-tolerance', 'Tolerance', 0.3, 8, 0.1, 'px', 0.1, 25, 'Maximum deviation of fitted lines, arcs and splines from the contour')}
						${sliderRow('trace-min-segment', 'Min Segment', 2, 80, 1, 'px', 2, 300, 'Minimum length for lines and arcs; shorter curved runs stay splines', 'trace-auto-min-segment', 'Determine minimum segment length automatically from tolerance and image size')}
						${sliderRow('trace-smoothing', 'Smoothing', 0, 4, 0.2, 'px', 0, 10)}
						${sliderRow('trace-corner-angle', 'Corner Angle', 15, 90, 5, '°', 10, 120)}
						${check('trace-check-row', 'trace-use-splines', 'Convert to Paths', 'Convert all traced geometry to editable spline paths')}
						<div class="trace-row">
							<span class="trace-label">Primitives</span>
							<div class="trace-checks-inline">
								${check('trace-inline-check', 'trace-use-lines', 'Lines', 'Include fitted lines in the result')}
								${check('trace-inline-check', 'trace-use-arcs', 'Arcs', 'Include fitted arcs in the result')}
								${check('trace-inline-check', 'trace-use-circles', 'Circles', 'Include fitted circles in the result')}
								${check('trace-inline-check', 'trace-include-splines', 'Splines', 'Include fitted splines in the result')}
							</div>
						</div>
					</div>

					<div class="trace-section">
						<div class="trace-section-title">Automatic Constraints</div>
						<div class="trace-constraints-grid">
							${check('trace-check-row', 'trace-c-tangent', 'Tangent (Line–Arc, Arc–Arc)')}
							${check('trace-check-row', 'trace-c-hv', 'Horizontal / Vertical')}
							${check('trace-check-row', 'trace-c-pp', 'Parallel / Perpendicular')}
							${check('trace-check-row', 'trace-c-equal', 'Equal Length / Radius')}
							${check('trace-check-row', 'trace-c-concentric', 'Concentric')}
						</div>
						${sliderRow('trace-angle-tol', 'Angle Tolerance', 0.5, 10, 0.5, '°', 0.5, 15)}
					</div>

					<div class="trace-section">
						<div class="trace-section-title">Output</div>
						<div class="trace-row">${check('trace-check-row', 'trace-construction', 'Create as Construction Geometry')}</div>
						<div class="trace-row">
							<label class="trace-label" for="trace-after-convert">Source Image</label>
							<select class="trace-select" id="trace-after-convert">
								<option value="keep">Keep image</option>
								<option value="dim">Dim image (30%)</option>
								<option value="delete">Remove image</option>
							</select>
						</div>
					</div>
				</div>

				<div class="trace-warning-banner hidden" id="trace-warning-banner"></div>

				<div class="trace-modal-footer">
					<div class="trace-stats-summary" id="trace-stats-summary">Tracing…</div>
					<div class="trace-footer-actions">
						<button type="button" class="btn-param-action" id="btn-trace-reset" title="Reset to default settings">Reset</button>
						<button type="button" class="btn-param-action" id="btn-trace-cancel">Cancel</button>
						<button type="button" class="btn-param-action primary" id="btn-trace-apply">Convert</button>
					</div>
				</div>
			</div>
		`;
		this.dialogEl = this.container.querySelector('.trace-modal-dialog');
	}

	private getShownMinSegment(): number {
		const s = this.settings;
		if (!s.autoMinSegment) return s.minSegment;
		const refW = this.latestResult?.width ?? this.currentImage?.naturalWidth ?? 1000;
		const refH = this.latestResult?.height ?? this.currentImage?.naturalHeight ?? 1000;
		return Math.round(getAutoMinSegment(s, refW, refH));
	}

	private syncControlsFromSettings(): void {
		if (!this.container) return;
		const s = this.settings;
		const image = this.currentImage;
		const nameEl = this.container.querySelector('#trace-modal-image-name');
		if (nameEl) nameEl.textContent = image ? image.fileName : '';

		this.container.querySelectorAll<HTMLButtonElement>('[data-trace-mode]').forEach(btn => {
			btn.classList.toggle('active', btn.dataset.traceMode === s.mode);
		});
		this.container.querySelector('#trace-outline-algo-row')?.classList.toggle('hidden', s.mode !== 'outline');
		this.container.querySelector('#trace-centerline-algo-row')?.classList.toggle('hidden', s.mode !== 'centerline');

		this.setSelectValue('#trace-outline-algo', s.outlineAlgorithm);
		this.setSelectValue('#trace-centerline-algo', s.centerlineAlgorithm);
		this.setSelectValue('#trace-max-res', String(s.maxResolution));
		this.setSelectValue('#trace-after-convert', s.afterConvert);

		const shownThreshold = this.latestResult && s.autoThreshold ? this.latestResult.threshold : s.threshold;
		for (const [id, value] of [
			['#trace-threshold', shownThreshold],
			['#trace-blur', s.blur],
			['#trace-despeckle', s.despeckle],
			['#trace-tolerance', s.tolerance],
			['#trace-min-segment', this.getShownMinSegment()],
			['#trace-smoothing', s.smoothing],
			['#trace-corner-angle', s.cornerAngle],
			['#trace-angle-tol', s.angleTolerance],
		] as const) {
			this.setSliderAndNumber(id, value);
		}

		for (const [id, checked, disabled] of [
			['#trace-auto-threshold', s.autoThreshold, false],
			['#trace-invert', s.invert, false],
			['#trace-auto-min-segment', s.autoMinSegment, false],
			['#trace-use-splines', s.useSplines, false],
			['#trace-use-lines', !s.useSplines && s.useLines, s.useSplines],
			['#trace-use-arcs', !s.useSplines && s.useArcs, s.useSplines],
			['#trace-use-circles', !s.useSplines && s.useCircles, s.useSplines],
			['#trace-include-splines', s.useSplines || s.includeSplines, s.useSplines],
			['#trace-c-tangent', s.constraints.tangent, false],
			['#trace-c-hv', s.constraints.horizontalVertical, false],
			['#trace-c-pp', s.constraints.parallelPerpendicular, false],
			['#trace-c-equal', s.constraints.equal, false],
			['#trace-c-concentric', s.constraints.concentric, false],
			['#trace-construction', s.construction, false],
		] as const) {
			this.setCheckbox(id, checked, disabled);
		}
	}

	private setSelectValue(selector: string, value: string): void {
		const el = this.container?.querySelector<HTMLSelectElement>(selector);
		if (el) el.value = value;
	}

	private setCheckbox(selector: string, checked: boolean, disabled = false): void {
		const el = this.container?.querySelector<HTMLInputElement>(selector);
		if (el) {
			el.checked = checked;
			el.disabled = disabled;
		}
	}

	private setSliderAndNumber(selector: string, value: number): void {
		const str = String(Number(value.toFixed(2)));
		const rangeEl = this.container?.querySelector<HTMLInputElement>(`${selector}-range`);
		const numEl = this.container?.querySelector<HTMLInputElement>(selector);
		if (rangeEl) rangeEl.value = str;
		if (numEl) numEl.value = str;
	}

	private bindEvents(): void {
		if (!this.container) return;
		const c = this.container;
		const bindSelect = (selector: string, onChange: (val: string) => void) =>
			c.querySelector<HTMLSelectElement>(selector)?.addEventListener('change', e => {
				onChange((e.target as HTMLSelectElement).value);
			});
		const bindCheck = (selector: string, onChange: (checked: boolean) => void) =>
			c.querySelector<HTMLInputElement>(selector)?.addEventListener('change', e => {
				onChange((e.target as HTMLInputElement).checked);
			});

		c.querySelector('#btn-close-trace-modal')?.addEventListener('click', () => this.close());
		c.querySelector('#btn-trace-cancel')?.addEventListener('click', () => this.close());
		c.querySelector('#btn-trace-reset')?.addEventListener('click', () => {
			this.settings = cloneTraceSettings(DEFAULT_TRACE_SETTINGS);
			this.syncControlsFromSettings();
			this.scheduleTrace(true);
		});
		c.querySelector('#btn-trace-apply')?.addEventListener('click', () => this.applyConversion());

		c.querySelectorAll<HTMLButtonElement>('[data-trace-mode]').forEach(btn => {
			btn.addEventListener('click', () => {
				const mode = btn.dataset.traceMode as TraceMode;
				if (!mode || this.settings.mode === mode) return;
				this.settings.mode = mode;
				this.syncControlsFromSettings();
				this.scheduleTrace();
			});
		});

		bindSelect('#trace-outline-algo', val => {
			this.settings.outlineAlgorithm = val as OutlineAlgorithm;
			this.scheduleTrace();
		});
		bindSelect('#trace-centerline-algo', val => {
			this.settings.centerlineAlgorithm = val as CenterlineAlgorithm;
			this.scheduleTrace();
		});
		bindSelect('#trace-max-res', val => {
			this.settings.maxResolution = Number(val) || 1000;
			this.scheduleTrace();
		});
		bindSelect('#trace-after-convert', val => {
			this.settings.afterConvert = val as ImageAfterConvert;
		});

		bindCheck('#trace-auto-threshold', checked => {
			this.settings.autoThreshold = checked;
			this.scheduleTrace();
		});
		bindCheck('#trace-invert', checked => {
			this.settings.invert = checked;
			this.scheduleTrace();
		});
		bindCheck('#trace-auto-min-segment', checked => {
			this.settings.autoMinSegment = checked;
			this.syncControlsFromSettings();
			this.scheduleTrace();
		});
		bindCheck('#trace-use-splines', checked => {
			this.settings.useSplines = checked;
			this.syncControlsFromSettings();
			this.updatePrimitiveFilter();
		});
		bindCheck('#trace-construction', checked => {
			this.settings.construction = checked;
			this.notifyPreview();
		});

		this.bindLinkedSlider('#trace-threshold', 1, 255, val => {
			this.settings.autoThreshold = false;
			this.settings.threshold = Math.round(val);
			this.setCheckbox('#trace-auto-threshold', false);
			this.scheduleTrace();
		});
		this.bindLinkedSlider('#trace-blur', 0, 5, val => {
			this.settings.blur = val;
			this.scheduleTrace();
		});
		this.bindLinkedSlider('#trace-despeckle', 0, 500, val => {
			this.settings.despeckle = Math.round(val);
			this.scheduleTrace();
		});
		this.bindLinkedSlider('#trace-tolerance', 0.1, 25, val => {
			this.settings.tolerance = val;
			if (this.settings.autoMinSegment) this.setSliderAndNumber('#trace-min-segment', this.getShownMinSegment());
			this.scheduleTrace();
		});
		this.bindLinkedSlider('#trace-min-segment', 2, 300, val => {
			this.settings.autoMinSegment = false;
			this.settings.minSegment = Math.round(val);
			this.setCheckbox('#trace-auto-min-segment', false);
			this.scheduleTrace();
		});
		this.bindLinkedSlider('#trace-smoothing', 0, 10, val => {
			this.settings.smoothing = val;
			this.scheduleTrace();
		});
		this.bindLinkedSlider('#trace-corner-angle', 10, 120, val => {
			this.settings.cornerAngle = Math.round(val);
			this.scheduleTrace();
		});
		this.bindLinkedSlider('#trace-angle-tol', 0.5, 15, val => {
			this.settings.angleTolerance = val;
		});

		for (const [selector, key] of [
			['#trace-include-splines', 'includeSplines'],
			['#trace-use-lines', 'useLines'],
			['#trace-use-arcs', 'useArcs'],
			['#trace-use-circles', 'useCircles'],
		] as const) {
			bindCheck(selector, checked => {
				this.settings[key] = checked;
				this.updatePrimitiveFilter();
			});
		}

		for (const [selector, key] of [
			['#trace-c-tangent', 'tangent'],
			['#trace-c-hv', 'horizontalVertical'],
			['#trace-c-pp', 'parallelPerpendicular'],
			['#trace-c-equal', 'equal'],
			['#trace-c-concentric', 'concentric'],
		] as const) {
			bindCheck(selector, checked => {
				this.settings.constraints[key] = checked;
			});
		}

		// Dragging by header so the user can move the dialog freely around the canvas
		const handle = c.querySelector<HTMLElement>('[data-trace-drag-handle]');
		handle?.addEventListener('mousedown', e => {
			if ((e.target as HTMLElement).closest('button')) return;
			if (!this.dialogEl) return;
			const rect = this.dialogEl.getBoundingClientRect();
			this.dragOffset = new Vec2(e.clientX - rect.left, e.clientY - rect.top);
			this.dialogEl.style.left = `${rect.left}px`;
			this.dialogEl.style.top = `${rect.top}px`;
			this.dialogEl.style.right = 'auto';
			e.preventDefault();
		});

		window.addEventListener('mousemove', e => {
			if (!this.dragOffset || !this.dialogEl) return;
			const left = Math.max(8, Math.min(window.innerWidth - 120, e.clientX - this.dragOffset.x));
			const top = Math.max(8, Math.min(window.innerHeight - 80, e.clientY - this.dragOffset.y));
			this.dialogEl.style.left = `${left}px`;
			this.dialogEl.style.top = `${top}px`;
		});

		window.addEventListener('mouseup', () => {
			this.dragOffset = null;
		});

		window.addEventListener('keydown', e => {
			if (!this.isOpen) return;
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				this.close();
			}
		});
	}

	private bindLinkedSlider(selector: string, min: number, max: number, onChange: (val: number) => void): void {
		const rangeEl = this.container?.querySelector<HTMLInputElement>(`${selector}-range`);
		const numEl = this.container?.querySelector<HTMLInputElement>(selector);
		if (!rangeEl || !numEl) return;

		rangeEl.addEventListener('input', () => {
			const val = Number(rangeEl.value);
			if (!Number.isFinite(val)) return;
			numEl.value = String(val);
			onChange(val);
		});

		numEl.addEventListener('change', () => {
			let val = Number(numEl.value);
			if (!Number.isFinite(val)) return;
			val = Math.max(min, Math.min(max, val));
			numEl.value = String(val);
			rangeEl.value = String(val);
			onChange(val);
		});
	}

	private scheduleTrace(immediate = false): void {
		if (!this.isOpen) return;
		const epoch = ++this.traceEpoch;
		this.isTracing = true;
		this.updateFooterUI();
		if (this.debounceTimer !== null) {
			clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}
		if (immediate) {
			void this.runTrace(epoch);
		} else {
			this.debounceTimer = setTimeout(() => {
				this.debounceTimer = null;
				void this.runTrace(epoch);
			}, DEBOUNCE_MS);
		}
	}

	private async runTrace(epoch: number): Promise<void> {
		const image = this.currentImage;
		if (!image || !image.objectUrl) {
			this.close();
			return;
		}
		try {
			const settingsSnap = cloneTraceSettings({
				...this.settings,
				useLines: true,
				useArcs: true,
				useCircles: true,
				includeSplines: true,
				useSplines: false,
			});
			const input = await decodeImageForTrace(image, settingsSnap.maxResolution);
			if (!this.isOpen || epoch !== this.traceEpoch) return;

			const [result, postprocess] = await Promise.all([
				this.runner.trace(input, settingsSnap),
				this.runner.loadPostprocess(),
			]);
			if (!this.isOpen || epoch !== this.traceEpoch || !result) return;

			this.unfilteredResult = result;
			this.postprocess = postprocess;
			this.splineResult = null;
			this.isTracing = false;
			if (this.settings.autoThreshold) {
				this.setSliderAndNumber('#trace-threshold', result.threshold);
			}
			if (this.settings.autoMinSegment) {
				this.setSliderAndNumber(
					'#trace-min-segment',
					Math.round(getAutoMinSegment(this.settings, result.width, result.height))
				);
			}
			this.updatePrimitiveFilter();
		} catch (err) {
			if (!this.isOpen || epoch !== this.traceEpoch) return;
			this.isTracing = false;
			this.unfilteredResult = null;
			this.splineResult = null;
			this.latestResult = null;
			this.postprocess = null;
			this.notifyPreview();
			this.updateFooterUI(err instanceof Error ? err.message : 'Failed to trace image');
		}
	}

	private updatePrimitiveFilter(): void {
		if (!this.unfilteredResult) return;
		this.latestResult = this.settings.useSplines
			? (this.splineResult ??= convertTraceToSplines(this.unfilteredResult))
			: filterTracePrimitives(this.unfilteredResult, this.settings);
		this.updateFooterUI();
		this.notifyPreview();
	}

	private notifyPreview(): void {
		if (!this.isOpen || !this.currentImageId) return;
		this.callbacks.onPreviewChange({
			imageId: this.currentImageId,
			result: this.latestResult,
			settings: cloneTraceSettings(this.settings),
			postprocess: this.postprocess,
		});
	}

	private updateFooterUI(errorMsg?: string): void {
		if (!this.container) return;
		const summaryEl = this.container.querySelector<HTMLElement>('#trace-stats-summary');
		const warningEl = this.container.querySelector<HTMLElement>('#trace-warning-banner');
		const applyBtn = this.container.querySelector<HTMLButtonElement>('#btn-trace-apply');
		const blockApply = (reason: string | undefined) => {
			if (!applyBtn) return;
			applyBtn.disabled = reason !== undefined;
			applyBtn.title = reason ?? '';
		};

		if (errorMsg) {
			if (summaryEl) summaryEl.textContent = errorMsg;
			warningEl?.classList.add('hidden');
			blockApply(errorMsg);
			return;
		}

		const res = this.latestResult;
		if (!res) {
			if (summaryEl) summaryEl.textContent = 'Tracing…';
			warningEl?.classList.add('hidden');
			blockApply('Wait until the image is traced.');
			return;
		}

		const total = getTracePrimitiveCount(res.stats);
		const parts = (['lines', 'arcs', 'circles', 'splines'] as const)
			.filter(k => res.stats[k] > 0)
			.map(k => `${res.stats[k]} ${res.stats[k] === 1 ? k.slice(0, -1) : k}`);

		const text = parts.length ? `${parts.join(' · ')} (${total} total)` : 'No primitives detected';
		if (summaryEl) {
			summaryEl.textContent = this.isTracing ? `${text} · updating…` : text;
		}
		blockApply(
			this.isTracing
				? 'Wait until the image is traced.'
				: total === 0
					? 'No primitives detected: change the settings.'
					: undefined
		);

		if (warningEl) {
			if (total > TRACE_PRIMITIVE_WARNING) {
				warningEl.textContent = `High primitive count (${total}) may slow down the geometric solver. Consider increasing Tolerance, Min Segment, or Despeckle.`;
				warningEl.classList.remove('hidden');
			} else {
				warningEl.classList.add('hidden');
			}
		}
	}

	private applyConversion(): void {
		const image = this.currentImage;
		const result = this.latestResult;
		if (!image || !result || !this.postprocess || this.isTracing) return;
		const total = getTracePrimitiveCount(result.stats);
		if (total === 0) {
			showToast('No primitives detected with the current settings.');
			return;
		}

		const imageId = image.id;
		const settings = cloneTraceSettings(this.settings);
		let built: ReturnType<typeof buildTraceGeometry>;
		try {
			built = buildTraceGeometry(this.sketch, result, image, settings, this.postprocess);
		} catch (error) {
			showToast(error instanceof Error ? error.message : String(error));
			return;
		}
		this.close();
		this.sketch.selectEntities(built.entities, false);
		this.callbacks.onConverted(imageId);

		const constraintNote = built.constraints.added
			? ` with ${built.constraints.added} constraint${built.constraints.added === 1 ? '' : 's'}`
			: '';
		showToast(`Created ${built.entities.length} primitive${built.entities.length === 1 ? '' : 's'}${constraintNote}.`);
	}
}
