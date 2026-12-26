import { AABB } from '../math/aabb';
import { regionsContainingPoint, findSketchRegions, pointInRegion, type SketchRegion } from '../math/regions';
import { Vec2, type XY } from '../math/vector';
import type { ISketchPrimitive } from '../model/primitives';
import { getCurveBounds } from '../model/selection';
import type { SketchDocument } from '../model/sketch';
import { CircularPatternConstraint, RectangularPatternConstraint } from '../solver/constraints';
import type { IConstraint } from '../solver/types';
import { sketchSections, type Coordinates, type SketchQuery } from './protocol';

type Report = Record<string, unknown>;

/** What holds a curve together is part of the curve. */
export const ownConstraints: ReadonlySet<string> = new Set([
	'arc_endpoints',
	'ellipse_axis',
	'elliptical_arc_endpoints',
	'drag_point',
]);
const maxRegions = 60;
/** Heights at which to look for a point inside a region, as parts of its own height. */
const scanLines = [0.5, 0.37, 0.63, 0.21, 0.79, 0.08, 0.92];

export const round = (value: number, digits = 4) => {
	const scale = 10 ** digits;
	return Math.round(value * scale) / scale || 0;
};
export const place = ({ x, y }: XY): Coordinates => [round(x), round(y)];

/** A point well inside a region, which its centroid need not be. */
export function pointInside(region: SketchRegion): Vec2 | undefined {
	const bounds = AABB.fromPoints(region.points);
	if (!bounds) return;
	let widest = 0;
	let found: Vec2 | undefined;
	for (const part of scanLines) {
		const y = bounds.min.y + (bounds.max.y - bounds.min.y) * part;
		const crossings = [region.points, ...region.holes]
			.flatMap(ring =>
				ring.flatMap((a, index) => {
					const b = ring[(index + 1) % ring.length];
					return a.y > y === b.y > y ? [] : [a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)];
				})
			)
			.sort((a, b) => a - b);
		for (let index = 0; index + 1 < crossings.length; index += 2) {
			const width = crossings[index + 1] - crossings[index];
			const point = new Vec2((crossings[index] + crossings[index + 1]) / 2, y);
			if (width <= widest || !pointInRegion(point, region)) continue;
			widest = width;
			found = point;
		}
		if (found && widest > (bounds.max.x - bounds.min.x) / 4) break;
	}
	return found;
}

export function regionsReport(sketch: SketchDocument): Report {
	const regions = findSketchRegions(sketch);
	return {
		regions: regions.slice(0, maxRegions).map(region => {
			const at = pointInside(region);
			return {
				approxArea: round(region.area),
				...(at ? { at: place(at) } : {}),
				...(region.holes.length ? { holes: region.holes.length } : {}),
			};
		}),
		...(regions.length > maxRegions ? { moreRegions: regions.length - maxRegions } : {}),
	};
}

/** The closed area around a place. */
export function regionAt(sketch: SketchDocument, point: Vec2): SketchRegion | undefined {
	const regions = findSketchRegions(sketch);
	return regions[regionsContainingPoint(point, regions).indexOf(true)];
}

/** Handles of a spline are drawn as lines, but belong to the spline. */
export function isDrawnCurve(sketch: SketchDocument, primitive: ISketchPrimitive): boolean {
	return primitive.type !== 'line' || !sketch.isSplineHandleLine(primitive.id);
}

export function curveCount(sketch: SketchDocument): number {
	return [...sketch.getCurvePrimitives()].filter(curve => isDrawnCurve(sketch, curve)).length;
}

export function isDimension(constraint: IConstraint): boolean {
	return constraint.isDimensional === true && constraint.value !== undefined;
}

function lineType(sketch: SketchDocument, { id }: ISketchPrimitive): Report {
	const own = sketch.lines.get(id) ?? sketch.circles.get(id) ?? sketch.arcs.get(id);
	const type = own
		? own.lineType
		: (sketch.ellipses.get(id) ?? sketch.ellipticalArcs.get(id) ?? sketch.splines.get(id))?.isConstruction
			? 'construction'
			: 'solid';
	return type === 'solid' ? {} : { lineType: type };
}

function curveReport(sketch: SketchDocument, curve: ISketchPrimitive): Report {
	const { id, type } = curve;
	const point = (pointId: string) => ({ id: pointId, at: place(sketch.getPoint(pointId)!) });
	const shape = (): Report => {
		const line = sketch.lines.get(id);
		if (line) return { start: point(line.p1Id), end: point(line.p2Id) };
		const circle = sketch.circles.get(id);
		if (circle) return { center: point(circle.centerId), radius: round(circle.radius) };
		const arc = sketch.arcs.get(id);
		if (arc) {
			return {
				center: point(arc.centerId),
				start: point(arc.startPointId),
				end: point(arc.endPointId),
				radius: round(arc.radius),
				...(arc.clockwise ? { clockwise: true } : {}),
			};
		}
		const ellipse = sketch.ellipses.get(id);
		if (ellipse) {
			return {
				center: point(ellipse.centerId),
				axes: [point(ellipse.majorAxisPointId), point(ellipse.minorAxisPointId)],
			};
		}
		const ellipticalArc = sketch.ellipticalArcs.get(id);
		if (ellipticalArc) {
			return {
				center: point(ellipticalArc.centerId),
				axes: [point(ellipticalArc.majorAxisPointId), point(ellipticalArc.minorAxisPointId)],
				start: point(ellipticalArc.startPointId),
				end: point(ellipticalArc.endPointId),
				...(ellipticalArc.clockwise ? { clockwise: true } : {}),
			};
		}
		const spline = sketch.splines.get(id)!;
		return {
			through: spline.splineType === 'fit',
			points: spline.pointIds.map(point),
			...(spline.isClosed ? { closed: true } : {}),
		};
	};
	const held = sketch.lastSolverResult?.constrainedParams;
	return {
		id,
		type,
		...shape(),
		...lineType(sketch, curve),
		...(curve.isConstrained(sketch, held) ? {} : { free: true }),
	};
}

/** What a dimension reads. One that shows a diameter keeps the radius. */
export function dimensionValue(constraint: IConstraint): number | undefined {
	const { value } = constraint;
	return value !== undefined && 'displayMode' in constraint && constraint.displayMode === 'diameter'
		? value * 2
		: value;
}

function dimensionReport(constraint: IConstraint): Report {
	const { id, type, entityIds, expression, isReference } = constraint;
	const orientation = 'orientation' in constraint ? constraint.orientation : undefined;
	const shown =
		'displayMode' in constraint && constraint.displayMode === 'diameter'
			? 'diameter'
			: type === 'distance' && (orientation === 'horizontal' || orientation === 'vertical')
				? `${orientation}_distance`
				: type;
	return {
		id,
		type: shown,
		of: entityIds,
		value: round(dimensionValue(constraint)!),
		...(expression ? { expression } : {}),
		...(isReference ? { measuresOnly: true } : {}),
	};
}

/** A pattern by what it repeats, and any other relation by what it holds between. */
function constraintReport(constraint: IConstraint): Report {
	const { id, type, entityIds } = constraint;
	const isPattern =
		constraint instanceof CircularPatternConstraint || constraint instanceof RectangularPatternConstraint;
	if (!isPattern) return { id, type, of: entityIds };
	const direction = (count: number, distance: number, line: string | null, way: string, expression?: string) => ({
		count,
		distance: round(distance),
		...(expression ? { expression } : {}),
		...(line ? { along: line } : {}),
		...(way === 'symmetric' ? { symmetric: true } : {}),
	});
	const copies = constraint.copies.map(({ createdEntityIds }) => {
		const curves = createdEntityIds.filter(entity => entity.type !== 'point');
		return (curves.length ? curves : createdEntityIds).map(entity => entity.id);
	});
	const ways =
		constraint instanceof CircularPatternConstraint
			? {
					center: constraint.centerPtId,
					count: constraint.quantity,
					...(constraint.distribution === 'full' ? {} : { angle: round(constraint.totalAngle) }),
					...(constraint.totalAngleExpression ? { expression: constraint.totalAngleExpression } : {}),
					...(constraint.distribution === 'symmetric' ? { symmetric: true } : {}),
				}
			: {
					first: direction(
						constraint.quantity1,
						constraint.distance1,
						constraint.line1Id,
						constraint.direction1,
						constraint.distance1Expression
					),
					...(constraint.quantity2 > 1
						? {
								second: direction(
									constraint.quantity2,
									constraint.distance2,
									constraint.line2Id,
									constraint.direction2,
									constraint.distance2Expression
								),
							}
						: {}),
				};
	const skip = constraint.suppression
		? constraint.suppressedIndices.map(index =>
				constraint instanceof CircularPatternConstraint ? index : [Math.floor(index / 1000), index % 1000]
			)
		: [];
	return { id, type, of: constraint.sourceObjectIds, ...ways, ...(skip.length ? { skip } : {}), copies };
}

/** Whether the solver found the constraints to agree. */
export function solverState(sketch: SketchDocument): 'solved' | 'conflict' {
	const status = sketch.lastSolverResult?.status;
	return status === 'OVER_CONSTRAINED' || status === 'MAX_ITERATIONS' ? 'conflict' : 'solved';
}

export const degreesOfFreedom = (sketch: SketchDocument) => sketch.lastSolverResult?.degreesOfFreedom ?? 0;

/** The size of what is drawn. Centers of arcs and handles of splines lie outside of it, and do not count. */
export function boundsReport(sketch: SketchDocument): Report {
	const curves = [...sketch.getCurvePrimitives()].filter(curve => isDrawnCurve(sketch, curve));
	const bounds = getCurveBounds(sketch, curves) ?? AABB.fromPoints(sketch.points.values());
	return bounds ? { bounds: { min: place(bounds.min), max: place(bounds.max) } } : {};
}

/** The sketch by the IDs that edits take. */
export function sketchReport(sketch: SketchDocument, { include = [...sketchSections], ids }: SketchQuery = {}): Report {
	const asked = new Set(include);
	const wanted = ids && new Set(ids);
	const curves = [...sketch.getCurvePrimitives()].filter(curve => isDrawnCurve(sketch, curve));
	const shown = wanted
		? curves.filter(({ id }) => wanted.has(id) || sketch.getPrimitivePointIds(id).some(point => wanted.has(point)))
		: curves;
	// A constraint of a curve that is shown often names its points only.
	const related = new Set(wanted);
	for (const { id } of shown) {
		related.add(id);
		for (const point of sketch.getPrimitivePointIds(id)) related.add(point);
	}
	const constraints = [...sketch.constraints.values()].filter(
		constraint =>
			!ownConstraints.has(constraint.type) &&
			!sketch.isSplineInternalConstraint(constraint) &&
			(!wanted || constraint.entityIds.some(id => related.has(id)))
	);
	const used = new Set(curves.flatMap(({ id }) => sketch.getPrimitivePointIds(id)));
	const loose = [...sketch.points.values()].filter(
		({ id }) => !used.has(id) && !sketch.isSplineHandlePoint(id) && (!wanted || wanted.has(id))
	);
	return {
		degreesOfFreedom: degreesOfFreedom(sketch),
		solver: solverState(sketch),
		...boundsReport(sketch),
		...(asked.has('parameters')
			? {
					parameters: sketch.getAllParameters().map(({ name, expression, value, comment }) => ({
						name,
						expression,
						value: round(value),
						...(comment ? { comment } : {}),
					})),
				}
			: {}),
		...(asked.has('curves')
			? {
					curves: shown.map(curve => curveReport(sketch, curve)),
					points: loose.map(point => ({ id: point.id, at: place(point) })),
					...(sketch.texts.size
						? {
								texts: [...sketch.texts.values()].map(({ id, text, fontFamily, height }) => ({
									id,
									text,
									fontFamily,
									height: round(height),
								})),
							}
						: {}),
					...(sketch.images.size
						? {
								images: [...sketch.images.values()].map(image => ({
									id: image.id,
									fileName: image.fileName,
									center: place(image),
									width: round(image.width),
									height: round(image.height),
								})),
							}
						: {}),
				}
			: {}),
		...(asked.has('dimensions') ? { dimensions: constraints.filter(isDimension).map(dimensionReport) } : {}),
		...(asked.has('constraints')
			? {
					constraints: constraints.filter(constraint => !isDimension(constraint)).map(constraintReport),
				}
			: {}),
		...(asked.has('regions') ? regionsReport(sketch) : {}),
	};
}
