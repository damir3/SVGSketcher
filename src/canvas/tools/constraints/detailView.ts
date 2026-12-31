import type { Vec2 } from '../../../math/vector';
import {
	detailAt,
	detailRadius,
	keepOnPaper,
	nextDetailLetter,
	usualDetailScale,
	withDetail,
} from '../../../model/detailViews';
import { paperToSketch, scaleFactor, sketchToPaper } from '../../../model/sheet';
import type { SketchDocument } from '../../../model/sketch';
import { COLORS, DASH_ARRAY, STROKE_WIDTH } from '../../styles';
import { createSvgElement } from '../../svg';
import { BaseTool } from '../base';
import type { ToolMouseEvent, ToolRenderContext } from '../types';

/** Less than this is a double click, not a part of the drawing. */
const LEAST_RADIUS_PX = 4;

/** Shows a round part of the drawing larger on the sheet: click its middle, its edge, and a place for the view. */
export class DetailViewTool extends BaseTool {
	readonly id = 'detail_view' as const;
	private center: Vec2 | null = null;
	private radius: number | null = null;

	override activate(ctx: Parameters<BaseTool['activate']>[0]): void {
		super.activate(ctx);
		ctx.sketch.clearSelection();
		ctx.showToast(
			ctx.sketch.sheet ? 'Click the middle of the part to enlarge' : 'Detail views are drawn on a sheet. Add one first.'
		);
	}

	override isBusy(): boolean {
		return this.center !== null;
	}

	/** Only the middle goes to a point of the drawing. */
	override shouldSnap(): boolean | 'no-grid' {
		return this.center ? false : 'no-grid';
	}

	shouldExitOnUndo(sketch: SketchDocument): boolean {
		return this.center !== null && !sketch.sheet;
	}

	override onMouseDown(e: ToolMouseEvent): void {
		const { sketch, viewport } = this.ctx;
		const { sheet } = sketch;
		if (!sheet) {
			this.ctx.showToast('Detail views are drawn on a sheet. Add one first.');
			return;
		}
		if (!this.center) {
			this.center = (e.effectiveWorld ?? e.world).clone();
			this.ctx.showToast('Click the edge of the part');
		} else if (this.radius === null) {
			const radius = this.center.distanceTo(e.world);
			if (radius * viewport.zoom < LEAST_RADIUS_PX) return;
			// As round a number as a pixel leaves room for.
			const digits = Math.min(12, Math.max(0, Math.ceil(Math.log10(viewport.zoom))));
			this.radius = Number(radius.toFixed(digits));
			this.ctx.showToast('Click a place for the view on the sheet');
		} else {
			const letter = nextDetailLetter(sheet);
			if (letter) {
				const { x, y } = sketchToPaper(sheet, e.world);
				const part = detailAt(sketch, this.center, this.radius);
				const detail = { letter, ...part, radius: this.radius, scale: usualDetailScale(sheet), x, y };
				sketch.setSheet(withDetail(sheet, letter, keepOnPaper(sheet, [detail]).details![0]));
			} else this.ctx.showToast('There are no more letters for details');
			this.cancel();
		}
		this.ctx.requestRender();
	}

	override renderPreview({ sketch, viewport, targetGroup, cursorWorld }: ToolRenderContext): void {
		const { sheet } = sketch;
		if (!this.center || !sheet) return;
		const circle = (center: Vec2, radius: number) => {
			const { x, y } = viewport.worldToScreen(center);
			createSvgElement(
				'circle',
				{
					cx: x,
					cy: y,
					r: radius * viewport.zoom,
					fill: 'none',
					stroke: COLORS.primary,
					'stroke-width': STROKE_WIDTH.normal,
					'stroke-dasharray': DASH_ARRAY.guideCircle,
				},
				targetGroup
			);
		};
		circle(this.center, this.radius ?? this.center.distanceTo(cursorWorld));
		if (this.radius === null) return;
		const view = { radius: this.radius, scale: usualDetailScale(sheet) };
		const [{ x, y }] = keepOnPaper(sheet, [
			{ ...view, letter: 'A', center: this.center, ...toPlace(sketchToPaper(sheet, cursorWorld)) },
		]).details!;
		circle(paperToSketch(sheet, { x, y }), detailRadius(view) / scaleFactor(sheet.scale));
	}

	override cancel(): void {
		this.center = null;
		this.radius = null;
		this.ctx?.renderer?.clearPreviews?.();
	}
}

const toPlace = ({ x, y }: Vec2) => ({ x, y });
