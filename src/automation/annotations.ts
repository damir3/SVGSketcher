import { findSketchRegions, regionsContainingPoint } from '../math/regions';
import { Vec2 } from '../math/vector';
import { addCenterline, addCenterMark } from '../model/centerLines';
import { setDimensionCaption } from '../model/dimensionCaption';
import { readDatums } from '../model/drawingSymbols';
import { HATCH_STYLE, hatchedRegions, setHatch } from '../model/hatching';
import { addLeader } from '../model/leaders';
import {
	addNote,
	createDatum,
	createSurfaceFinish,
	createTolerance,
	nextDatumLetter,
	type NotePlacement,
} from '../model/notes';
import type { SketchText } from '../model/primitives/text';
import type { SketchDocument } from '../model/sketch';
import { growTextFrame } from '../model/textFrames';
import { LeaderConstraint, type NoteConstraint } from '../solver/constraints';
import { arrangeDimensions } from './dimensionLayout';
import type { SketchOperation } from './protocol';
import type { SketchBuilder } from './sketchBuilder';

type Operation<Name extends SketchOperation['op']> = Extract<SketchOperation, { op: Name }>;

/** Dimensions and leaders are written in one line, and in one more under it. */
function oneLine(value: string, what: string): string {
	if (/[\r\n]/.test(value))
		throw new Error(`${what} is one line${what === 'text' ? ': put the second one in below' : ''}.`);
	return value;
}

export function labelDimension(
	sketch: SketchDocument,
	builder: SketchBuilder,
	{ id, before, after, below }: Operation<'label_dimension'>
): void {
	if (before === undefined && after === undefined && below === undefined)
		throw new Error('Give before, after or below.');
	const constraint = builder.dimension(id);
	setDimensionCaption(sketch, constraint, {
		before: before && oneLine(before, 'before'),
		after: after && oneLine(after, 'after'),
		below: below && oneLine(below, 'below').trim(),
	});
}

export function drawLeader(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'add_leader'>): void {
	const { to, touch, at, text, below } = operation;
	const as = builder.readName(operation.as);
	const { id } = builder.find(to);
	if (!sketch.hasOwnPrimitive(id)) throw new Error(`"${to}" is not a curve or a point that a leader can go to.`);
	if (touch && sketch.points.has(id)) throw new Error(`touch is a place on a curve, and "${to}" is a point.`);
	const leader = addLeader(sketch, id, oneLine(text, 'text').trim(), {
		touch: touch && new Vec2(...touch),
		at: at && new Vec2(...at),
	});
	if (!leader) throw new Error(`"${to}" has no place for a leader.`);
	if (below) leader.below = oneLine(below, 'below').trim();
	builder.nameOther(as, leader.id);
	if (!at) arrangeDimensions(sketch, [leader]);
}

/** Adds a symbol, at a place that is clear of the drawing unless one is given. */
function drawSymbol(
	sketch: SketchDocument,
	builder: SketchBuilder,
	{ to, touch, at, as }: Operation<'add_surface_finish' | 'add_tolerance' | 'add_datum'>,
	create: (id: string, targetId: string, placement: NotePlacement) => NoteConstraint | null
): void {
	const name = builder.readName(as);
	const { id } = builder.find(to);
	if (!sketch.hasOwnPrimitive(id)) throw new Error(`"${to}" is not a curve or a point that a symbol can go to.`);
	if (touch && sketch.points.has(id)) throw new Error(`touch is a place on a curve, and "${to}" is a point.`);
	const placement = { touch: touch && new Vec2(...touch), at: at && new Vec2(...at) };
	const note = create(sketch.nextId('c_note'), id, placement);
	if (!addNote(sketch, note)) throw new Error(`"${to}" has no place for a symbol.`);
	builder.nameOther(name, note!.id);
	if (!at) arrangeDimensions(sketch, [note!]);
}

export function drawSurfaceFinish(
	sketch: SketchDocument,
	builder: SketchBuilder,
	operation: Operation<'add_surface_finish'>
): void {
	const { text = '', finish, at } = operation;
	drawSymbol(sketch, builder, operation, (id, targetId, placement) => {
		const content = { text: oneLine(text, 'text').trim(), finish };
		const symbol = createSurfaceFinish(sketch, targetId, content, placement, id);
		const tip = symbol?.getTip(sketch);
		if (symbol && tip && !at) {
			// Outside of the part. Where it could not be read there, an arrow leads to it.
			const bounds = sketch.getBoundingBox(false);
			const middle = bounds ? Vec2.from(bounds.min).add(bounds.max).multiplyScalar(0.5) : tip;
			const out = tip.clone().multiplyScalar(2).sub(middle);
			symbol.standOn(sketch, out);
		}
		return symbol;
	});
}

export function drawTolerance(
	sketch: SketchDocument,
	builder: SketchBuilder,
	operation: Operation<'add_tolerance'>
): void {
	const { kind, value, diameter, modifier, datums = [] } = operation;
	const content = {
		kind,
		tolerance: oneLine(String(value), 'value').trim(),
		diameter,
		modifier,
		datums: readDatums(datums.join(' ')) ?? [],
	};
	drawSymbol(sketch, builder, operation, (id, targetId, placement) =>
		createTolerance(sketch, targetId, content, placement, id)
	);
}

export function drawDatum(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'add_datum'>): void {
	const letter = operation.letter ?? nextDatumLetter(sketch);
	drawSymbol(sketch, builder, operation, (id, targetId, placement) =>
		createDatum(sketch, targetId, letter, placement, id)
	);
}

const textFields = ['height', 'align', 'vertical', 'bold', 'italic', 'font'] as const;

export function setText(sketch: SketchDocument, builder: SketchBuilder, operation: Operation<'set_text'>): void {
	const id = builder.known(operation.id);
	const { text, below } = operation;
	const target: SketchText | undefined = sketch.texts.get(id);
	if (!target) {
		const leader = sketch.constraints.get(id);
		if (!(leader instanceof LeaderConstraint)) throw new Error(`There is no text or leader ${operation.id}.`);
		const other = textFields.find(name => operation[name] !== undefined);
		if (other) throw new Error(`A leader has no ${other}: its text looks like that of a dimension.`);
		if (text === undefined && below === undefined) throw new Error('Give text or below.');
		const line = text === undefined ? undefined : oneLine(text, 'text').trim();
		const second = below === undefined ? undefined : oneLine(below, 'below').trim();
		if (line !== undefined) leader.text = line;
		if (second) leader.below = second;
		else if (second !== undefined) delete leader.below;
		return;
	}
	if (below !== undefined)
		throw new Error('Only a leader has below. Put the lines of a text in text, with \\n between.');
	const { height, align, vertical, bold, italic, font } = operation;
	const given = { text, height, alignment: align, verticalAlignment: vertical, bold, italic, fontFamily: font };
	const change = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));
	if (!Object.keys(change).length) throw new Error(`Give text, ${textFields.join(', ')}.`);
	if (vertical !== undefined && target.mode === 'text_on_path')
		throw new Error('A text along a curve has no vertical.');
	Object.assign(target, change);
	growTextFrame(sketch, target);
}

/** Hatches the closed region around a place, or changes the lines that it has. */
export function setHatching(sketch: SketchDocument, { at, angle, spacing, remove }: Operation<'set_hatching'>): void {
	const regions = findSketchRegions(sketch);
	const region = regions[regionsContainingPoint(new Vec2(...at), regions).indexOf(true)];
	if (!region) throw new Error('There is no closed region at this place. check_sketch finds open ends.');
	const old = hatchedRegions(sketch, regions).find(each => each.region === region)?.hatch;
	if (remove && !old) throw new Error('The region at this place is not hatched.');
	const style = old ?? HATCH_STYLE;
	setHatch(sketch, region, regions, remove ? null : { angle: angle ?? style.angle, spacing: spacing ?? style.spacing });
}

export function addCenterMarks(
	sketch: SketchDocument,
	builder: SketchBuilder,
	operation: Operation<'add_center_marks'>
): void {
	const { around, extend } = operation;
	const as = builder.readName(operation.as);
	const ids = builder.objects(operation.ids);
	let aroundId: string | undefined;
	if (around !== undefined) {
		const found = builder.find(around);
		aroundId = found.kind === 'point' ? found.id : builder.find(`${around}.center`).id;
	}
	const marks = ids.map(id => {
		const type = sketch.hasOwnPrimitive(id) ? sketch.getPrimitive(id)?.type : undefined;
		if (!type || type === 'line' || type === 'spline')
			throw new Error(`${id} has no center. A center mark goes to a circle, an arc, an ellipse or a point.`);
		const mark = addCenterMark(sketch, id, { extend, aroundId });
		if (!mark) throw new Error(`The center mark of ${id} would have no length: give extend.`);
		return mark;
	});
	marks.forEach(({ id }, index) => builder.nameOther(as && marks.length > 1 ? `${as}.${index + 1}` : as, id));
}

export function drawCenterline(
	sketch: SketchDocument,
	builder: SketchBuilder,
	operation: Operation<'add_centerline'>
): void {
	const { between, extend } = operation;
	const as = builder.readName(operation.as);
	const [first, second] = between.map(ref => builder.find(ref));
	const other = [first, second].find(({ id }) => id !== 'origin' && !sketch.hasOwnPrimitive(id));
	const lines = [first, second].filter(({ kind }) => kind === 'line').length;
	const spline = [first, second].some(({ id }) => sketch.splines.has(id));
	if (other || lines === 1 || spline)
		throw new Error('A centerline goes through two centers (circles, arcs, ellipses, points), or between two lines.');
	const axis = addCenterline(sketch, first.id, second.id, extend);
	if (!axis) throw new Error(`${between.join(' and ')} are at one place: there is no line through them.`);
	builder.nameOther(as, axis.id);
}
