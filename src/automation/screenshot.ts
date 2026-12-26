import { SVGRenderer } from '../canvas/renderer';
import { SVG_NS } from '../canvas/styles';
import { Viewport } from '../canvas/viewport';
import { AABB } from '../math/aabb';
import type { SketchDocument } from '../model/sketch';
import { getTheme } from '../theme/themeController';
import { resolveCanvasColorVariables } from '../theme/themes';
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

/** Draws the sketch apart from the canvas, so that the view of the user stays as it is. */
export async function takeScreenshot(
	sketch: SketchDocument,
	current: Viewport,
	{ view, area, maxSize, dimensions, constraints, grid }: ScreenshotOptions
): Promise<Screenshot> {
	const svg = document.createElementNS(SVG_NS, 'svg');
	// Labels are placed by their size, which only an element of the page has.
	svg.style.cssText = 'position: fixed; left: -10000px; top: 0; pointer-events: none;';
	document.body.appendChild(svg);
	try {
		const renderer = new SVGRenderer(svg);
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
			const bounds = sketch.getBoundingBox() ?? emptySketch;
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
		renderer.render(sketch, shown, { showGrid: grid, showConstraints: dimensions || constraints });

		const copy = svg.cloneNode(true) as SVGSVGElement;
		copy.removeAttribute('style');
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
		const picture = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`);
		const canvas = document.createElement('canvas');
		Object.assign(canvas, pixels);
		const context = canvas.getContext('2d');
		if (!context) throw new AgentError('unavailable', 'The browser cannot make pictures.');
		context.fillStyle = theme.canvas.background;
		context.fillRect(0, 0, pixels.width, pixels.height);
		context.drawImage(picture, 0, 0, pixels.width, pixels.height);
		return { data: canvas.toDataURL('image/png').replace(/^[^,]*,/, ''), ...pixels };
	} finally {
		svg.remove();
	}
}
