import {
	type DrawingSheet,
	type PaperRect,
	paperSize,
	paperToSketch,
	sketchToPaper,
	type SheetFormat,
	type SheetLayout,
	sheetBounds,
	SHEET_FIELDS,
	withSheetField,
} from '../model/sheet';
import { Vec2 } from '../math/vector';
import {
	detailAt,
	detailCenter,
	detailRadius,
	findDetail,
	findDetailPlace,
	keepOnPaper,
	nextDetailLetter,
	usualDetailScale,
	withDetail,
} from '../model/detailViews';
import type { SketchDocument } from '../model/sketch';
import { findScale, newSheetFields, placeSheet } from '../model/titleBlock';
import { measureOnPaper } from './dimensionLayout';
import type { SketchOperation } from './protocol';
import { place } from './sketchReport';

type SetDetail = Extract<SketchOperation, { op: 'set_detail' }>;
type SetSheet = Extract<SketchOperation, { op: 'set_sheet' }>;

/** Lays a sheet of paper around the drawing, or changes the one that is there. */
export function setSheet(sketch: SketchDocument, operation: SetSheet): void {
	const { format, orientation, scale, at, fields, remove } = operation;
	const old = sketch.sheet;
	if (remove) {
		if (!old) throw new Error('There is no sheet to remove.');
		if (Object.values(operation).filter(value => value !== undefined).length > 2) throw new Error('remove goes alone.');
		sketch.setSheet(null);
		return;
	}
	if (!old && !format) throw new Error('There is no sheet yet. A new one needs format.');
	const size: SheetFormat = format ?? old!.format;
	const paper = {
		format: size,
		// The smallest sheet is used upright, and the others lying.
		landscape: orientation ? orientation === 'landscape' : (old?.landscape ?? size !== 'A4'),
		standard: old?.standard ?? 'iso',
		language: old?.language ?? 'en',
	} as const;
	const measure = (at: SheetLayout['scale']) => measureOnPaper(sketch, at);
	const wanted = scale ?? old?.scale ?? 'auto';
	const layout: SheetLayout = { ...paper, scale: wanted === 'auto' ? findScale(paper, measure) : wanted };
	const same = old && old.format === size && old.landscape === paper.landscape && old.scale === layout.scale;
	const { x, y } = at
		? { x: at[0], y: at[1] }
		: same && scale !== 'auto'
			? old
			: placeSheet(layout, measure(layout.scale));
	let sheet: DrawingSheet = {
		...layout,
		x,
		y,
		fields: old?.fields ?? newSheetFields(),
		...keepOnPaper(layout, old?.details),
	};
	for (const field of SHEET_FIELDS) {
		const text = fields?.[field];
		if (text !== undefined) sheet = withSheetField(sheet, field, text);
	}
	sketch.setSheet(sheet);
}

/** Shows a round part of the drawing larger on the sheet, or changes or removes such a view. */
export function setDetail(sketch: SketchDocument, operation: SetDetail): void {
	const { letter: name, center, radius, scale, at, remove } = operation;
	const { sheet } = sketch;
	if (!sheet) throw new Error('Detail views are on a sheet, and there is none. Add one with set_sheet.');
	const old = findDetail(sheet, name);
	if (remove) {
		if (!old) throw new Error(name ? `There is no detail ${name}.` : 'remove needs the letter of the detail.');
		sketch.setSheet(withDetail(sheet, old.letter, null));
		return;
	}
	const letter = name ?? nextDetailLetter(sheet);
	if (!letter) throw new Error('There are no more letters for details.');
	if (!old && (!center || !radius)) throw new Error('A new detail needs center and radius.');
	const size = radius ?? old!.radius;
	const part = center
		? detailAt(sketch, new Vec2(...center), size)
		: detailAt(sketch, detailCenter(sketch, old!), size);
	const view = { letter, radius: size, scale: scale ?? old?.scale ?? usualDetailScale(sheet) };
	const isSameSize = old && old.radius === size && old.scale === view.scale;
	const place = at
		? sketchToPaper(sheet, new Vec2(...at))
		: isSameSize
			? old
			: findDetailPlace(sheet, view, sketchToPaper(sheet, part.center), drawingOnPaper(sketch, sheet));
	if (!place)
		throw new Error(
			`There is no free place on the sheet for a view ${Math.ceil(2 * detailRadius(view))} mm wide. Take a larger sheet, a smaller scale or radius, or give at.`
		);
	sketch.setSheet(withDetail(sheet, letter, { ...view, ...part, x: place.x, y: place.y }));
}

function drawingOnPaper(sketch: SketchDocument, sheet: DrawingSheet): PaperRect | null {
	const bounds = measureOnPaper(sketch, sheet.scale);
	if (!bounds) return null;
	const [a, b] = [bounds.min, bounds.max].map(point => sketchToPaper(sheet, point));
	return { x: a.x, y: b.y, width: b.x - a.x, height: a.y - b.y };
}

/** The sheet as an agent reads it, or nothing without one. */
export function sheetReport(sketch: SketchDocument) {
	const { sheet } = sketch;
	if (!sheet) return {};
	const { format, landscape, scale, fields, details } = sheet;
	const { width, height } = paperSize(sheet);
	const { min, max } = sheetBounds(sheet);
	return {
		sheet: {
			format,
			orientation: landscape ? 'landscape' : 'portrait',
			scale,
			page: [width, height],
			covers: [place(min), place(max)],
			drawingFits: placeSheet(sheet, measureOnPaper(sketch, scale)).fits,
			fields,
			...(details && {
				details: details.map(detail => ({
					letter: detail.letter,
					center: place(detailCenter(sketch, detail)),
					radius: Number(detail.radius.toFixed(4)),
					scale: detail.scale,
					at: place(paperToSketch(sheet, detail)),
				})),
			}),
		},
	};
}
