import { type DimensionFootprint, type LabelBox, partInLabel } from '../canvas/dimensionGeometry';
import { paperViewport } from '../canvas/sheetDrawing';
import { Viewport } from '../canvas/viewport';
import { AABB } from '../math/aabb';
import { createCurvePath } from '../math/curvePath';
import { Vec2 } from '../math/vector';
import type { SheetScale } from '../model/sheet';
import type { SketchDocument } from '../model/sketch';
import { centerStrokes } from '../model/centerLines';
import { findSketchRegions } from '../math/regions';
import { hatchedRegions } from '../model/hatching';
import { allFrameParts } from '../model/textFrames';
import { AngleConstraint } from '../solver/constraints/angle';
import type { IConstraint } from '../solver/types';
import type { Coordinates } from './protocol';

type Segment = [Vec2, Vec2];

/** Text keeps its size on the screen, so places are found for the whole sketch in a window of about this size. */
const screen = { width: 1200, height: 900, margin: 120 };
/** From the sketch to the first dimension line, and from one to the next. In pixels. */
const firstRow = 30;
const nextRow = 26;
const rows = 6;
/** Lines closer than this read as one. */
const tooClose = 12;
const maxPasses = 4;
/** With more dimensions than this, their first places have to do: looking again would hold the page for seconds. */
const manyDimensions = 80;
/** What makes a place worse. */
const cost = {
	labelOnLabel: 400,
	labelOnLine: 150,
	labelOnCurve: 90,
	labelOnAxis: 25,
	linesTogether: 80,
	lineOnCurve: 60,
	linesCross: 30,
	extensionsCross: 6,
	lineCrossesCurve: 8,
	extensionCrossesCurve: 3,
	arcExtended: 25,
	amongCurves: 20,
	onHatching: 20,
	offCenter: 8,
	outsideArrows: 14,
	outsideForNothing: 50,
	pixel: 0.07,
};

/** The fields by which dimensions keep where their labels are. */
const placementFields = [
	'offset',
	'labelPosition',
	'leaderAngle',
	'leaderOffset',
	'labelRadius',
	'arcRadius',
	'labelWorld',
] as const;

export function dimensionPlacement(constraint: IConstraint): string {
	if (!constraint.isDimensional) return '';
	const fields = constraint as unknown as Record<string, unknown>;
	// Putting a label back where it was may change the last digits.
	return JSON.stringify(
		placementFields.map(name => fields[name] ?? null),
		(_, value) => (typeof value === 'number' ? Number(value.toFixed(5)) + 0 : value)
	);
}

function layoutView(sketch: SketchDocument, maxZoom = Infinity): Viewport {
	const { width, height, margin } = screen;
	const view = new Viewport(width, height);
	const bounds = sketch.getBoundingBox(false);
	if (!bounds) return view;
	const { min, max } = bounds;
	view.zoom = Math.min(
		(width - 2 * margin) / Math.max(max.x - min.x, 1e-3),
		(height - 2 * margin) / Math.max(max.y - min.y, 1e-3),
		maxZoom
	);
	view.panX = width / 2 - ((min.x + max.x) / 2) * view.zoom;
	view.panY = height / 2 + ((min.y + max.y) / 2) * view.zoom;
	return view;
}

/** What the drawing takes with its dimensions, in the sketch, when it is printed at this scale. */
export function measureOnPaper(sketch: SketchDocument, scale: SheetScale): AABB | null {
	const bounds = sketch.getBoundingBox(false);
	if (!bounds) return null;
	const view = paperViewport(scale);
	const all = new AABB(bounds.min).addPoint(bounds.max);
	for (const constraint of sketch.constraints.values()) {
		if (!constraint.isDimensional || sketch.isSplineInternalConstraint(constraint)) continue;
		const footprint = constraint.getFootprint?.(sketch, view);
		if (!footprint) continue;
		const { min, max } = take(footprint).box;
		all.addPoint(view.screenToWorld(min)).addPoint(view.screenToWorld(max));
	}
	return all;
}

/** Where a dimension has its label: the place that place_dimension takes. */
export function labelPlace(sketch: SketchDocument, constraint: IConstraint): Vec2 | undefined {
	const view = layoutView(sketch);
	const footprint = constraint.getFootprint?.(sketch, view);
	return footprint ? view.screenToWorld(footprint.anchor) : undefined;
}

function move(sketch: SketchDocument, view: Viewport, constraint: IConstraint, target: Vec2): void {
	if (constraint instanceof AngleConstraint) constraint.moveArcTo(target, sketch, view);
	else constraint.moveLabelTo?.(target, sketch, view);
}

export function placeDimension(sketch: SketchDocument, constraint: IConstraint, at: Coordinates): void {
	if (!constraint.moveLabelTo) throw new Error(`${constraint.id} has no label to move.`);
	const view = layoutView(sketch);
	move(sketch, view, constraint, view.worldToScreen(new Vec2(...at)));
}

/** A footprint with the box around all of it, to pass over what is far away. */
interface Taken extends DimensionFootprint {
	box: AABB;
}
interface Outline {
	id?: string;
	segments: Segment[];
	box: AABB;
	/** An axis or a helper line may be crossed more freely. */
	light: boolean;
	/** Dimensions keep clear of a text, but do not go around it as around the drawing. */
	text?: boolean;
}

const boxOf = (points: Vec2[], margin = 0) => {
	const box = AABB.fromPoints(points)!;
	box.min.sub(new Vec2(margin, margin));
	box.max.add(new Vec2(margin, margin));
	return box;
};
const apart = (a: AABB, b: AABB) => a.max.x < b.min.x || b.max.x < a.min.x || a.max.y < b.min.y || b.max.y < a.min.y;

function labelCorners({ center, angle, size }: DimensionFootprint['label']): Vec2[] {
	const u = Vec2.fromPolar(size.x / 2, angle);
	const v = Vec2.fromPolar(size.y / 2, angle + Math.PI / 2);
	return [
		center.clone().sub(u).sub(v),
		center.clone().add(u).sub(v),
		center.clone().add(u).add(v),
		center.clone().sub(u).add(v),
	];
}

const take = (footprint: DimensionFootprint): Taken => ({
	...footprint,
	box: boxOf([...footprint.lines.flat(), ...footprint.extensions.flat(), ...labelCorners(footprint.label)], tooClose),
});

/** Whether the boxes around two lines are farther apart than this. */
const clear = ([a, b]: Segment, [c, d]: Segment, gap: number) =>
	Math.max(a.x, b.x) + gap < Math.min(c.x, d.x) ||
	Math.max(c.x, d.x) + gap < Math.min(a.x, b.x) ||
	Math.max(a.y, b.y) + gap < Math.min(c.y, d.y) ||
	Math.max(c.y, d.y) + gap < Math.min(a.y, b.y);

/** Whether a line goes through the box of a label. */
const touchesLabel = (label: LabelBox, line: Segment): boolean => partInLabel(label, line) !== null;

function labelsMeet(a: DimensionFootprint['label'], b: DimensionFootprint['label']): boolean {
	if (a.center.distanceTo(b.center) > (a.size.x + a.size.y + b.size.x + b.size.y) / 2) return false;
	const edges = (label: DimensionFootprint['label']) => {
		const corners = labelCorners(label);
		return corners.map((corner, index): Segment => [corner, corners[(index + 1) % 4]]);
	};
	return edges(a).some(edge => touchesLabel(b, edge)) || edges(b).some(edge => touchesLabel(a, edge));
}

/** Whether two lines cross. Lines that only meet at an end do not. */
function cross(one: Segment, other: Segment): boolean {
	if (clear(one, other, 0)) return false;
	const [[a, b], [c, d]] = [one, other];
	const [r, s] = [b.clone().sub(a), d.clone().sub(c)];
	const area = r.cross(s);
	const [rLength, sLength] = [r.length(), s.length()];
	if (Math.abs(area) < 1e-6 * rLength * sLength || !rLength || !sLength) return false;
	const between = c.clone().sub(a);
	const t = (between.cross(s) / area) * rLength;
	const u = (between.cross(r) / area) * sLength;
	return t > 2 && t < rLength - 2 && u > -1e-6 && u < sLength + 1e-6;
}

/** Whether two lines go side by side, so close that they cannot be told apart. */
function together(first: Segment, second: Segment): boolean {
	if (clear(first, second, tooClose)) return false;
	const [[a, b], [c, d]] = [first, second];
	const direction = b.clone().sub(a);
	const length = direction.length();
	const other = d.clone().sub(c);
	if (length < 1 || other.length() < 1) return false;
	direction.divideScalar(length);
	if (Math.abs(direction.cross(other)) > 0.05 * other.length()) return false;
	if (Math.abs(direction.cross(c.clone().sub(a))) >= tooClose) return false;
	const ends = [c, d].map(point => point.clone().sub(a).dot(direction));
	return Math.min(length, Math.max(...ends)) - Math.max(0, Math.min(...ends)) > 4;
}

/** Whether a point is inside of a closed convex outline. */
function isWithin(point: Vec2, outline: readonly Segment[]): boolean {
	const sides = outline.map(([a, b]) => b.clone().sub(a).cross(point.clone().sub(a)));
	return sides.every(side => side > 0) || sides.every(side => side < 0);
}

function outlines(sketch: SketchDocument, view: Viewport): Outline[] {
	const found: Outline[] = [];
	const frames = allFrameParts(sketch);
	const add = (points: Vec2[], light: boolean, id?: string, text = false) => {
		if (points.length < 2) return;
		const segments = points.slice(1).map((point, index): Segment => [points[index], point]);
		found.push({ id, segments, box: boxOf(points, tooClose), light, text });
	};
	for (const curve of sketch.getCurvePrimitives()) {
		if (
			!sketch.hasOwnPrimitive(curve.id) ||
			frames.has(curve.id) ||
			(curve.type === 'line' && sketch.lines.get(curve.id)?.isSplineHandle)
		)
			continue;
		const shape = sketch.toGeoCurve(curve.id);
		if (!shape) continue;
		const path = createCurvePath(shape);
		if (!(path.length > 0)) continue;
		const count = curve.type === 'line' ? 1 : Math.min(48, Math.max(6, Math.ceil((path.length * view.zoom) / 14)));
		const points = path
			.getSamplesAtDistances(Array.from({ length: count + 1 }, (_, index) => (path.length * index) / count))
			.map(({ point }) => view.worldToScreen(point));
		const type = 'lineType' in curve ? curve.lineType : undefined;
		add(
			points,
			(type !== undefined && type !== 'solid') || ('isConstruction' in curve && !!curve.isConstruction),
			curve.id
		);
	}
	for (const stroke of centerStrokes(sketch))
		add(
			stroke.map(point => view.worldToScreen(point)),
			true
		);
	for (const { id: textId, rectanglePointIds } of sketch.texts.values()) {
		const corners = rectanglePointIds?.map(id => sketch.getPoint(id)).filter(point => point !== undefined);
		if (corners?.length !== 4) continue;
		const points = corners.map(point => view.worldToScreen(point));
		add([...points, points[0]], false, textId, true);
	}
	return found;
}

/** The regions with hatching, each as its outline and its holes. */
function hatchedRings(sketch: SketchDocument, view: Viewport): Vec2[][][] {
	if (!sketch.hatches.length) return [];
	return hatchedRegions(sketch, findSketchRegions(sketch)).map(({ region: { points, holes } }) =>
		[points, ...holes].map(ring => ring.map(point => view.worldToScreen(point)))
	);
}

function isInRings({ x, y }: Vec2, rings: readonly Vec2[][]): boolean {
	let inside = false;
	for (const ring of rings) {
		ring.forEach((a, index) => {
			const b = ring[(index + 1) % ring.length];
			if (a.y > y !== b.y > y && x < a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)) inside = !inside;
		});
	}
	return inside;
}

/** What is wrong with a place because of the drawing itself. */
function ownCost(
	place: Taken,
	curves: readonly Outline[],
	hatched: readonly Vec2[][][],
	drawing: AABB | undefined,
	limit: number
): number {
	const lines = place.moves === 'across' ? place.extensions : place.lines;
	let sum = cost.pixel * lines.reduce((total, [from, to]) => total + from.distanceTo(to), 0);
	for (const { segments, box, light } of curves) {
		if (sum >= limit) return sum;
		if (apart(place.box, box)) continue;
		if (segments.some(segment => touchesLabel(place.label, segment)))
			sum += light ? cost.labelOnAxis : cost.labelOnCurve;
		if (light) continue;
		for (const segment of segments) {
			for (const line of place.lines) {
				if (cross(line, segment)) sum += cost.lineCrossesCurve;
			}
			for (const line of place.extensions) {
				if (cross(line, segment)) sum += cost.extensionCrossesCurve;
			}
		}
		if (place.span && segments.some(segment => together(place.span!, segment))) sum += cost.lineOnCurve;
	}
	const { center } = place.label;
	if (hatched.some(rings => isInRings(center, rings))) sum += cost.onHatching;
	const inside =
		drawing &&
		center.x > drawing.min.x &&
		center.x < drawing.max.x &&
		center.y > drawing.min.y &&
		center.y < drawing.max.y;
	if (place.moves === 'across') {
		if (inside) sum += cost.amongCurves;
		const [from, to] = place.span!;
		const length = from.distanceTo(to);
		const along = length > 1e-4 ? place.anchor.clone().sub(from).dot(to.clone().sub(from)) / length ** 2 : 0.5;
		sum += cost.offCenter * Math.min(2, Math.abs(along - 0.5));
		// The text of a short dimension does not fit between its arrows.
		const fits = length >= place.label.size.x + 16;
		if (along < 0 || along > 1) sum += fits ? cost.outsideForNothing : cost.outsideArrows;
		else if (!fits) sum += cost.outsideArrows / 2;
	}
	if (place.moves === 'around') sum += cost.arcExtended * place.extensions.length;
	return sum;
}

/** What is wrong with two dimensions next to each other. */
function pairCost(a: Taken, b: Taken): number {
	if (apart(a.box, b.box)) return 0;
	let sum = labelsMeet(a.label, b.label) ? cost.labelOnLabel : 0;
	for (const [one, other] of [
		[a, b],
		[b, a],
	]) {
		if ([...one.lines, ...one.extensions].some(line => touchesLabel(other.label, line))) sum += cost.labelOnLine;
		for (const line of one.lines) {
			for (const extension of other.extensions) if (cross(line, extension)) sum += cost.extensionsCross;
		}
	}
	for (const line of a.lines) {
		for (const other of b.lines) {
			if (cross(line, other)) sum += cost.linesCross;
			if (together(line, other)) sum += cost.linesTogether;
		}
	}
	return sum;
}

/** Places to try, as targets for the label. */
function candidates(place: DimensionFootprint, corners: readonly Vec2[]): Vec2[] {
	const { moves, anchor, center, span } = place;
	const found: Vec2[] = [];
	if (moves === 'around' && center) {
		const radius = place.radius ?? Math.max(...(span ?? [anchor]).map(point => point.distanceTo(center)));
		for (let turn = 0; turn < 24; turn++) {
			// Off the axes, where a leader would go along them.
			const direction = Vec2.fromPolar(1, ((turn + 0.5) * Math.PI) / 12);
			for (const out of [14, 24, 38, 56, 80]) found.push(center.clone().addScaledVector(direction, radius + out));
			if (radius > 40) found.push(center.clone().addScaledVector(direction, radius * 0.45));
		}
		return found;
	}
	if (moves === 'outwards' && center) {
		const direction = anchor.clone().sub(center).normalizeOrNull(1e-6);
		if (direction) {
			for (let radius = 36; radius <= 220; radius += 14) found.push(center.clone().addScaledVector(direction, radius));
		}
		return found;
	}
	if (!span) return found;
	const [from, to] = span;
	const length = from.distanceTo(to);
	const direction = to.clone().sub(from).normalizeOrNull(1e-6);
	if (!direction) return found;
	const beyond = place.label.size.x / 2 + 30;
	const along = [length / 2, length * 0.3, length * 0.7, -beyond, length + beyond];
	if (moves === 'along') return along.map(distance => from.clone().addScaledVector(direction, distance));
	const normal = direction.clone().perpendicular();
	const reach = (points: readonly Vec2[]) => points.map(point => point.clone().sub(from).dot(normal));
	const across: number[] = [];
	const rowsFrom = (low: number, high: number) => {
		for (let row = 0; row < rows; row++) across.push(low - firstRow - row * nextRow, high + firstRow + row * nextRow);
	};
	// Beyond the whole drawing, and next to what is measured.
	if (corners.length) {
		const ends = reach(corners);
		rowsFrom(Math.min(...ends), Math.max(...ends));
	}
	const measured = reach(place.extensions.map(([start]) => start));
	if (measured.length) rowsFrom(Math.min(...measured), Math.max(...measured));
	else rowsFrom(0, 0);
	for (const distance of across) {
		for (const part of along)
			found.push(from.clone().addScaledVector(direction, part).addScaledVector(normal, distance));
	}
	return found;
}

/** Labels that cannot be read well, with what lies over each: curves, texts, and other dimensions. */
export function crowdedLabels(sketch: SketchDocument): { id: string; on: string[] }[] {
	const view = layoutView(sketch);
	const curves = outlines(sketch, view).filter(({ light }) => !light);
	const all = [...sketch.constraints.values()].flatMap((constraint, index) => {
		const footprint = constraint.isDimensional ? constraint.getFootprint?.(sketch, view) : undefined;
		return footprint ? [{ id: constraint.id, index, place: take(footprint) }] : [];
	});
	return all.flatMap(({ id, index, place: { label, box } }) => {
		const on = curves
			.filter(
				curve =>
					!apart(box, curve.box) &&
					(curve.segments.some(segment => touchesLabel(label, segment)) ||
						(curve.text && isWithin(label.center, curve.segments)))
			)
			.map(curve => curve.id!);
		for (const other of all) {
			if (other.id === id || apart(box, other.place.box)) continue;
			// Two labels on each other are told once.
			if (
				(index < other.index && labelsMeet(label, other.place.label)) ||
				[...other.place.lines, ...other.place.extensions].some(line => touchesLabel(label, line))
			)
				on.push(other.id);
		}
		return on.length ? [{ id, on }] : [];
	});
}

/**
 * Finds places for the labels of dimensions, away from the curves, from each other and from the dimensions that
 * stay. Each takes the best place that is left, the shortest first, and then may change it for a better one.
 * In a window where the whole sketch shows at a smaller zoom, maxZoom, labels take more room. On a sheet of paper
 * they have the size that they are printed at.
 */
export function arrangeDimensions(sketch: SketchDocument, chosen?: readonly IConstraint[], maxZoom?: number): void {
	const view = layoutView(sketch, sketch.sheet ? paperViewport(sketch.sheet.scale).zoom : maxZoom);
	const look = (constraint: IConstraint) => {
		const footprint = constraint.getFootprint?.(sketch, view);
		return footprint ? take(footprint) : undefined;
	};
	const all = [...sketch.constraints.values()].filter(({ isDimensional }) => isDimensional);
	const moving = new Set(chosen ?? all);
	const placed = new Map<IConstraint, Taken>();
	const waiting: { constraint: IConstraint; order: number }[] = [];
	for (const constraint of all) {
		const place = look(constraint);
		if (!place) continue;
		if (!moving.has(constraint) || !constraint.moveLabelTo || place.fixed) {
			placed.set(constraint, place);
			continue;
		}
		const length = place.span ? place.span[0].distanceTo(place.span[1]) : 0;
		// Radii have the most places to choose from, so they come last.
		waiting.push({ constraint, order: place.moves === 'around' ? Infinity : length });
	}
	waiting.sort((a, b) => (a.order === b.order ? 0 : a.order - b.order));
	const curves = outlines(sketch, view);
	const hatched = hatchedRings(sketch, view);
	const drawn = curves.filter(({ text }) => !text);
	const solid = drawn.filter(({ light }) => !light);
	const points = (solid.length ? solid : drawn).flatMap(({ segments }) => segments.flat());
	const drawing = points.length ? AABB.fromPoints(points)! : undefined;
	const corners = drawing
		? [drawing.min, drawing.max, new Vec2(drawing.min.x, drawing.max.y), new Vec2(drawing.max.x, drawing.min.y)].map(
				Vec2.from
			)
		: [];
	const others = (constraint: IConstraint) =>
		[...placed].filter(([other]) => other !== constraint).map(([, place]) => place);
	const judge = (place: Taken, around: readonly Taken[], limit: number) => {
		let sum = ownCost(place, curves, hatched, drawing, limit);
		for (const other of around) {
			if (sum >= limit) break;
			sum += pairCost(place, other);
		}
		return sum;
	};
	const passes = waiting.length > manyDimensions ? 1 : maxPasses;
	for (let pass = 0; pass < passes; pass++) {
		let changed = false;
		for (const { constraint } of waiting) {
			const now = look(constraint)!;
			const around = others(constraint);
			let best: Vec2 | undefined;
			let least = pass ? judge(now, around, Infinity) - 0.5 : Infinity;
			for (const target of candidates(now, corners)) {
				move(sketch, view, constraint, target);
				const sum = judge(look(constraint)!, around, least);
				if (sum < least) [best, least] = [target, sum];
			}
			move(sketch, view, constraint, best ?? now.anchor);
			placed.set(constraint, look(constraint)!);
			changed ||= best !== undefined;
		}
		if (!changed) break;
	}
}
