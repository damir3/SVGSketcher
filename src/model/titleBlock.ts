import { AABB } from '../math/aabb';
import {
	type DrawingSheet,
	type PaperRect,
	paperSize,
	type SheetField,
	type SheetLanguage,
	type SheetLayout,
	SHEET_SCALES,
	type SheetScale,
	type SheetStandard,
	scaleFactor,
} from './sheet';

/** What the sheet knows by itself. */
export type SheetFact = 'units' | 'scale' | 'format';
export type TitleBlockEntry = SheetField | SheetFact;

/** What is printed above each entry. To add a language, translate these after the standards in that language. */
export const SHEET_LABELS: Readonly<Record<SheetLanguage, Readonly<Record<TitleBlockEntry, string>>>> = {
	en: {
		title: 'Title',
		number: 'Drawing number',
		revision: 'Rev.',
		date: 'Date of issue',
		sheet: 'Sheet',
		owner: 'Legal owner',
		creator: 'Created by',
		checker: 'Checked by',
		approver: 'Approved by',
		material: 'Material',
		mass: 'Mass',
		tolerance: 'General tolerances',
		documentType: 'Document type',
		status: 'Document status',
		units: 'Units',
		scale: 'Scale',
		format: 'Size',
	},
};

export interface TitleBlockCell extends PaperRect {
	entry: TitleBlockEntry;
	/** Height of the capital letters. */
	textHeight: number;
}

/** How a standard lays out a sheet. To add a standard, describe it here. */
interface SheetTemplate {
	/** From the edges of the paper to the frame. */
	margins: { left: number; right: number; top: number; bottom: number };
	/** Width of the strip around the frame with letters and numbers to tell places by, or 0 without one. */
	zones: number;
	/** The title block is in the lower right corner of the frame. Its cells cover it without gaps. */
	titleBlock: { width: number; height: number; cells: TitleBlockCell[] };
}

const cell = (
	entry: TitleBlockEntry,
	[x, y]: [number, number],
	[width, height]: [number, number],
	textHeight = 2.5
): TitleBlockCell => ({ entry, x, y, width, height, textHeight });

const SHEET_TEMPLATES: Readonly<Record<SheetStandard, SheetTemplate>> = {
	/** The frame of ISO 5457 and a title block with the data of ISO 7200. */
	iso: {
		margins: { left: 20, right: 10, top: 10, bottom: 10 },
		zones: 5,
		titleBlock: {
			width: 180,
			height: 48,
			cells: [
				cell('material', [0, 0], [50, 9]),
				cell('tolerance', [50, 0], [50, 9]),
				cell('mass', [100, 0], [20, 9]),
				cell('units', [120, 0], [15, 9]),
				cell('scale', [135, 0], [23, 9], 3.5),
				cell('format', [158, 0], [22, 9], 3.5),
				cell('creator', [0, 9], [45, 9]),
				cell('checker', [0, 18], [45, 9]),
				cell('approver', [0, 27], [45, 9]),
				cell('documentType', [45, 9], [70, 9]),
				cell('status', [115, 9], [65, 9]),
				cell('title', [45, 18], [135, 18], 5),
				cell('owner', [0, 36], [60, 12], 3.5),
				cell('number', [60, 36], [55, 12], 5),
				cell('revision', [115, 36], [20, 12], 3.5),
				cell('date', [135, 36], [23, 12]),
				cell('sheet', [158, 36], [22, 12], 3.5),
			],
		},
	},
};

/** A frame of paper around the drawing, with its title block. */
export interface SheetParts {
	frame: PaperRect;
	zones: number;
	titleBlock: PaperRect;
	cells: TitleBlockCell[];
}

export function sheetParts(sheet: Pick<SheetLayout, 'format' | 'landscape' | 'standard'>): SheetParts {
	const { margins, zones, titleBlock } = SHEET_TEMPLATES[sheet.standard];
	const paper = paperSize(sheet);
	const frame = {
		x: margins.left,
		y: margins.top,
		width: paper.width - margins.left - margins.right,
		height: paper.height - margins.top - margins.bottom,
	};
	const { width, height } = titleBlock;
	const [x, y] = [frame.x + frame.width - width, frame.y + frame.height - height];
	return {
		frame,
		zones,
		titleBlock: { x, y, width, height },
		cells: titleBlock.cells.map(cell => ({ ...cell, x: x + cell.x, y: y + cell.y })),
	};
}

export function isSheetField(entry: TitleBlockEntry): entry is SheetField {
	return entry !== 'units' && entry !== 'scale' && entry !== 'format';
}

export function entryText(sheet: DrawingSheet, entry: TitleBlockEntry): string {
	if (entry === 'units') return 'mm';
	return entry === 'scale' || entry === 'format' ? sheet[entry] : (sheet.fields[entry] ?? '');
}

/** What is already filled in on a new sheet: today, by the clock of the user, as ISO 8601 writes it. */
export function newSheetFields(): DrawingSheet['fields'] {
	const now = new Date();
	const part = (value: number) => String(value).padStart(2, '0');
	return { date: `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())}`, sheet: '1/1' };
}

/** Free paper between the drawing and the lines of the sheet. */
const CLEARANCE = 5;

/** Places for the drawing beside the title block: above it, and to its left. */
function drawingAreas(layout: SheetLayout): PaperRect[] {
	const { frame, titleBlock } = sheetParts(layout);
	const [x, y] = [frame.x + CLEARANCE, frame.y + CLEARANCE];
	const [width, height] = [frame.width - 2 * CLEARANCE, frame.height - 2 * CLEARANCE];
	return [
		{ x, y, width, height: height - titleBlock.height },
		{ x, y, width: width - titleBlock.width, height },
	].filter(area => area.width > 0 && area.height > 0);
}

/** The size of the drawing at a scale. Its dimensions take more of it at a smaller one, as their text keeps its size. */
export type MeasureDrawing = (scale: SheetScale) => AABB | null;

export interface SheetPlace {
	x: number;
	y: number;
	/** Whether the drawing has room beside the title block. */
	fits: boolean;
}

/** Lays the sheet so that the drawing is in the middle of its free part. */
export function placeSheet(layout: SheetLayout, bounds: AABB | null): SheetPlace {
	const factor = scaleFactor(layout.scale);
	const { min, max } = bounds ?? new AABB({ x: 0, y: 0 });
	const [width, height] = [(max.x - min.x) * factor, (max.y - min.y) * factor];
	const areas = drawingAreas(layout);
	const fitting = areas.find(area => width <= area.width && height <= area.height);
	const area = fitting ?? areas[0];
	const paper = paperSize(layout);
	return {
		x: (min.x + max.x) / 2 - (area.x + area.width / 2) / factor,
		y: (min.y + max.y) / 2 - (paper.height - area.y - area.height / 2) / factor,
		fits: fitting !== undefined,
	};
}

/** The largest scale at which the drawing fits, but life size at most for an empty one. */
export function findScale(layout: Omit<SheetLayout, 'scale'>, measure: MeasureDrawing): SheetScale {
	if (!measure('1:1')) return '1:1';
	return SHEET_SCALES.find(scale => placeSheet({ ...layout, scale }, measure(scale)).fits) ?? SHEET_SCALES.at(-1)!;
}
