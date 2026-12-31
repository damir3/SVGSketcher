import type { XY } from '../math/vector';
import {
	type DrawingSheet,
	type PaperRect,
	paperSize,
	paperToSketch,
	scaleFactor,
	type SheetLayout,
	type SheetScale,
} from '../model/sheet';
import type { DrawnShapes } from '../model/drawnShapes';
import { entryText, SHEET_LABELS, type SheetParts, sheetParts } from '../model/titleBlock';
import { getFontSync } from './fonts';
import type { DrawingLineType } from '../model/lineTypes';
import { DIMENSION_FONT_SIZE, DRAWING_LINE_STYLES, STROKE_WIDTH } from './styles';
import { Viewport } from './viewport';

/** Sizes on the paper in millimeters: line widths of ISO 128, and text heights of ISO 3098. */
export const SHEET_LINE_WIDTH = 0.5;
const FRAME_WIDTH = 0.7;
const ZONE_LINE_WIDTH = 0.35;
const CELL_LINE_WIDTH = 0.25;
const DIMENSION_TEXT_HEIGHT = 3.5;
const ZONE_TEXT_HEIGHT = 3.5;
const LABEL_HEIGHT = 1.8;
/** From the top of a cell to its label. */
const LABEL_PADDING = 1;
/** A text in the middle of its cell is at least this far under the label. */
const LABEL_GAP = 2;
/** From the border of a cell to its text. */
const CELL_PADDING = 1.2;
/** Zones are about this long, counted from the middle of the frame. */
const ZONE_LENGTH = 50;
/** Letters that look like numbers do not name zones. */
const ZONE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const FONT = 'Arial';
/** Height of a capital letter, as a part of the font size. The fonts of dimensions are close to it too. */
const CAPITAL_HEIGHT = 0.716;
export const DIMENSION_CAPITAL_HEIGHT = CAPITAL_HEIGHT;
/** Texts too long for their place get narrower down to this, and then smaller. */
const NARROWEST = 0.7;

/** A view in which dimensions, always of the same size on the screen, are as large as they have to be on the paper. */
export function paperViewport(scale: SheetScale): Viewport {
	const view = new Viewport();
	view.zoom = ((DIMENSION_FONT_SIZE * CAPITAL_HEIGHT) / DIMENSION_TEXT_HEIGHT) * scaleFactor(scale);
	return view;
}

const round = (value: number) => Number(value.toFixed(3));
const escapeXml = (text: string) =>
	text
		// XML does not allow control characters in any form.
		.replace(/\p{Cc}/gu, ' ')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');

function textWidth(text: string, size: number): number {
	return getFontSync(FONT)?.getAdvanceWidth(text, size) ?? text.length * size * 0.6;
}

/** Lines of one width on the paper, in millimeters from its upper left corner with y down. */
export interface PaperLines {
	width: number;
	dash?: DrawingLineType;
	paths: { points: XY[]; closed: boolean }[];
}

export interface PaperText {
	text: string;
	/** The start of the line of text, or its middle. */
	x: number;
	y: number;
	centered: boolean;
	/** Height of the capital letters. */
	height: number;
	/** How much narrower than usual the letters are. */
	narrowing: number;
}

/** What is printed on a sheet, for any kind of file. */
export interface PaperDrawing {
	lines: PaperLines[];
	circles?: { x: number; y: number; radius: number; width: number }[];
	texts: PaperText[];
}

/** Lays a line of text so that it is no wider than its place. */
function fitText(
	text: string,
	{ x, y }: XY,
	height: number,
	{ maxWidth = Infinity, centered = false } = {}
): PaperText[] {
	if (!text) return [];
	let narrowing = Math.min(1, maxWidth / textWidth(text, height / CAPITAL_HEIGHT));
	if (narrowing < NARROWEST) {
		height *= narrowing / NARROWEST;
		narrowing = NARROWEST;
	}
	return [{ text, x, y, centered, height, narrowing }];
}

function textMarkup({ text, x, y, centered, height, narrowing }: PaperText): string {
	const place =
		narrowing < 1
			? `transform="translate(${round(x)} ${round(y)}) scale(${round(narrowing)} 1)"`
			: `x="${round(x)}" y="${round(y)}"`;
	const size = round(height / CAPITAL_HEIGHT);
	return `<text ${place} stroke="none" font-size="${size}"${centered ? ' text-anchor="middle"' : ''}>${escapeXml(text)}</text>`;
}

/** On the canvas, lines are as wide as those of the geometry at any zoom. */
function widthMarkup(width: number, dash: DrawingLineType | undefined, onScreen: boolean): string {
	const shown = onScreen ? (width / SHEET_LINE_WIDTH > 0.75 ? STROKE_WIDTH.normal : STROKE_WIDTH.thin) : width;
	const pattern =
		dash && DRAWING_LINE_STYLES[dash].dash.map(length => round(length * (onScreen ? 1 : SHEET_LINE_WIDTH)));
	return (
		`stroke-width="${shown}" fill="none"${pattern ? ` stroke-dasharray="${pattern.join(' ')}"` : ''}` +
		(onScreen ? ' vector-effect="non-scaling-stroke"' : '')
	);
}

function linesMarkup({ width, dash, paths }: PaperLines, onScreen = false): string {
	const d = paths
		.map(
			({ points, closed }) => `M${points.map(({ x, y }) => `${round(x)} ${round(y)}`).join('L')}${closed ? 'z' : ''}`
		)
		.join('');
	return `<path d="${d}" ${widthMarkup(width, dash, onScreen)} />`;
}

const rectPath = ({ x, y, width, height }: PaperRect) => `M${x} ${y}h${width}v${height}h${-width}z`;
const rectangle = ({ x, y, width, height }: PaperRect) => ({
	points: [
		{ x, y },
		{ x: x + width, y },
		{ x: x + width, y: y + height },
		{ x, y: y + height },
	],
	closed: true,
});
/** A line from a place, along x and along y. */
const stroke = (x: number, y: number, dx: number, dy: number) => ({
	points: [
		{ x, y },
		{ x: x + dx, y: y + dy },
	],
	closed: false,
});

/** Where one zone ends and the next begins along a side. What is left over goes to the first and the last. */
export function zoneBorders(length: number): number[] {
	const half = Math.max(1, Math.round(length / 2 / ZONE_LENGTH));
	const inner = Array.from({ length: 2 * half - 1 }, (_, i) => length / 2 + (i + 1 - half) * ZONE_LENGTH);
	return [0, ...inner, length];
}

/** The strip around the frame with letters down and numbers across, and the marks of the middle of each side. */
function drawZones(sheet: SheetLayout, { frame, zones, titleBlock }: SheetParts): PaperDrawing {
	if (!zones) return { lines: [], texts: [] };
	const [left, top] = [frame.x, frame.y];
	const [right, bottom] = [left + frame.width, top + frame.height];
	const outer = { x: left - zones, y: top - zones, width: frame.width + 2 * zones, height: frame.height + 2 * zones };
	// The smallest sheet has them on two sides only.
	const both = sheet.format !== 'A4';
	const paths = [rectangle(outer)];
	const texts: PaperText[] = [];
	const label = (text: string, x: number, y: number) =>
		texts.push(...fitText(text, { x, y: y + ZONE_TEXT_HEIGHT / 2 }, ZONE_TEXT_HEIGHT, { centered: true }));

	const across = zoneBorders(frame.width);
	across.slice(1).forEach((end, i) => {
		const middle = left + (across[i] + end) / 2;
		const border = i < across.length - 2 ? left + end : null;
		if (border !== null) paths.push(stroke(border, top - zones, 0, zones));
		label(String(i + 1), middle, top - zones / 2);
		if (!both) return;
		if (border !== null) paths.push(stroke(border, bottom, 0, zones));
		label(String(i + 1), middle, bottom + zones / 2);
	});
	const down = zoneBorders(frame.height);
	down.slice(1).forEach((end, i) => {
		const middle = top + (down[i] + end) / 2;
		const border = i < down.length - 2 ? top + end : null;
		if (border !== null) paths.push(stroke(right, border, zones, 0));
		label(ZONE_LETTERS[i], right + zones / 2, middle);
		if (!both) return;
		if (border !== null) paths.push(stroke(left - zones, border, zones, 0));
		label(ZONE_LETTERS[i], left - zones / 2, middle);
	});

	const [x, y] = [left + frame.width / 2, top + frame.height / 2];
	// They go on inside the frame, but not into the title block, where they would cross its texts.
	const upwards = x > titleBlock.x ? zones : 2 * zones;
	const leftwards = y > titleBlock.y ? zones : 2 * zones;
	const marks = [
		stroke(x, top - zones, 0, 2 * zones),
		stroke(x, bottom + zones, 0, -upwards),
		stroke(left - zones, y, 2 * zones, 0),
		stroke(right + zones, y, -leftwards, 0),
	];
	return {
		lines: [
			{ width: ZONE_LINE_WIDTH, paths },
			{ width: FRAME_WIDTH, paths: marks },
		],
		texts,
	};
}

/** From the top of cells to the line that their texts stand on, with the largest text in the middle. */
function rowBaseline(height: number, textHeight: number): number {
	const label = LABEL_PADDING + LABEL_HEIGHT;
	const top = (height - textHeight) / 2;
	// Where there is no room for that, the middle is that of the place under the labels.
	return (top >= label + LABEL_GAP ? top : (label + height - textHeight) / 2) + textHeight;
}

function drawTitleBlock(sheet: DrawingSheet, { titleBlock, cells }: SheetParts): PaperDrawing {
	const labels = SHEET_LABELS[sheet.language];
	const borders: PaperLines['paths'] = [];
	const texts: PaperText[] = [];
	for (const { entry, x, y, width, height, textHeight } of cells) {
		// Each cell draws the sides that it does not leave to the next one or to the border around all.
		if (y > titleBlock.y) borders.push(stroke(x, y, width, 0));
		if (x > titleBlock.x) borders.push(stroke(x, y, 0, height));
		const maxWidth = width - 2 * CELL_PADDING;
		const left = x + CELL_PADDING;
		// Texts side by side stand on one line, whatever their size.
		const row = cells.filter(cell => cell.y === y && cell.height === height);
		const baseline = y + rowBaseline(height, Math.max(...row.map(cell => cell.textHeight)));
		const written = fitText(entryText(sheet, entry), { x: left, y: baseline }, textHeight, { maxWidth });
		// A long text gets smaller. Alone in its row, it stays in the middle.
		if (row.length === 1) for (const text of written) text.y -= (textHeight - text.height) / 2;
		texts.push(
			...fitText(labels[entry], { x: left, y: y + LABEL_PADDING + LABEL_HEIGHT }, LABEL_HEIGHT, { maxWidth }),
			...written
		);
	}
	return {
		lines: [
			{ width: CELL_LINE_WIDTH, paths: borders },
			{ width: FRAME_WIDTH, paths: [rectangle(titleBlock)] },
		],
		texts,
	};
}

/** The frame, the zones and the title block. */
export function drawSheet(sheet: DrawingSheet): PaperDrawing {
	const parts = sheetParts(sheet);
	const [zones, titleBlock] = [drawZones(sheet, parts), drawTitleBlock(sheet, parts)];
	return {
		lines: [...zones.lines, { width: FRAME_WIDTH, paths: [rectangle(parts.frame)] }, ...titleBlock.lines],
		texts: [...zones.texts, ...titleBlock.texts],
	};
}

/** The same in the sketch, around the geometry in its real size. */
export const sheetShapes = (sheet: DrawingSheet): DrawnShapes => paperShapes(sheet, drawSheet(sheet));

/** What is on the paper, as shapes in the sketch. */
export function paperShapes(sheet: DrawingSheet, { lines, circles = [], texts }: PaperDrawing): DrawnShapes {
	const factor = scaleFactor(sheet.scale);
	return {
		paths: lines.flatMap(({ width, dash, paths }) =>
			paths.map(({ points, closed }) => ({
				points: points.map(point => paperToSketch(sheet, point)),
				closed,
				width,
				...(dash && { dash }),
			}))
		),
		arcs: circles.map(({ x, y, radius, width }) => ({
			center: paperToSketch(sheet, { x, y }),
			radius: radius / factor,
			from: 0,
			to: 2 * Math.PI,
			width,
		})),
		texts: texts.map(({ text, x, y, centered, height, narrowing }) => ({
			text,
			at: paperToSketch(sheet, { x, y }),
			height: height / factor,
			angle: 0,
			centered: centered ? 'across' : false,
			narrowing,
		})),
	};
}

/**
 * The frame, the zones and the title block as SVG markup in millimeters of paper, from its upper left corner.
 * All in one color, which can be a CSS variable.
 */
export function sheetMarkup(sheet: DrawingSheet, color: string): string {
	return drawingMarkup(drawSheet(sheet), color);
}

export function drawingMarkup({ lines, circles = [], texts }: PaperDrawing, color: string, onScreen = false): string {
	return (
		`<g stroke="${color}" fill="${color}" font-family="${FONT}, Helvetica, sans-serif">` +
		lines.map(each => linesMarkup(each, onScreen)).join('') +
		circles
			.map(
				({ x, y, radius, width }) =>
					`<circle cx="${round(x)}" cy="${round(y)}" r="${round(radius)}" ${widthMarkup(width, undefined, onScreen)} />`
			)
			.join('') +
		`${texts.map(textMarkup).join('')}</g>`
	);
}

/** The paper itself, to draw on the canvas under the sheet. */
export function paperMarkup(sheet: DrawingSheet, background: string, edge: string): string {
	const { width, height } = paperSize(sheet);
	const { titleBlock } = sheetParts(sheet);
	return (
		`<path d="${rectPath(titleBlock)}" fill="${background}" />` +
		`<path d="${rectPath({ x: 0, y: 0, width, height })}" fill="none" stroke="${edge}" vector-effect="non-scaling-stroke" />`
	);
}
