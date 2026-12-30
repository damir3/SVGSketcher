import type { DimensionCaption, IConstraint } from '../solver/types';
import type { SketchDocument } from './sketch';

export const captionParts = ['before', 'after', 'below'] as const;

/** Changes what a dimension says around its value. A part left out stays, and an empty one goes. */
export function setDimensionCaption(sketch: SketchDocument, constraint: IConstraint, change: DimensionCaption): void {
	const caption: DimensionCaption = { ...constraint.caption };
	for (const part of captionParts) {
		const text = change[part];
		if (text === undefined) continue;
		if (text.trim()) caption[part] = text;
		else delete caption[part];
	}
	// A step of its own: undoing it keeps the value and the place that were set just before.
	sketch.pushHistory(false);
	if (Object.keys(caption).length) constraint.caption = caption;
	else delete constraint.caption;
	sketch.notify();
}
