import { AABB } from '../math/aabb';
import { Vec2, type XY } from '../math/vector';
import { type DetailView, readDetails } from './detailViews';
import {
	SHEET_FIELDS,
	SHEET_FORMATS,
	SHEET_LANGUAGES,
	isSheetScale,
	SHEET_STANDARDS,
	type SheetField,
	type SheetFormat,
	type SheetLanguage,
	type SheetScale,
	type SheetStandard,
} from './sheetFormats';

export * from './sheetFormats';

/** What decides the size of the paper and what is on it. */
export interface SheetLayout {
	readonly format: SheetFormat;
	readonly landscape: boolean;
	readonly scale: SheetScale;
	readonly standard: SheetStandard;
	readonly language: SheetLanguage;
}

/**
 * The paper of an engineering drawing. The sketch keeps its real size, and the sheet is laid around it enlarged:
 * at 1:2 an A4 sheet takes 420 × 594 mm of the sketch. It is no geometry. A change makes a new one.
 */
export interface DrawingSheet extends SheetLayout {
	/** The lower left corner of the paper in the sketch. */
	readonly x: number;
	readonly y: number;
	readonly fields: Readonly<Partial<Record<SheetField, string>>>;
	/** Parts of the drawing that are shown larger, each with a letter of its own. */
	readonly details?: readonly DetailView[];
}

/** A place on the paper in millimeters from its upper left corner, with y down. */
export interface PaperRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** How much larger things are on the paper than they really are. */
export function scaleFactor(scale: SheetScale): number {
	const [paper, real] = scale.split(':').map(Number);
	return paper / real;
}

export function paperSize({ format, landscape }: Pick<SheetLayout, 'format' | 'landscape'>): {
	width: number;
	height: number;
} {
	const [short, long] = SHEET_FORMATS[format];
	return landscape ? { width: long, height: short } : { width: short, height: long };
}

/** The place of the paper in the sketch. */
export function sheetBounds(sheet: DrawingSheet): AABB {
	const { width, height } = paperSize(sheet);
	const factor = scaleFactor(sheet.scale);
	return new AABB(sheet).addPoint({ x: sheet.x + width / factor, y: sheet.y + height / factor });
}

export function sketchToPaper(sheet: DrawingSheet, point: XY): Vec2 {
	const factor = scaleFactor(sheet.scale);
	return new Vec2((point.x - sheet.x) * factor, paperSize(sheet).height - (point.y - sheet.y) * factor);
}

export function paperToSketch(sheet: DrawingSheet, point: XY): Vec2 {
	const factor = scaleFactor(sheet.scale);
	return new Vec2(sheet.x + point.x / factor, sheet.y + (paperSize(sheet).height - point.y) / factor);
}

/** Writes in the title block. An empty text leaves its place empty. */
export function withSheetField(sheet: DrawingSheet, field: SheetField, text: string): DrawingSheet {
	const { [field]: _, ...fields } = sheet.fields;
	const value = text.trim();
	return { ...sheet, fields: value ? { ...fields, [field]: value } : fields };
}

/** Takes a sheet from a file, which may hold anything. */
export function readSheet(value: unknown): DrawingSheet | null {
	if (!value || typeof value !== 'object') return null;
	const { format, landscape, scale, standard, language, x, y, fields, details } = value as Record<string, unknown>;
	const known = <T>(list: readonly T[], item: unknown, otherwise: T) =>
		list.includes(item as T) ? (item as T) : otherwise;
	if (!Object.hasOwn(SHEET_FORMATS, String(format)) || !isSheetScale(scale)) return null;
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
	const views = readDetails(details);
	const texts = (fields && typeof fields === 'object' ? fields : {}) as Record<string, unknown>;
	return {
		format: format as SheetFormat,
		landscape: landscape === true,
		scale,
		standard: known(SHEET_STANDARDS, standard, 'iso'),
		language: known(SHEET_LANGUAGES, language, 'en'),
		x: x as number,
		y: y as number,
		fields: Object.fromEntries(
			SHEET_FIELDS.flatMap(field => {
				const text = texts[field];
				return typeof text === 'string' && text.trim() ? [[field, text]] : [];
			})
		),
		...(views.length && { details: views }),
	};
}
