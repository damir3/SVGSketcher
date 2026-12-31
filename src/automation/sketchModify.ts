import { AABB, getCurveBoundingBox } from '../math/aabb';
import {
	calculateChamferGeometry,
	commitChamferToSketch,
	findChamferCandidateForLines,
	findChamferCandidateForPoint,
	type ChamferMode,
} from '../math/chamfer';
import { executeExtend, findExtendCandidate } from '../math/extend';
import {
	calculateFilletGeometry,
	commitFilletsToSketch,
	createFilletCandidate,
	findFilletCandidateForPoint,
	getConnectedPrimitivesForPoint,
	getFilletOptions,
	isFilletAtStart,
	type FilletCandidate,
} from '../math/fillet';
import {
	executeBreak,
	executeTrim,
	getAllGeoCurves,
	getParamAtPoint,
	getPointAtParam,
	getTrimCandidate,
	type GeoCurve,
} from '../math/intersection';
import {
	calculateOffsetGeometry,
	commitOffsetToSketch,
	toggleOrExtendChain,
	type ChainItem,
	type OffsetChain,
} from '../math/offset';
import { getQueryKernel } from '../math/queries';
import { Vec2 } from '../math/vector';
import { createCircularPattern, createRectangularPattern, mirrorObjects } from '../model/createCopies';
import { SketchDocument } from '../model/sketch';
import { applyTransform, getTransformSelection } from '../model/transform';
import { NoteConstraint } from '../solver/constraints';
import type { IConstraint } from '../solver/types';
import { type PatternDirection, type SketchOperation } from './protocol';
import type { Amount, SketchBuilder } from './sketchBuilder';
import { dimensionValue, isDimension, isDrawnCurve, ownConstraints } from './sketchReport';

type Operation<Name extends SketchOperation['op']> = Extract<SketchOperation, { op: Name }>;
type Corner = string | [string, string];

const near = 1e-6;
const farAway = 1e12;
const maxCount = 100;
const maxCopies = 500;
/** Shorter curves than this are as good as none. */
const shortest = 1e-3;
const show = (value: number) => String(Number(value.toFixed(3)));

const drawnCurves = (sketch: SketchDocument) =>
	[...sketch.getCurvePrimitives()].filter(curve => isDrawnCurve(sketch, curve)).map(({ id }) => id);

/** Runs a change, and gives the curves that came with it. */
function newCurves(sketch: SketchDocument, change: () => void): string[] {
	const before = new Set(drawnCurves(sketch));
	change();
	return drawnCurves(sketch).filter(id => !before.has(id));
}

/** A curve of the sketch itself, which an operation can change. */
function ownCurve(sketch: SketchDocument, builder: SketchBuilder, ref: unknown): { id: string; curve: GeoCurve } {
	const { kind, id } = builder.find(ref);
	const curve = kind === 'point' || !sketch.hasOwnPrimitive(id) ? null : sketch.toGeoCurve(id);
	if (!curve) throw new Error(`"${String(ref)}" is not a curve of the sketch.`);
	return { id, curve };
}

/** Curves and points of the sketch itself. The name of a shape stands for all of its curves. */
function ownObjects(sketch: SketchDocument, builder: SketchBuilder, refs: readonly string[], texts = false): string[] {
	const isText = (ref: string) => texts && sketch.texts.has(builder.known(ref));
	const ids = [
		...new Set([
			...refs.filter(isText).map(ref => builder.known(ref)),
			...builder.objects(refs.filter(ref => !isText(ref))),
		]),
	];
	const other = ids.find(id => !sketch.hasOwnPrimitive(id) && !isText(id));
	if (other !== undefined) throw new Error(`${other} cannot be changed or copied: it is not a curve or a point.`);
	return ids;
}

const middleOf = (curve: GeoCurve) => getPointAtParam(curve, 0.5);

/** Trims or breaks a curve at the crossings around a place. */
function cut(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'trim' | 'break'>): void {
	const { op, at } = operation;
	const as = builder.readName(operation.as);
	const { id, curve } = ownCurve(sketch, builder, operation.curve);
	const candidate = getTrimCandidate(curve, getAllGeoCurves(sketch), new Vec2(...at));
	if (!candidate || candidate.isWholeEntity) {
		throw new Error(
			`Nothing crosses "${operation.curve}", so there is nowhere to ${op} it.` +
				(op === 'trim' ? ' Use remove for the whole curve.' : '')
		);
	}
	const created = newCurves(sketch, () => (op === 'trim' ? executeTrim : executeBreak)(sketch, candidate));
	const kept = sketch.hasOwnPrimitive(id);
	if (!kept && created.length === 1) builder.replaced(id, created[0]);
	if (as === undefined) return;
	const pieces = (kept ? [id, ...created] : created)
		.map(piece => ({ piece, along: getParamAtPoint(curve, middleOf(sketch.toGeoCurve(piece)!)) }))
		.sort((a, b) => a.along - b.along);
	builder.nameParts(
		as,
		pieces.map(({ piece }) => piece)
	);
}

function extend(sketch: SketchDocument, builder: SketchBuilder, { curve: ref, end, to }: Operation<'extend'>): void {
	const { id, curve } = ownCurve(sketch, builder, ref);
	const ends =
		curve.type === 'segment'
			? { start: curve.p1, end: curve.p2 }
			: curve.type === 'arc' || curve.type === 'elliptical_arc'
				? { start: curve.start, end: curve.end }
				: curve.type === 'spline' && !sketch.splines.get(id)!.isClosed
					? { start: getPointAtParam(curve, 0), end: getPointAtParam(curve, 1) }
					: undefined;
	if (!ends) throw new Error(`"${ref}" is closed and has no ends.`);
	let curves = getAllGeoCurves(sketch);
	if (to !== undefined) {
		const target = builder.find(to);
		curves = curves.filter(other => other.id === target.id && other.id !== id);
		if (!curves.length) throw new Error(`"${to}" is not another curve that this one could reach.`);
	}
	const candidate = findExtendCandidate(sketch, curve, curves, ends[end]);
	if (!candidate || candidate.edge !== end) throw new Error(`The ${end} of "${ref}" cannot be extended.`);
	if (candidate.becomesFullLoop ? to !== undefined : !candidate.intersectedCurveId)
		throw new Error(`From its ${end}, "${ref}" does not reach ${to === undefined ? 'any curve' : `"${to}"`}.`);
	const done = executeExtend(sketch, candidate);
	if (!done) throw new Error(`"${ref}" cannot be extended.`);
	if (done.createdEntityId) builder.replaced(id, done.createdEntityId);
}

function filletCorner(sketch: SketchDocument, builder: SketchBuilder, corner: Corner): FilletCandidate {
	const typeOf = (id: string) => {
		const type = sketch.getPrimitive(id)?.type;
		return type === 'line' || type === 'arc' || type === 'spline' ? type : undefined;
	};
	if (typeof corner === 'string') {
		const { kind, id } = builder.find(corner);
		if (kind !== 'point') throw new Error(`"${corner}" is a curve. A corner is a point, or two curves: [a, b].`);
		const { primitives } = getConnectedPrimitivesForPoint(sketch, id);
		const candidate = findFilletCandidateForPoint(sketch, id);
		if (candidate && primitives.every(primitive => sketch.hasOwnPrimitive(primitive.id))) return candidate;
		throw new Error(
			`${primitives.length} curves end at "${corner}", and a corner has two.` +
				(primitives.length > 2 ? ' Name the two curves instead: [a, b].' : '')
		);
	}
	const [first, second] = corner.map(ref => {
		const { id, curve } = ownCurve(sketch, builder, ref);
		const type = typeOf(id);
		if (!type) throw new Error(`"${ref}" is not a line, an arc or a spline.`);
		return { type, id, middle: middleOf(curve) };
	});
	if (first.id === second.id) throw new Error('A corner is between two different curves.');
	return createFilletCandidate(sketch, first, second, first.middle, second.middle);
}

/** Works out the fillets for a radius. False when one of them does not fit, or two meet on a curve between them. */
function fitFillets(sketch: SketchDocument, fillets: readonly FilletCandidate[], radius: number): boolean {
	const left = new Map<string, { from: number; to: number }>();
	for (const fillet of fillets) {
		const [a, b] = [fillet.primitive1, fillet.primitive2].map(({ id }) => sketch.toGeoCurve(id)!);
		const result = calculateFilletGeometry(a, b, radius, getFilletOptions(sketch, fillet));
		if (!result) return false;
		fillet.result = result;
		for (const [curve, param, hint] of [
			[a, result.param1, fillet.endPointId1],
			[b, result.param2, fillet.endPointId2],
		] as const) {
			const [start, end] = endsOf(sketch, curve.id);
			const part = left.get(curve.id) ?? { from: 0, to: 1 };
			if (isFilletAtStart(sketch, start, end, param, hint, result.cornerVertex)) part.from = param;
			else part.to = param;
			left.set(curve.id, part);
			const size = curve.type === 'segment' ? curve.p1.distanceTo(curve.p2) : 1;
			if ((part.to - part.from) * size < shortest) return false;
		}
	}
	return true;
}

function endsOf(sketch: SketchDocument, id: string): [string, string] {
	const line = sketch.lines.get(id);
	if (line) return [line.p1Id, line.p2Id];
	const arc = sketch.arcs.get(id);
	if (arc) return [arc.startPointId, arc.endPointId];
	const { pointIds } = sketch.splines.get(id)!;
	return [pointIds[0], pointIds[pointIds.length - 1]];
}

function fillet(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'fillet'>): void {
	const as = builder.readName(operation.as);
	const radius = builder.size(operation.radius, 'radius');
	const fillets = operation.corners.map(corner => filletCorner(sketch, builder, corner));
	const corners = fillets.map(({ primitive1, primitive2, vertexPointId }) =>
		[primitive1.id, primitive2.id, vertexPointId ? place(sketch, vertexPointId) : ''].sort().join()
	);
	if (new Set(corners).size < corners.length) throw new Error('A corner is listed twice.');
	if (!fitFillets(sketch, fillets, radius.value)) {
		let [low, high] = [0, radius.value];
		for (let step = 0; step < 40; step++) {
			const middle = (low + high) / 2;
			if (fitFillets(sketch, fillets, middle)) low = middle;
			else high = middle;
		}
		throw new Error(
			low > 0.02
				? `A radius of ${show(radius.value)} is too large for ${fillets.length > 1 ? 'these corners' : 'this corner'}: it has to be less than ${show(high)}.`
				: 'The curves cannot be rounded here: they are parallel, go on in one line, or do not meet.'
		);
	}
	const used = fillets.map(({ primitive1, primitive2 }) => [primitive1.id, primitive2.id]);
	const made = commitFilletsToSketch(sketch, fillets, builder.formula(radius));
	if (!made) throw new Error('The corners cannot be rounded together. Take them one by one.');
	fillets.forEach(({ primitive1, primitive2 }, index) => {
		// A spline that was cut is a new one.
		if (primitive1.id !== used[index][0]) builder.replaced(used[index][0], primitive1.id);
		if (primitive2.id !== used[index][1]) builder.replaced(used[index][1], primitive2.id);
	});
	builder.nameParts(
		as,
		made.map(({ arcId }) => arcId)
	);
}

const place = (sketch: SketchDocument, id: string) => {
	const { x, y } = sketch.getPoint(id)!;
	return `${x.toFixed(4)} ${y.toFixed(4)}`;
};

function chamfer(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'chamfer'>): void {
	const { corners, distance, distances, angle } = operation;
	const as = builder.readName(operation.as);
	if ((distance === undefined) === (distances === undefined) || (distances && angle !== undefined))
		throw new Error('A chamfer has a distance, a distance and an angle, or two distances.');
	const mode: ChamferMode = distances ? 'two_distance' : angle === undefined ? 'equal_distance' : 'distance_angle';
	const first = builder.size(distances ? distances[0] : distance, distances ? 'distances[0]' : 'distance');
	const second = distances ? builder.size(distances[1], 'distances[1]') : first;
	const turn = angle === undefined ? undefined : builder.size(angle, 'angle');
	const expressions = {
		dist1: builder.formula(first),
		dist2: builder.formula(second),
		angle: turn && builder.formula(turn),
	};
	const made = corners.map(corner => {
		const what = typeof corner === 'string' ? `"${corner}"` : `[${corner.join(', ')}]`;
		if (typeof corner === 'string' && mode !== 'equal_distance')
			throw new Error(`Name the two lines of the corner ${what} as [a, b]: the first distance goes along the first.`);
		const candidate =
			typeof corner === 'string'
				? findChamferCandidateForPoint(sketch, builder.find(corner).id)
				: findChamferCandidateForLines(
						sketch,
						ownCurve(sketch, builder, corner[0]).id,
						ownCurve(sketch, builder, corner[1]).id
					);
		if (!candidate) throw new Error(`${what} is not a corner where two lines meet, and nothing else.`);
		const values = [first.value, second.value, turn?.value ?? 45] as const;
		const geometry = calculateChamferGeometry(candidate, mode, ...values, false);
		if (!geometry.isValid)
			throw new Error(`${what}: ${geometry.errorMessage ?? 'the chamfer does not fit the lines here.'}`);
		return commitChamferToSketch(sketch, candidate, mode, ...values, false, expressions)!.chamferLineId;
	});
	builder.nameParts(as, made);
}

function offsetChain(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'offset'>): OffsetChain {
	const ids = ownObjects(sketch, builder, operation.curves);
	const item = (id: string) => {
		const type = sketch.getPrimitive(id)!.type;
		if (type === 'point') throw new Error('An offset is of curves, not points.');
		return [id, type as ChainItem['type']] as const;
	};
	const whole = operation.chain ?? ids.length === 1;
	if (whole && ids.length > 1) throw new Error('chain is for a single curve. Several are taken as they are listed.');
	let chain = toggleOrExtendChain(sketch, null, ...item(ids[0]), whole);
	const left = new Set(ids.slice(1));
	while (chain && left.size) {
		const count: number = chain.items.length;
		for (const id of left) {
			const longer = toggleOrExtendChain(sketch, chain, ...item(id), false);
			if (!longer || longer.items.length <= count) continue;
			chain = longer;
			left.delete(id);
			break;
		}
		if (chain.items.length === count) break;
	}
	if (!chain || left.size) throw new Error('The curves do not go on from one to the next. Offset them one by one.');
	return chain;
}

function offset(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'offset'>): void {
	const { side } = operation;
	const as = builder.readName(operation.as);
	const distance = builder.size(operation.distance, 'distance');
	const chain = offsetChain(sketch, builder, operation);
	const direction = side === 'both' ? 'symmetric' : 'one_side';
	const commit = (target: SketchDocument, flip: boolean) => {
		const { value } = distance;
		const geometry = calculateOffsetGeometry(target, chain, direction, value, value, flip);
		if (!geometry.isValid) return { error: geometry.errorMessage };
		if (geometry.sides.some(({ primitives }) => !primitives.length)) return { empty: true };
		const expression = builder.formula(distance);
		const curves = newCurves(target, () => {
			commitOffsetToSketch(target, chain, geometry, direction, value, value, flip, {
				dist1: expression,
				dist2: expression,
			});
		});
		return curves.length ? { curves } : {};
	};
	/** What an offset to one side would draw. */
	const tryOut = (flip: boolean): GeoCurve[] => {
		const trial = new SketchDocument();
		trial.restoreSnapshot(sketch.takeSnapshot());
		return (commit(trial, flip).curves ?? []).map(id => trial.toGeoCurve(id)!);
	};
	let flip = false;
	if (side !== 'both') {
		const [plain, flipped] = [tryOut(false), tryOut(true)];
		if (typeof side === 'string') {
			if (!chain.isClosed)
				throw new Error(`An open contour has no ${side}. Give side as [x, y], a place on the side to go to.`);
			const width = (curves: GeoCurve[]) => {
				const bounds = new AABB();
				for (const curve of curves) {
					const box = getCurveBoundingBox(curve);
					if (box) bounds.addPoint(box.min).addPoint(box.max);
				}
				return curves.length ? bounds.max.x - bounds.min.x : 0;
			};
			flip = width(flipped) > width(plain) === (side === 'outside');
		} else {
			const point = new Vec2(...side);
			const reach = (curves: GeoCurve[]) =>
				(curves.length && getQueryKernel().closest(curves, point, farAway, true)?.point) || undefined;
			const [a, b] = [reach(plain), reach(flipped)].map(found =>
				found ? point.distanceTo(Vec2.from(found)) : Infinity
			);
			if (a === b) throw new Error('side is a place to one side of the curves, not on them.');
			flip = b < a;
		}
	}
	const { curves, empty, error } = commit(sketch, flip) as { curves?: string[]; empty?: boolean; error?: string };
	if (empty) throw new Error(`Nothing is left of the curves at a distance of ${show(distance.value)}.`);
	if (!curves) throw new Error(error ?? 'These curves cannot be offset by this distance.');
	builder.nameParts(as, curves);
}

function transform(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'transform'>): void {
	const { move = [0, 0], rotate = 0, scale = 1, center, copy = false } = operation;
	const as = builder.readName(operation.as);
	if (as !== undefined && !copy) throw new Error('as names copies: use it with copy.');
	if (!copy && !move[0] && !move[1] && !rotate && scale === 1) throw new Error('Give move, rotate or scale.');
	const ids = ownObjects(sketch, builder, operation.ids, true);
	const selection = getTransformSelection(sketch, ids);
	if (!selection) throw new Error('There is nothing here to move.');
	if (scale < selection.minScale) throw new Error(`scale is ${show(selection.minScale)} or more for these curves.`);
	if (center !== undefined) selection.center = centerPlace(sketch, builder, center);
	const copies = new Map<string, string>();
	const lost = applyTransform(
		sketch,
		selection,
		{ x: move[0], y: move[1], angle: rotate, scale },
		copy,
		copy ? copies : undefined
	);
	if (lost && copy)
		builder.notes.push(`transform: constraints that do not hold for the copies were left out: ${lost}.`);
	builder.nameParts(
		as,
		ids.map(id => copies.get(id)!).filter(id => sketch.getPrimitive(id))
	);
}

/** A place to turn around, which need not be a point of the sketch. */
function centerPlace(sketch: SketchDocument, builder: SketchBuilder, value: unknown): Vec2 {
	if (typeof value === 'string') {
		const { kind, id } = builder.find(value);
		if (kind !== 'point') throw new Error(`center: "${value}" is a curve. Name one of its points.`);
		return id === 'origin' ? new Vec2(0, 0) : Vec2.from(sketch.getPoint(id)!);
	}
	const [x, y] = value as unknown[];
	return new Vec2(builder.amount(x, 'center, x').value, builder.amount(y, 'center, y').value);
}

function mirror(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'mirror'>): void {
	const as = builder.readName(operation.as);
	const { kind, id: line } = builder.find(operation.line);
	if (kind !== 'line') throw new Error('line is a line of the sketch, or the axis x or y.');
	const ids = ownObjects(sketch, builder, operation.ids);
	if (ids.includes(line)) throw new Error('The mirror line is not one of the objects to mirror.');
	const made = mirrorObjects(sketch, ids, line);
	if (!made) throw new Error('The mirror line has no length.');
	if (!made.length) throw new Error('Everything here lies on the mirror line.');
	builder.nameParts(
		as,
		made.map(({ id }) => id)
	);
}

function checkCount(value: unknown, what: string): number {
	if (!Number.isInteger(value) || Number(value) < 2 || Number(value) > maxCount)
		throw new Error(`${what} is a whole number from 2 to ${maxCount}, with the original.`);
	return Number(value);
}

function checkSize(objects: number, copies: number): void {
	if (objects * copies > maxCopies)
		throw new Error(`The pattern would draw ${objects * copies} curves. The limit is ${maxCopies}.`);
}

/** Names the pattern itself, and the curves of each copy: name.2, or name.2.1 for the first of several. */
function namePattern(
	sketch: SketchDocument,
	builder: SketchBuilder,
	as: string | undefined,
	pattern: { id: string; copies: { createdEntityIds: { id: string; type: string }[] }[] },
	sources: readonly string[]
): void {
	if (as === undefined) return;
	const points = sources.every(id => sketch.points.has(id));
	pattern.copies.forEach(({ createdEntityIds }, index) => {
		const made = createdEntityIds.filter(({ type }) => (type === 'point') === points).map(({ id }) => id);
		builder.nameParts(`${as}.${index + 1}`, made);
	});
	builder.nameOther(as, pattern.id);
}

function circularPattern(
	sketch: SketchDocument,
	builder: SketchBuilder,
	operation: Operation<'circular_pattern'>
): void {
	const { skip = [], symmetric } = operation;
	const as = builder.readName(operation.as);
	const count = checkCount(operation.count, 'count');
	const sourceIds = ownObjects(sketch, builder, operation.ids);
	checkSize(sourceIds.length, count - 1);
	const angle = operation.angle === undefined ? undefined : builder.amount(operation.angle, 'angle');
	if (angle && (Math.abs(angle.value) < 1e-3 || Math.abs(angle.value) > 360))
		throw new Error('angle is up to 360 degrees, or -360 clockwise, and not zero.');
	if (symmetric && !angle)
		throw new Error('symmetric goes with an angle: without one the copies go all the way around.');
	if (skip.some(index => !Number.isInteger(index) || index < 1 || index >= count))
		throw new Error(`skip lists copies from 1 to ${count - 1}.`);
	const pattern = createCircularPattern(sketch, {
		sourceIds,
		centerPointId: builder.point(operation.center, 'center'),
		quantity: count,
		distribution: !angle ? 'full' : symmetric ? 'symmetric' : 'partial',
		angle: angle?.value ?? 360,
		angleExpression: angle && builder.formula(angle),
		suppression: skip.length > 0,
		suppressedIndices: skip,
	});
	if (!pattern) throw new Error('No copy is left.');
	namePattern(sketch, builder, as, pattern, sourceIds);
}

function rectangularPattern(
	sketch: SketchDocument,
	builder: SketchBuilder,
	operation: Operation<'rectangular_pattern'>
): void {
	const as = builder.readName(operation.as);
	const read = (direction: PatternDirection, what: string) => {
		builder.only({ ...direction }, ['count', 'distance', 'along', 'symmetric'], what);
		const { along, symmetric = false } = direction;
		if (typeof symmetric !== 'boolean') throw new Error(`${what}.symmetric is true or false.`);
		const count = checkCount(direction.count, `${what}.count`);
		const distance = builder.amount(direction.distance, `${what}.distance`);
		if (Math.abs(distance.value) <= near) throw new Error(`${what}.distance is not zero.`);
		const line = along === undefined ? undefined : builder.find(along);
		if (line && line.kind !== 'line') throw new Error(`${what}.along is a line, or the axis x or y.`);
		if (line && !line.id.startsWith('axis_') && !sketch.lines.has(line.id))
			throw new Error(`${what}.along is a line of the sketch itself, or the axis x or y.`);
		return { count, distance, line: line?.id, symmetric };
	};
	type Direction = ReturnType<typeof read>;
	const none: Direction = { count: 1, distance: { value: 0 } as Amount, line: undefined, symmetric: false };
	let first = read(operation.first, 'first');
	let second = operation.second ? read(operation.second, 'second') : none;
	// Without lines the directions are the axes, in this order.
	const swapped = first.line === 'axis_y' && (second === none || second.line === undefined || second.line === 'axis_x');
	if (swapped)
		[first, second] = [
			{ ...second, line: undefined },
			{ ...first, line: undefined },
		];
	else {
		if (first.line === 'axis_x') first = { ...first, line: undefined };
		if (second.line === 'axis_y' && first.line === undefined) second = { ...second, line: undefined };
	}
	if ([first, second].some(({ line }) => line?.startsWith('axis_')))
		throw new Error('These two directions do not go together. Take the axes x and y, or lines of the sketch.');
	const sourceIds = ownObjects(sketch, builder, operation.ids);
	checkSize(sourceIds.length, first.count * second.count - 1);
	const skip = (operation.skip ?? []).map(copy => {
		if (!Array.isArray(copy)) throw new Error('skip lists copies as [i, j].');
		const [a, b] = copy;
		const [i, j] = swapped ? [b, a] : [a, b];
		if (![i, j].every(Number.isInteger) || i < 0 || j < 0 || i >= first.count || j >= second.count || !(i || j))
			throw new Error(`skip has no copy [${a}, ${b}]: they are counted from the original at [0, 0].`);
		return i * 1000 + j;
	});
	const pattern = createRectangularPattern(sketch, {
		sourceIds,
		line1Id: first.line ?? null,
		quantity1: first.count,
		distance1: first.distance.value,
		distance1Expression: builder.formula(first.distance),
		direction1: first.symmetric ? 'symmetric' : 'one_direction',
		line2Id: second.line ?? null,
		quantity2: second.count,
		distance2: second.distance.value,
		distance2Expression: builder.formula(second.distance),
		direction2: second.symmetric ? 'symmetric' : 'one_direction',
		suppression: skip.length > 0,
		suppressedIndices: skip,
	});
	if (!pattern) throw new Error('No copy is left.');
	namePattern(sketch, builder, as, pattern, sourceIds);
}

const tools = {
	trim: cut,
	break: cut,
	extend,
	fillet,
	chamfer,
	offset,
	transform,
	mirror,
	circular_pattern: circularPattern,
	rectangular_pattern: rectangularPattern,
};
export type ModifyOperation = Operation<keyof typeof tools>;

export const isModifyOperation = (operation: SketchOperation): operation is ModifyOperation =>
	Object.hasOwn(tools, operation.op);

/** Does what a Modify tool does. Says which dimensions it changed or lost, and refuses to break one from its parameters. */
export function modify(sketch: SketchDocument, builder: SketchBuilder, operation: ModifyOperation): void {
	const { op } = operation;
	const matters = (constraint: IConstraint) =>
		isDimension(constraint) ||
		constraint instanceof NoteConstraint ||
		constraint.type === 'center_mark' ||
		constraint.type === 'centerline' ||
		constraint.type.endsWith('_pattern') ||
		(op === 'transform' && !ownConstraints.has(constraint.type) && !sketch.isSplineInternalConstraint(constraint));
	const before = [...sketch.constraints.values()]
		.filter(matters)
		.map(constraint => ({ id: constraint.id, type: constraint.type, value: dimensionValue(constraint) }));
	(tools[op] as (sketch: SketchDocument, builder: SketchBuilder, operation: ModifyOperation) => void)(
		sketch,
		builder,
		operation
	);
	const lost: string[] = [];
	for (const { id, type, value: old } of before) {
		const constraint = sketch.constraints.get(id);
		if (!constraint) {
			lost.push(`${type} ${id}`);
			continue;
		}
		const value = dimensionValue(constraint);
		if (constraint.isReference || old === undefined || value === undefined || Math.abs(value - old) <= near) continue;
		if (constraint.expression)
			throw new Error(
				`The dimension ${id} follows "${constraint.expression}", and this would change it. Change or remove it first.`
			);
		builder.notes.push(`${op}: the dimension ${id} is ${show(value)} now, and was ${show(old)}.`);
	}
	if (lost.length) builder.notes.push(`${op}: removed, as they no longer hold: ${lost.join(', ')}.`);
}
