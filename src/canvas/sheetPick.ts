import { type DrawingSheet, type PaperRect, scaleFactor, sketchToPaper } from '../model/sheet';
import { DETAIL_CAPTION, detailCenter, detailRadius } from '../model/detailViews';
import type { SketchDocument } from '../model/sketch';
import { sheetParts, type TitleBlockCell } from '../model/titleBlock';
import type { Vec2 } from '../math/vector';
import { LINE_DISTANCE_PX } from './distances';
import type { Viewport } from './viewport';

const isWithin = ({ x, y }: Vec2, rect: PaperRect, margin = 0) =>
	x >= rect.x - margin &&
	x <= rect.x + rect.width + margin &&
	y >= rect.y - margin &&
	y <= rect.y + rect.height + margin;

/** What of the sheet is under the pointer: the title block with one of its cells, or the frame. */
export function hitSheet(sheet: DrawingSheet, viewport: Viewport, screen: Vec2): { cell?: TitleBlockCell } | null {
	const place = sketchToPaper(sheet, viewport.screenToWorld(screen));
	const { frame, titleBlock, cells } = sheetParts(sheet);
	if (isWithin(place, titleBlock)) return { cell: cells.find(cell => isWithin(place, cell)) };
	const margin = (LINE_DISTANCE_PX / 2 / viewport.zoom) * scaleFactor(sheet.scale);
	return isWithin(place, frame, margin) && !isWithin(place, frame, -margin) ? {} : null;
}

/** The detail view under the pointer: the circle around its part in the drawing, or the view on the sheet. */
export function hitDetail(
	sketch: SketchDocument,
	viewport: Viewport,
	screen: Vec2
): { letter: string; isPart: boolean } | null {
	const { sheet } = sketch;
	if (!sheet?.details) return null;
	const world = viewport.screenToWorld(screen);
	const place = sketchToPaper(sheet, world);
	for (const detail of [...sheet.details].reverse()) {
		const { letter, radius } = detail;
		const edge = Math.abs(detailCenter(sketch, detail).distanceTo(world) - radius);
		if (edge * viewport.zoom <= LINE_DISTANCE_PX) return { letter, isPart: true };
		const size = detailRadius(detail);
		const caption = {
			x: detail.x - size / 2,
			y: detail.y - size - DETAIL_CAPTION,
			width: size,
			height: DETAIL_CAPTION,
		};
		if (place.distanceTo(detail) <= size || isWithin(place, caption)) return { letter, isPart: false };
	}
	return null;
}

/** Whether the user has clicked the sheet. It is no part of the selection, as it is not a part of the sketch. */
export class SheetPick {
	selected = false;
	/** The letter of the detail view that was clicked, and not the sheet itself. */
	detail: string | null = null;
	onChange?: () => void;

	set(selected: boolean, detail: string | null = null): void {
		if (selected === this.selected && detail === this.detail) return;
		this.selected = selected;
		this.detail = detail;
		this.onChange?.();
	}
}
