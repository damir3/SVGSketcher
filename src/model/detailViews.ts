import { AABB } from '../math/aabb';
import { Vec2, type XY } from '../math/vector';
import type { DrawingSheet, PaperRect, SheetLayout } from './sheet';
import { isSheetScale, SHEET_SCALES, type SheetScale } from './sheetFormats';
import type { SketchDocument } from './sketch';
import { sheetParts } from './titleBlock';

/** A round part of the drawing that the sheet shows once more, larger. */
export interface DetailView {
	/** Names it: a capital letter at the part, and at the view of it. */
	readonly letter: string;
	/** The middle of the part, in the sketch. */
	readonly center: XY;
	/** A point of the sketch that the part goes along with, and where the point was at that center. */
	readonly anchor?: { readonly id: string; readonly x: number; readonly y: number };
	/** Of the part, in the sketch. */
	readonly radius: number;
	readonly scale: SheetScale;
	/** The middle of the view on the paper, in millimeters from its upper left corner with y down. */
	readonly x: number;
	readonly y: number;
}

/** Letters of ISO 128, without those that look like numbers. */
const LETTERS = [...'ABCDEFGHJKLMNPQRSTUVWXYZ'];
export const MAX_DETAILS = LETTERS.length;
export const isDetailLetter = (value: unknown): value is string => LETTERS.includes(value as string);
/** From the edge of a view to the top of the letter over it, on the paper. */
export const DETAIL_CAPTION = 8;
/** Free paper around a view. */
const CLEARANCE = 4;
/** From one place to try to the next. */
const PLACE_STEP = 5;

const ratio = (scale: SheetScale): number => {
	const [paper, real] = scale.split(':').map(Number);
	return paper / real;
};
/** On the paper. */
export const detailRadius = ({ radius, scale }: Pick<DetailView, 'radius' | 'scale'>): number => radius * ratio(scale);

/** Details out of a file, without those that make no sense. */
export function readDetails(value: unknown): DetailView[] {
	if (!Array.isArray(value)) return [];
	const found = new Map<string, DetailView>();
	const isPlace = (place: unknown): place is XY =>
		Number.isFinite((place as XY | undefined)?.x) && Number.isFinite((place as XY | undefined)?.y);
	for (const item of value) {
		const { letter, center, anchor, radius, scale, x, y } = (item ?? {}) as Partial<DetailView>;
		if (!isDetailLetter(letter) || found.has(letter) || !isPlace(center) || !isPlace({ x, y })) continue;
		if (!Number.isFinite(radius) || !(radius! > 0) || !isSheetScale(scale)) continue;
		found.set(letter, {
			letter,
			center: { x: center.x, y: center.y },
			...(isPlace(anchor) && typeof anchor.id === 'string' && { anchor: { id: anchor.id, x: anchor.x, y: anchor.y } }),
			radius: radius!,
			scale,
			x: x!,
			y: y!,
		});
	}
	return [...found.values()];
}

/** Where the part is now that its point may have moved. */
export function detailCenter(sketch: Pick<SketchDocument, 'points'>, { center, anchor }: DetailView): Vec2 {
	const point = anchor && sketch.points.get(anchor.id);
	return point ? new Vec2(center.x + point.x - anchor.x, center.y + point.y - anchor.y) : Vec2.from(center);
}

/** A part of the drawing at a place. It goes along with the point that is nearest to its middle. */
export function detailAt(
	sketch: Pick<SketchDocument, 'points'>,
	{ x, y }: XY,
	radius: number
): Pick<DetailView, 'center' | 'anchor'> {
	const center = new Vec2(x, y);
	let [nearest, distance]: [DetailView['anchor'], number] = [undefined, radius];
	for (const point of sketch.points.values()) {
		const away = center.distanceTo(point);
		if (away <= distance) [nearest, distance] = [{ id: point.id, x: point.x, y: point.y }, away];
	}
	return { center: { x, y }, ...(nearest && { anchor: nearest }) };
}

/** Remembers where the parts are now, so that they stay there when their points go. */
export function settleDetails(sketch: SketchDocument): void {
	const { sheet } = sketch;
	if (!sheet?.details?.length) return;
	let changed = false;
	const details = sheet.details.map(detail => {
		const { anchor } = detail;
		if (!anchor) return detail;
		const point = sketch.points.get(anchor.id);
		if (point && point.x === anchor.x && point.y === anchor.y) return detail;
		changed = true;
		return { ...detail, ...detailAt(sketch, detailCenter(sketch, detail), detail.radius) };
	});
	// The same sheet as before is no change to undo.
	if (changed) sketch.sheet = { ...sheet, details };
}

export const findDetail = (sheet: DrawingSheet | null, letter: string | null | undefined): DetailView | undefined =>
	sheet?.details?.find(detail => detail.letter === letter);

/** Puts a detail on the sheet, in place of the one with its letter. Null takes that one away. */
export function withDetail(sheet: DrawingSheet, letter: string, detail: DetailView | null): DrawingSheet {
	const old = sheet.details ?? [];
	const index = old.findIndex(each => each.letter === letter);
	const details = detail
		? index < 0
			? [...old, detail]
			: old.map((each, i) => (i === index ? detail : each))
		: old.filter((_, i) => i !== index);
	const { details: _, ...rest } = sheet;
	return details.length ? { ...rest, details } : rest;
}

/** The sheet with one of its details moved by a way in the sketch: its part, or the view of it on the paper. */
export function moveDetail(
	sketch: Pick<SketchDocument, 'points'>,
	sheet: DrawingSheet,
	{ letter, isPart }: { letter: string; isPart: boolean },
	by: XY
): DrawingSheet {
	const detail = findDetail(sheet, letter);
	if (!detail) return sheet;
	if (isPart) {
		const center = detailCenter(sketch, detail).add(by);
		return withDetail(sheet, letter, { ...detail, ...detailAt(sketch, center, detail.radius) });
	}
	const factor = ratio(sheet.scale);
	return withDetail(sheet, letter, { ...detail, x: detail.x + by.x * factor, y: detail.y - by.y * factor });
}

export const nextDetailLetter = (sheet: DrawingSheet): string | undefined =>
	LETTERS.find(letter => !findDetail(sheet, letter));

/** The first scale that is at least twice that of the sheet. */
export function usualDetailScale(sheet: Pick<SheetLayout, 'scale'>): SheetScale {
	const larger = SHEET_SCALES.filter(scale => ratio(scale) >= 2 * ratio(sheet.scale));
	return larger.at(-1) ?? SHEET_SCALES[0];
}

/** Keeps the views on a sheet that has got smaller. */
export function keepOnPaper(
	layout: Pick<SheetLayout, 'format' | 'landscape' | 'standard'>,
	details: readonly DetailView[] | undefined
): Pick<DrawingSheet, 'details'> {
	if (!details?.length) return {};
	const { frame } = sheetParts(layout);
	const clamp = (value: number, from: number, length: number, radius: number) =>
		2 * radius > length ? from + length / 2 : Math.min(Math.max(value, from + radius), from + length - radius);
	return {
		details: details.map(detail => {
			const radius = detailRadius(detail);
			return {
				...detail,
				x: clamp(detail.x, frame.x, frame.width, radius),
				y: clamp(detail.y, frame.y, frame.height, radius),
			};
		}),
	};
}

/** A free place on the paper for a view, near its part. Null when there is none. */
export function findDetailPlace(
	sheet: DrawingSheet,
	{ letter, radius, scale }: Pick<DetailView, 'letter' | 'radius' | 'scale'>,
	/** On the paper: the middle of the part, and what the drawing takes. */
	part: XY,
	drawing: PaperRect | null
): XY | null {
	const { frame, titleBlock } = sheetParts(sheet);
	const size = detailRadius({ radius, scale });
	const box = (x: number, y: number, r: number) =>
		new AABB({ x: x - r, y: y - r - DETAIL_CAPTION }).addPoint({ x: x + r, y: y + r });
	const taken = [
		...[titleBlock, ...(drawing ? [drawing] : [])].map(({ x, y, width, height }) =>
			new AABB({ x, y }).addPoint({ x: x + width, y: y + height })
		),
		...(sheet.details ?? [])
			.filter(each => each.letter !== letter)
			.map(each => box(each.x, each.y, detailRadius(each))),
	];
	let [best, distance]: [XY | null, number] = [null, Infinity];
	const [left, top] = [frame.x + size + CLEARANCE, frame.y + size + CLEARANCE + DETAIL_CAPTION];
	const [right, bottom] = [frame.x + frame.width - size - CLEARANCE, frame.y + frame.height - size - CLEARANCE];
	for (let y = top; y <= bottom; y += PLACE_STEP) {
		for (let x = left; x <= right; x += PLACE_STEP) {
			const away = Math.hypot(x - part.x, y - part.y);
			if (away >= distance) continue;
			const { min, max } = box(x, y, size + CLEARANCE);
			if (taken.some(({ min: a, max: b }) => a.x < max.x && b.x > min.x && a.y < max.y && b.y > min.y)) continue;
			[best, distance] = [{ x, y }, away];
		}
	}
	return best;
}
