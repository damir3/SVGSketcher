import {
	CenterLinesConstraint,
	CenterlineConstraint,
	CenterMarkConstraint,
	isSameRadius,
	type CenterStroke,
} from '../solver/constraints';
import { addConstraint } from './constraintOperations';
import type { XY } from '../math/vector';
import { getSelectionCount } from './selection';
import type { SketchDocument } from './sketch';
import { allFrameParts } from './textFrames';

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

export function findCenterMark(sketch: SketchDocument, targetId: string): CenterMarkConstraint | undefined {
	return [...centerLines(sketch)].find(
		(each): each is CenterMarkConstraint => each instanceof CenterMarkConstraint && each.targetId === targetId
	);
}

/** A cross at a center. A curve has one, so adding it again changes it. */
export function addCenterMark(
	sketch: SketchDocument,
	targetId: string,
	{ extend, aroundId }: { extend?: number; aroundId?: string } = {}
): CenterMarkConstraint | null {
	const radius = (sketch.circles.get(targetId) ?? sketch.arcs.get(targetId))?.radius;
	const reach = extend ?? Math.min(usualExtension, (radius ?? Infinity) / 2);
	const old = findCenterMark(sketch, targetId);
	const id = old?.id ?? sketch.nextId('c_center_mark');
	return put(sketch, new CenterMarkConstraint(id, targetId, reach, aroundId), old);
}

/** Those of the points that are there for themselves, and not a part of a curve or a text. */
function separatePoints(sketch: SketchDocument, pointIds: Iterable<string>): string[] {
	const candidates = [...pointIds].filter(id => sketch.hasOwnPrimitive(id, 'point') && !sketch.isSplineHandlePoint(id));
	if (!candidates.length) return [];
	const parts = allFrameParts(sketch);
	for (const curve of sketch.getCurvePrimitives()) for (const id of curve.getPointIds(sketch)) parts.add(id);
	return candidates.filter(id => !parts.has(id));
}

export const isSeparatePoint = (sketch: SketchDocument, pointId: string): boolean =>
	separatePoints(sketch, [pointId]).length > 0;

/** Puts center marks on curves or points or takes them away, as one step to undo. */
export function setCenterMarks(sketch: SketchDocument, targetIds: string[], shown: boolean): void {
	const marks = marksByTarget(sketch);
	const changed = targetIds.filter(id => marks.has(id) !== shown);
	if (!changed.length) return;
	sketch.beginTransaction();
	for (const targetId of changed) {
		if (shown) {
			addCenterMark(sketch, targetId);
			continue;
		}
		// Nothing depends on a mark, so there is nothing to solve after each.
		const { id } = marks.get(targetId)!;
		sketch.constraints.delete(id);
		sketch.selection.constraintIds.delete(id);
	}
	sketch.commitTransaction(false);
}

function marksByTarget(sketch: SketchDocument): Map<string, CenterMarkConstraint> {
	const marks = new Map<string, CenterMarkConstraint>();
	for (const each of centerLines(sketch)) if (each instanceof CenterMarkConstraint) marks.set(each.targetId, each);
	return marks;
}

/** What is selected that has a center mark, and what can have one. */
export function selectedCenterMarks(sketch: SketchDocument): {
	/** Selected curves and points with a mark. */
	marked: string[];
	/** Selected curves and points that can have one, but do not. */
	unmarked: string[];
	/** Marks that can turn: those selected themselves and those of what is selected. */
	turnable: CenterMarkConstraint[];
} {
	const { pointIds, circleIds, arcIds, ellipseIds, ellipticalArcIds, constraintIds } = sketch.selection;
	const marks = marksByTarget(sketch);
	const targets = [...circleIds, ...arcIds, ...ellipseIds, ...ellipticalArcIds, ...pointIds];
	const marked = targets.filter(id => marks.has(id));
	const curves = targets.filter(id => !marks.has(id) && !pointIds.has(id));
	const points = [...pointIds].filter(id => !marks.has(id));
	const chosen = new Set(marked);
	return {
		marked,
		unmarked: [...curves, ...separatePoints(sketch, points)],
		turnable: [...marks.values()].filter(
			mark => (constraintIds.has(mark.id) || chosen.has(mark.targetId)) && mark.canTurn(sketch)
		),
	};
}

/** The mark of a hole and those of the other holes at the same distance from a center. */
export function centerMarkRing(
	sketch: SketchDocument,
	mark: CenterMarkConstraint,
	around?: XY
): CenterMarkConstraint[] {
	const distance = (each: CenterMarkConstraint) => (around && each.getCenter(sketch)?.distanceTo(around)) ?? Infinity;
	const radius = distance(mark);
	return [...marksByTarget(sketch).values()].filter(
		each =>
			each === mark ||
			// A mark that is turned to something else stays.
			(each.canTurn(sketch) && each.aroundId === mark.aroundId && isSameRadius(distance(each), radius))
	);
}

/** Turns center marks towards a point, or sets them upright without one, as one step to undo. */
export function turnCenterMarks(sketch: SketchDocument, marks: CenterMarkConstraint[], aroundId?: string): void {
	const around = aroundId === undefined ? undefined : sketch.getPoint(aroundId);
	// A mark at the very center has nowhere to turn.
	const changed = marks.filter(each => each.aroundId !== aroundId && (!around || each.isApartFrom(sketch, around)));
	if (!changed.length) return;
	sketch.beginTransaction();
	for (const { targetId, extend } of changed) addCenterMark(sketch, targetId, { extend, aroundId });
	sketch.commitTransaction(false);
}

function findCenterline(sketch: SketchDocument, firstId: string, secondId: string): CenterlineConstraint | undefined {
	return [...centerLines(sketch)].find(
		(each): each is CenterlineConstraint =>
			each instanceof CenterlineConstraint && each.entityIds.includes(firstId) && each.entityIds.includes(secondId)
	);
}

/** An axis through the centers of two curves or two points, or midway between two lines. */
export function addCenterline(
	sketch: SketchDocument,
	firstId: string,
	secondId: string,
	extend = usualExtension
): CenterlineConstraint | null {
	const old = findCenterline(sketch, firstId, secondId);
	const id = old?.id ?? sketch.nextId('c_centerline');
	return put(sketch, new CenterlineConstraint(id, firstId, secondId, extend), old);
}

/** Draws the axis of a pair or takes it away, as one step to undo. */
export function setCenterline(sketch: SketchDocument, [firstId, secondId]: CenterlinePair, shown: boolean): void {
	const old = findCenterline(sketch, firstId, secondId);
	if (shown === !!old) return;
	sketch.beginTransaction();
	if (old) sketch.removeConstraint(old.id);
	else addCenterline(sketch, firstId, secondId);
	sketch.commitTransaction(false);
}

export type CenterlinePair = [firstId: string, secondId: string];

/** The two selected things that can have an axis, when nothing else is selected, and whether it is there. */
export function selectedCenterline(sketch: SketchDocument): { pair: CenterlinePair; shown: boolean } | null {
	if (getSelectionCount(sketch) !== 2) return null;
	const { pointIds, lineIds, circleIds, arcIds, ellipseIds, ellipticalArcIds } = sketch.selection;
	const centers = [...circleIds, ...arcIds, ...ellipseIds, ...ellipticalArcIds, ...pointIds];
	const ids = lineIds.size ? [...lineIds] : centers;
	if (ids.length !== 2) return null;
	const isOwn = (id: string) =>
		id === 'origin' ||
		(sketch.hasOwnPrimitive(id) && !sketch.isSplineHandleLine(id) && !sketch.isSplineHandlePoint(id));
	if (!ids.every(isOwn)) return null;
	const pair: CenterlinePair = [ids[0], ids[1]];
	if (findCenterline(sketch, ...pair)) return { pair, shown: true };
	// Two centers at one place have no line through them.
	const trial = new CenterlineConstraint('trial', ...pair, usualExtension);
	return trial.getStrokes(sketch).length ? { pair, shown: false } : null;
}
