import { canBeNamed } from '../model/entityNames';
import type { SketchDocument } from '../model/sketch';

export type CurveEnd = 'start' | 'end' | 'center';

export function pointOf(sketch: SketchDocument, id: string, end: CurveEnd): string | undefined {
	const line = sketch.getLine(id);
	if (line) return end === 'start' ? line.p1Id : end === 'end' ? line.p2Id : undefined;
	const arc = sketch.arcs.get(id) ?? sketch.ellipticalArcs.get(id);
	if (arc) return end === 'start' ? arc.startPointId : end === 'end' ? arc.endPointId : arc.centerId;
	const spline = sketch.splines.get(id);
	if (spline)
		return end === 'start'
			? spline.pointIds[0]
			: end === 'end'
				? spline.pointIds[spline.pointIds.length - 1]
				: undefined;
	return end === 'center' ? (sketch.circles.get(id) ?? sketch.ellipses.get(id))?.centerId : undefined;
}

/** Splits `base.start` into the curve and which of its points. */
export function splitEnd(ref: string): { curve: string; end: CurveEnd } | undefined {
	const dot = ref.lastIndexOf('.');
	const end = ref.slice(dot + 1);
	return dot > 0 && (end === 'start' || end === 'end' || end === 'center')
		? { curve: ref.slice(0, dot), end }
		: undefined;
}

/** The names of the parts of a shape, such as `plate.bottom`. */
export const partNames = (sketch: SketchDocument, shape: string): string[] =>
	[...sketch.names]
		.filter(([id, name]) => name.startsWith(`${shape}.`) && canBeNamed(sketch, id))
		.map(([, name]) => name);

/** The curves of a shape, in the order they were drawn. */
export const curvesOf = (sketch: SketchDocument, shape: string): string[] =>
	[...sketch.getCurvePrimitives()]
		.map(({ id }) => id)
		.filter(id => sketch.hasOwnPrimitive(id) && sketch.getName(id)?.startsWith(`${shape}.`));

/** The ID of what an ID, a name, or a name with the end of a curve stands for. */
export function resolve(sketch: SketchDocument, ref: string): string | undefined {
	if (canBeNamed(sketch, ref) || sketch.getPrimitive(ref)) return ref;
	if (ref === 'x' || ref === 'y') return `axis_${ref}`;
	const named = sketch.findByName(ref);
	if (named !== undefined) return named;
	const point = splitEnd(ref);
	const curve = point && resolve(sketch, point.curve);
	return curve === undefined ? undefined : pointOf(sketch, curve, point!.end);
}

/** How to call something in an answer: by its name, as the end of a curve that has one, or by its ID. */
export function refOf(sketch: SketchDocument, id: string): string {
	const name = sketch.getName(id);
	if (name !== undefined || !sketch.points.has(id)) return name ?? id;
	for (const [curve, curveName] of sketch.names) {
		if (!sketch.hasOwnPrimitive(curve)) continue;
		const end = (['start', 'end', 'center'] as const).find(each => pointOf(sketch, curve, each) === id);
		if (end) return `${curveName}.${end}`;
	}
	return id;
}
