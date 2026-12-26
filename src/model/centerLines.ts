import {
	CenterLinesConstraint,
	CenterlineConstraint,
	CenterMarkConstraint,
	type CenterStroke,
} from '../solver/constraints';
import { addConstraint } from './constraintOperations';
import type { SketchDocument } from './sketch';

/** How far center lines usually go past a curve. Small curves get less. */
const usualExtension = 3;

export function* centerLines(sketch: SketchDocument): Generator<CenterLinesConstraint> {
	for (const constraint of sketch.constraints.values())
		if (constraint instanceof CenterLinesConstraint) yield constraint;
}

/** All center marks and axes as strokes. */
export const centerStrokes = (sketch: SketchDocument): CenterStroke[] =>
	[...centerLines(sketch)].flatMap(each => each.getStrokes(sketch));

/** Adds the lines, or puts them in place of those that are there for the same curves. */
function put<T extends CenterLinesConstraint>(sketch: SketchDocument, made: T, old: T | undefined): T | null {
	if (!made.getStrokes(sketch).length) return null;
	if (old) sketch.constraints.delete(old.id);
	return addConstraint(sketch, made) ? made : null;
}

/** A cross at a center. A curve has one, so adding it again changes it. */
export function addCenterMark(
	sketch: SketchDocument,
	targetId: string,
	{ extend, aroundId }: { extend?: number; aroundId?: string } = {}
): CenterMarkConstraint | null {
	const radius = (sketch.circles.get(targetId) ?? sketch.arcs.get(targetId))?.radius;
	const reach = extend ?? Math.min(usualExtension, (radius ?? Infinity) / 2);
	const old = [...centerLines(sketch)].find(
		(each): each is CenterMarkConstraint => each instanceof CenterMarkConstraint && each.targetId === targetId
	);
	const id = old?.id ?? sketch.nextId('c_center_mark');
	return put(sketch, new CenterMarkConstraint(id, targetId, reach, aroundId), old);
}

/** An axis through the centers of two curves or two points, or midway between two lines. */
export function addCenterline(
	sketch: SketchDocument,
	firstId: string,
	secondId: string,
	extend = usualExtension
): CenterlineConstraint | null {
	const old = [...centerLines(sketch)].find(
		(each): each is CenterlineConstraint =>
			each instanceof CenterlineConstraint && each.entityIds.includes(firstId) && each.entityIds.includes(secondId)
	);
	const id = old?.id ?? sketch.nextId('c_centerline');
	return put(sketch, new CenterlineConstraint(id, firstId, secondId, extend), old);
}
