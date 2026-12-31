import { arrangeDimensions, dimensionPlacement } from '../automation/dimensionLayout';
import type { Viewport } from '../canvas/viewport';
import type { SketchDocument } from '../model/sketch';
import type { IConstraint } from '../solver/types';

/** Dimensions and leaders whose labels can be moved. */
export const hasLabel = (constraint: IConstraint) => constraint.isDimensional && !!constraint.moveLabelTo;

/**
 * Finds clear places for the selected dimensions, or for all when none is selected, as one step to undo.
 * They are clear when the whole sketch is in view, or on the paper if there is a sheet, whatever the zoom is now. Returns what to tell the user about it.
 */
export function arrangeForUser(sketch: SketchDocument, viewport: Viewport): string {
	const all = [...sketch.constraints.values()].filter(hasLabel);
	const selected = all.filter(({ id }) => sketch.selection.constraintIds.has(id));
	const chosen = selected.length ? selected : all;
	const bounds = sketch.getBoundingBox();
	const before = chosen.map(dimensionPlacement);
	sketch.beginTransaction();
	arrangeDimensions(sketch, chosen, bounds ? viewport.getTargetFit(bounds).zoom : undefined);
	const moved = chosen.filter((constraint, index) => dimensionPlacement(constraint) !== before[index]).length;
	if (!moved) {
		// A rollback would clear the selection, and the labels are where they were.
		sketch.discardTransaction();
		return selected.length ? 'The selected dimensions are in the best places' : 'All dimensions are in the best places';
	}
	sketch.commitTransaction(false);
	return `Arranged: ${moved} label${moved === 1 ? '' : 's'}`;
}
