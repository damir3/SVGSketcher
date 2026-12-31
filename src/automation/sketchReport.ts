import { AABB } from '../math/aabb';
import { findSketchRegions, pointInside, regionsContainingPoint, type SketchRegion } from '../math/regions';
import { Vec2, type XY } from '../math/vector';
import { labelPlace } from './dimensionLayout';
import { hatchedRegions } from '../model/hatching';
import type { SketchImage } from '../model/image';
import type { ISketchPrimitive } from '../model/primitives';
import { getCurveBounds } from '../model/selection';
import type { SketchText } from '../model/primitives/text';
import type { SketchDocument } from '../model/sketch';
import { allFrameParts, isFrameConstraint, looseFrameFreedom } from '../model/textFrames';
import {
	CenterLinesConstraint,
	CenterlineConstraint,
	CenterMarkConstraint,
	CircularPatternConstraint,
	DatumFeatureConstraint,
	GeometricToleranceConstraint,
	LeaderConstraint,
	NoteConstraint,
	SurfaceFinishConstraint,
	SymbolConstraint,
	RectangularPatternConstraint,
} from '../solver/constraints';
import type { IConstraint } from '../solver/types';
import { sketchSections, type Coordinates, type SketchQuery } from './protocol';
import { curvesOf, resolve } from './references';

type Report = Record<string, unknown>;

/** What holds a curve together is part of the curve. */
export const ownConstraints: ReadonlySet<string> = new Set([
	'arc_endpoints',
	'ellipse_axis',
	'elliptical_arc_endpoints',
	'drag_point',
]);
const maxRegions = 60;

export const round = (value: number, digits = 4) => {
	const scale = 10 ** digits;
	return Math.round(value * scale) / scale || 0;
};
export const place = ({ x, y }: XY): Coordinates => [round(x), round(y)];

export function regionsReport(sketch: SketchDocument): Report {
	const regions = findSketchRegions(sketch);
	const hatched = new Map(hatchedRegions(sketch, regions).map(({ region, hatch }) => [region, hatch]));
	return {
		regions: regions.slice(0, maxRegions).map(region => {
			const at = pointInside(region);
			const hatch = hatched.get(region);
			return {
				approxArea: round(region.area),
				...(at ? { at: place(at) } : {}),
				...(region.holes.length ? { holes: region.holes.length } : {}),
				...(hatch ? { hatching: { angle: hatch.angle, spacing: hatch.spacing } } : {}),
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

/** Handles of a spline are drawn as lines, but belong to the spline. So do the lines around a text. */
export function isDrawnCurve(sketch: SketchDocument, primitive: ISketchPrimitive): boolean {
	const { type, id } = primitive;
	return (
		type !== 'line' ||
		!(sketch.isSplineHandleLine(id) || [...sketch.texts.values()].some(text => text.rectangleLineIds?.includes(id)))
	);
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

/** The name of a shape stands for all of its curves. */
function idsOf(sketch: SketchDocument, ref: string): string[] {
	const id = resolve(sketch, ref);
	return id === undefined ? [ref, ...curvesOf(sketch, ref)] : [id];
}

/** What stands for something in an edit: its ID, and its name if it has one. */
export function known(sketch: SketchDocument, id: string): Report {
	const name = sketch.getName(id);
	return name === undefined ? { id } : { id, name };
}

function curveReport(sketch: SketchDocument, curve: ISketchPrimitive): Report {
	const { id, type } = curve;
	const point = (pointId: string) => ({ ...known(sketch, pointId), at: place(sketch.getPoint(pointId)!) });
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
		...known(sketch, id),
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

function dimensionReport(sketch: SketchDocument, constraint: IConstraint): Report {
	const { id, type, entityIds, expression, isReference, caption } = constraint;
	const orientation = 'orientation' in constraint ? constraint.orientation : undefined;
	const shown =
		'displayMode' in constraint && constraint.displayMode === 'diameter'
			? 'diameter'
			: type === 'distance' && (orientation === 'horizontal' || orientation === 'vertical')
				? `${orientation}_distance`
				: type;
	const at = labelPlace(sketch, constraint);
	return {
		...known(sketch, id),
		type: shown,
		of: entityIds,
		value: round(dimensionValue(constraint)!),
		...(expression ? { expression } : {}),
		...(isReference ? { measuresOnly: true } : {}),
		...caption,
		...(at ? { label: place(at) } : {}),
	};
}

function leaderReport(sketch: SketchDocument, leader: LeaderConstraint): Report {
	const { id, targetId, text, below } = leader;
	const [tip, at] = [leader.getTip(sketch), labelPlace(sketch, leader)];
	return {
		...known(sketch, id),
		to: targetId,
		text,
		...(below ? { below } : {}),
		...(tip ? { touches: place(tip) } : {}),
		...(at ? { label: place(at) } : {}),
	};
}

function symbolReport(sketch: SketchDocument, symbol: SymbolConstraint): Report {
	const at = labelPlace(sketch, symbol);
	return {
		...known(sketch, symbol.id),
		to: symbol.targetId,
		...(symbol instanceof SurfaceFinishConstraint ? { surfaceFinish: symbol.finish, text: symbol.text } : {}),
		...(symbol instanceof GeometricToleranceConstraint
			? {
					tolerance: symbol.kind,
					value: `${symbol.diameter ? 'Ø' : ''}${symbol.tolerance}`,
					...(symbol.modifier === 'none' ? {} : { modifier: symbol.modifier }),
					...(symbol.datums.length ? { datums: symbol.datums } : {}),
				}
			: {}),
		...(symbol instanceof DatumFeatureConstraint ? { datum: symbol.letter } : {}),
		...(at ? { label: place(at) } : {}),
	};
}

function centerMarkReport(sketch: SketchDocument, { id, targetId, aroundId, extend }: CenterMarkConstraint): Report {
	return { ...known(sketch, id), of: targetId, ...(aroundId ? { around: aroundId } : {}), extend: round(extend) };
}

function centerlineReport(sketch: SketchDocument, axis: CenterlineConstraint): Report {
	const [stroke] = axis.getStrokes(sketch);
	return {
		...known(sketch, axis.id),
		between: [axis.firstId, axis.secondId],
		extend: round(axis.extend),
		...(stroke ? { from: place(stroke[0]), to: place(stroke[1]) } : {}),
	};
}

function textReport(sketch: SketchDocument, entry: SketchText): Report {
	const { id, text, fontFamily, height, bold, italic, alignment, rectanglePointIds } = entry;
	const [topLeft, topRight] = entry.getRectangleCorners(sketch) ?? [];
	const angle = topLeft && topRight ? round((topLeft.angleToPoint(topRight) * 180) / Math.PI) : 0;
	return {
		...known(sketch, id),
		text,
		fontFamily,
		height: round(height),
		align: alignment,
		...(bold ? { bold } : {}),
		...(italic ? { italic } : {}),
		...(topLeft
			? {
					vertical: entry.verticalAlignment,
					...(angle ? { angle } : {}),
					corners: rectanglePointIds!.map(point => ({ ...known(sketch, point), at: place(sketch.getPoint(point)!) })),
				}
			: { on: entry.targetPrimitiveId, side: entry.placement }),
	};
}

/** A pattern by what it repeats, and any other relation by what it holds between. */
function constraintReport(sketch: SketchDocument, constraint: IConstraint): Report {
	const { id, type, entityIds } = constraint;
	const isPattern =
		constraint instanceof CircularPatternConstraint || constraint instanceof RectangularPatternConstraint;
	if (!isPattern) return { ...known(sketch, id), type, of: entityIds };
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
	return {
		...known(sketch, id),
		type,
		of: constraint.sourceObjectIds,
		...ways,
		...(skip.length ? { skip } : {}),
		copies,
	};
}

/** Whether the solver found the constraints to agree. */
export function solverState(sketch: SketchDocument): 'solved' | 'conflict' {
	const status = sketch.lastSolverResult?.status;
	return status === 'OVER_CONSTRAINED' || status === 'MAX_ITERATIONS' ? 'conflict' : 'solved';
}

/** What is left to define in the drawing. That a text can still be moved does not count. */
export const degreesOfFreedom = (sketch: SketchDocument) =>
	Math.max(0, (sketch.lastSolverResult?.degreesOfFreedom ?? 0) - looseFrameFreedom(sketch));

/** The size of what is drawn. Centers of arcs and handles of splines lie outside of it, and do not count. */
export function boundsReport(sketch: SketchDocument): Report {
	const curves = [...sketch.getCurvePrimitives()].filter(curve => isDrawnCurve(sketch, curve));
	const bounds = getCurveBounds(sketch, curves) ?? AABB.fromPoints(sketch.points.values());
	return bounds ? { bounds: { min: place(bounds.min), max: place(bounds.max) } } : {};
}

/** Of the picture itself, in pixels. */
export const sizeOf = ({ naturalWidth, naturalHeight }: Pick<SketchImage, 'naturalWidth' | 'naturalHeight'>) =>
	naturalWidth && naturalHeight ? ([naturalWidth, naturalHeight] as Coordinates) : undefined;

export function imageReport(image: SketchImage): Report {
	const size = sizeOf(image);
	return {
		id: image.id,
		fileName: image.fileName,
		center: place(image),
		width: round(image.width),
		height: round(image.height),
		...(image.angle ? { angle: round(image.angle) } : {}),
		opacity: round(image.opacity),
		...(size ? { pixels: size } : {}),
		// Of an opened sketch there is only the name, and an empty frame in its place.
		...(image.objectUrl ? {} : { fileMissing: true }),
	};
}

/** The sketch by the names and IDs that edits take. */
export function sketchReport(sketch: SketchDocument, { include = [...sketchSections], ids }: SketchQuery = {}): Report {
	const asked = new Set(include);
	const wanted = ids && new Set(ids.flatMap(ref => idsOf(sketch, ref)));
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
			!isFrameConstraint(sketch, constraint) &&
			(!wanted || constraint.entityIds.some(id => related.has(id)))
	);
	const used = allFrameParts(sketch);
	for (const { id } of curves) for (const point of sketch.getPrimitivePointIds(id)) used.add(point);
	const texts = [...sketch.texts.values()].filter(
		({ id, targetPrimitiveId }) => !wanted || wanted.has(id) || (targetPrimitiveId && wanted.has(targetPrimitiveId))
	);
	const leaders = constraints.filter(constraint => constraint instanceof LeaderConstraint);
	const symbols = constraints.filter(constraint => constraint instanceof SymbolConstraint);
	const marks = constraints.filter(constraint => constraint instanceof CenterMarkConstraint);
	const axes = constraints.filter(constraint => constraint instanceof CenterlineConstraint);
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
					points: loose.map(point => ({ ...known(sketch, point.id), at: place(point) })),
					...(texts.length ? { texts: texts.map(text => textReport(sketch, text)) } : {}),
					...(marks.length ? { centerMarks: marks.map(mark => centerMarkReport(sketch, mark)) } : {}),
					...(axes.length ? { centerlines: axes.map(axis => centerlineReport(sketch, axis)) } : {}),
					...(sketch.images.size
						? {
								images: [...sketch.images.values()].map(imageReport),
							}
						: {}),
				}
			: {}),
		...(asked.has('dimensions')
			? {
					dimensions: constraints.filter(isDimension).map(dimension => dimensionReport(sketch, dimension)),
					...(leaders.length ? { leaders: leaders.map(leader => leaderReport(sketch, leader)) } : {}),
					...(symbols.length ? { symbols: symbols.map(symbol => symbolReport(sketch, symbol)) } : {}),
				}
			: {}),
		...(asked.has('constraints')
			? {
					constraints: constraints
						.filter(
							constraint =>
								!isDimension(constraint) &&
								!(constraint instanceof NoteConstraint) &&
								!(constraint instanceof CenterLinesConstraint)
						)
						.map(constraint => constraintReport(sketch, constraint)),
				}
			: {}),
		...(asked.has('regions') ? regionsReport(sketch) : {}),
	};
}
