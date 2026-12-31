import { exportPage } from '../canvas/paperExport';
import { SVGRenderer } from '../canvas/renderer';
import { COLORS, SVG_NS } from '../canvas/styles';
import { Viewport } from '../canvas/viewport';
import { AABB } from '../math/aabb';
import { ORIGIN } from '../math/vector';
import { getCurveBounds, selectEntities, type SelectableEntityType } from '../model/selection';
import { paperSize } from '../model/sheet';
import type { SketchDocument } from '../model/sketch';
import { getTheme } from '../theme/themeController';
import { resolveCanvasColorVariables } from '../theme/themes';
import type { Draft } from './host';
import { AgentError, type Screenshot, type ScreenshotOptions } from './protocol';

/** Around the sketch, for its dimensions. In pixels. */
const margin = 32;
/** The picture of a long thin sketch is no thinner than this part of its length. */
const thinnest = 0.4;
const emptySketch = AABB.fromPoints([
	{ x: -50, y: -50 },
	{ x: 50, y: 50 },
]);

/** What the style sheet gives the canvas. The picture is a document of its own, without it. */
const canvasStyle = `
	.visible-point { stroke-width: 1.3px; }
	.constraint-badge rect { stroke-width: 1px; }
	.visible-spline-handle { stroke-width: 1.5px; }
	.grid-label {
		dominant-baseline: central;
		font: 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
		fill: var(--canvas-grid-label);
		paint-order: stroke fill;
		stroke: var(--canvas-background);
		stroke-width: 3px;
		stroke-linejoin: round;
	}
`;

function aroundBounds({ min, max }: AABB, maxSize: number, padding: number, thin: number): Viewport {
	const [width, height] = [Math.max(max.x - min.x, 1e-3), Math.max(max.y - min.y, 1e-3)];
	const longest = Math.max(width, height);
	const side = (length: number) => Math.max(Math.round(maxSize * Math.max(length / longest, thin)), 64);
	const view = new Viewport(side(width), side(height));
	view.zoom = Math.min((view.width - 2 * padding) / width, (view.height - 2 * padding) / height);
	view.panX = view.width / 2 - ((min.x + max.x) / 2) * view.zoom;
	view.panY = view.height / 2 + ((min.y + max.y) / 2) * view.zoom;
	return view;
}

async function dataUrl(url: string): Promise<string> {
	const blob = await (await fetch(url)).blob();
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

function loadImage(source: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => reject(new AgentError('failed', 'The browser could not draw the picture.'));
		image.src = source;
	});
}

async function toPicture(
	markup: string,
	pixels: { width: number; height: number },
	background: string
): Promise<Screenshot> {
	const picture = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`);
	const canvas = document.createElement('canvas');
	Object.assign(canvas, pixels);
	const context = canvas.getContext('2d');
	if (!context) throw new AgentError('unavailable', 'The browser cannot make pictures.');
	context.fillStyle = background;
	context.fillRect(0, 0, pixels.width, pixels.height);
	context.drawImage(picture, 0, 0, pixels.width, pixels.height);
	return { data: canvas.toDataURL('image/png').replace(/^[^,]*,/, ''), ...pixels };
}

/** Points out what changed as if it were selected. A selected pattern would show its handles, so its copies do. */
function selectChanged({ sketch, changed }: Draft): void {
	const items = changed.flatMap((id): { id: string; type: SelectableEntityType }[] => {
		if (sketch.texts.has(id)) return [{ id, type: 'text' }];
		const constraint = sketch.constraints.get(id);
		if (constraint) return constraint.type.endsWith('_pattern') ? [] : [{ id, type: 'constraint' }];
		const type = sketch.getPrimitive(id)?.type;
		return type ? [{ id, type }] : [];
	});
	selectEntities(sketch, items);
}

/** Draws the sketch, or what an edit would make of it, apart from the canvas, so that the view of the user stays as it is. */
export async function takeScreenshot(
	open: SketchDocument,
	current: Viewport,
	{ view, area, maxSize, dimensions, constraints, grid, images }: ScreenshotOptions,
	draft?: Draft
): Promise<Screenshot> {
	const sketch = draft?.sketch ?? open;
	if (view === 'sheet' && !area && !sketch.sheet)
		throw new AgentError('invalid_request', 'The drawing has no sheet of paper yet. Add one with set_sheet.');
	const removed = (draft?.removed ?? []).flatMap(id => (open.hasOwnPrimitive(id) ? [open.getPrimitive(id)!] : []));
	if (draft) selectChanged(draft);
	const svg = document.createElementNS(SVG_NS, 'svg');
	// Labels are placed by their size, which only an element of the page has.
	svg.style.cssText = 'position: fixed; left: -10000px; top: 0; pointer-events: none;';
	document.body.appendChild(svg);
	try {
		const renderer = new SVGRenderer(svg);
		if (view === 'sheet' && !area) {
			const { width, height } = paperSize(sketch.sheet!);
			const scale = maxSize / Math.max(width, height);
			const pixels = { width: Math.round(width * scale), height: Math.round(height * scale) };
			const page = exportPage(renderer, sketch)!.replace(
				/width="[^"]*" height="[^"]*"/,
				`width="${pixels.width}" height="${pixels.height}"`
			);
			return await toPicture(page, pixels, '#ffffff');
		}
		renderer.setConstraintBadgesVisible(constraints);
		renderer.setDimensionsVisible(dimensions);
		let shown: Viewport;
		let scale = 1;
		if (area) {
			const [a, b] = area.map(([x, y]) => ({ x, y }));
			shown = aroundBounds(new AABB(a).addPoint(b), maxSize, 0, 0);
		} else if (view === 'current') {
			shown = new Viewport(current.width, current.height);
			const { panX, panY, zoom } = current;
			Object.assign(shown, { panX, panY, zoom });
			scale = maxSize / Math.max(shown.width, shown.height);
		} else {
			const gone = getCurveBounds(open, removed);
			let bounds = sketch.getBoundingBox(images) ?? gone ?? emptySketch;
			if (gone) bounds = new AABB(bounds.min).addPoint(bounds.max).addPoint(gone.min).addPoint(gone.max);
			shown = aroundBounds(bounds, maxSize, margin, thinnest);
			const labels = dimensions ? renderer.exportDimensions(sketch, shown)?.bounds : undefined;
			if (labels) {
				const all = new AABB(bounds.min).addPoint(bounds.max).addPoint(labels.min).addPoint(labels.max);
				shown = aroundBounds(all, maxSize, margin, thinnest);
			}
		}
		const { width, height } = shown;
		svg.setAttribute('width', String(width));
		svg.setAttribute('height', String(height));
		renderer.render(sketch, shown, {
			showGrid: grid,
			showConstraints: dimensions || constraints,
			hideTextGizmos: Boolean(draft),
		});
		if (removed.length) {
			const ids = new Set(removed.map(({ id }) => id));
			const still = { x: 0, y: 0, angle: 0, scale: 1 };
			renderer.renderTransformPreview(open, shown, ids, ORIGIN.clone(), still, renderer.previewGroup, COLORS.delete);
		}

		const copy = svg.cloneNode(true) as SVGSVGElement;
		copy.removeAttribute('style');
		if (!images) copy.querySelectorAll('[data-image-id]').forEach(image => image.remove());
		copy.setAttribute('viewBox', `0 0 ${width} ${height}`);
		const pixels = { width: Math.round(width * scale), height: Math.round(height * scale) };
		copy.setAttribute('width', String(pixels.width));
		copy.setAttribute('height', String(pixels.height));
		const style = document.createElementNS(SVG_NS, 'style');
		style.textContent = canvasStyle;
		copy.prepend(style);
		await Promise.all(
			Array.from(copy.querySelectorAll('image')).map(async image => {
				const href = image.getAttribute('href');
				if (href) image.setAttribute('href', await dataUrl(href));
			})
		);

		const theme = getTheme();
		const markup = resolveCanvasColorVariables(new XMLSerializer().serializeToString(copy), theme);
		return await toPicture(markup, pixels, theme.canvas.background);
	} finally {
		svg.remove();
	}
}
