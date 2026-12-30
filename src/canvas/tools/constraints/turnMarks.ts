import { centerMarkRing, selectedCenterMarks, turnCenterMarks } from '../../../model/centerLines';
import { getSelectionCount } from '../../../model/selection';
import type { SketchDocument } from '../../../model/sketch';
import type { CenterMarkConstraint } from '../../../solver/constraints';
import { BaseTool } from '../base';
import { findHoverTarget, type FindHoverTargetOptions, type HoverTarget } from '../hoverTarget';
import type { ToolMouseEvent } from '../types';

/** Turns the selected center marks towards the center that is clicked. A single one brings its ring of holes along. */
export class TurnMarksTool extends BaseTool {
	readonly id = 'turn_marks' as const;
	private markIds: string[] = [];
	private withRing = false;

	override activate(ctx: Parameters<BaseTool['activate']>[0]): void {
		super.activate(ctx);
		this.markIds = selectedCenterMarks(ctx.sketch).turnable.map(({ id }) => id);
		this.withRing = getSelectionCount(ctx.sketch) === 1;
		ctx.showToast(this.withRing ? 'Click the center of the ring of holes' : 'Click the center to turn the marks to');
	}

	shouldExitOnUndo(sketch: SketchDocument): boolean {
		return !this.getMarks(sketch).length;
	}

	override shouldSnap(): boolean {
		return false;
	}

	override isHighlightEnabled(): boolean {
		return true;
	}

	override canHighlight(target: HoverTarget): boolean {
		return this.centerOf(target) !== null;
	}

	override getHoverTargetOptions(): FindHoverTargetOptions {
		return { allowAxes: false, allowConstraints: false };
	}

	override onMouseDown(e: ToolMouseEvent): void {
		const { sketch } = this.ctx;
		const target = findHoverTarget(this.ctx, e.screen, undefined, this.getHoverTargetOptions());
		const centerId = target && this.centerOf(target);
		if (!centerId) return;
		const marks = this.getMarks(sketch);
		turnCenterMarks(
			sketch,
			this.withRing ? centerMarkRing(sketch, marks[0], sketch.getPoint(centerId)) : marks,
			centerId
		);
		this.ctx.setTool('select');
	}

	private getMarks(sketch: SketchDocument): CenterMarkConstraint[] {
		return this.markIds.flatMap(id => (sketch.constraints.get(id) as CenterMarkConstraint | undefined) ?? []);
	}

	/** The point to turn to: the target itself or the center of a round curve, but not the place of the only mark. */
	private centerOf({ id }: HoverTarget): string | null {
		const { sketch } = this.ctx;
		if (id !== 'origin' && !sketch.hasOwnPrimitive(id)) return null;
		const curve =
			sketch.circles.get(id) ?? sketch.arcs.get(id) ?? sketch.ellipses.get(id) ?? sketch.ellipticalArcs.get(id);
		const centerId = curve?.centerId ?? id;
		const center = sketch.getPoint(centerId);
		return center && this.getMarks(sketch).some(mark => mark.isApartFrom(sketch, center)) ? centerId : null;
	}
}
