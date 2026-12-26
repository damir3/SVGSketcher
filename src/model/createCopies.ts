import { patternDirections } from '../math/copyGeometry';
import type {
	CircularPatternConstraint,
	PatternCopyData,
	RectangularPatternConstraint,
	RectangularPatternCopyData,
} from '../solver/constraints';
import { prepareCopies } from './copyGeometry';
import type { SketchDocument } from './sketch';

export interface CreatedItem {
	id: string;
	type: 'point' | 'line' | 'circle' | 'arc' | 'ellipse' | 'elliptical_arc' | 'spline';
}

/** Mirrors objects and keeps the copies symmetric to them. Null when the line has no length. */
export function mirrorObjects(
	sketch: SketchDocument,
	objectIds: Iterable<string>,
	mirrorLineId: string
): CreatedItem[] | null {
	const mirrorLine = sketch.getLine(mirrorLineId);
	if (!mirrorLine) return null;
	const pA = sketch.points.get(mirrorLine.p1Id);
	const pB = sketch.points.get(mirrorLine.p2Id);
	if (!pA || !pB) return null;

	const prepared = prepareCopies(
		sketch,
		[...objectIds].filter(id => id !== mirrorLineId),
		[{ type: 'mirror', a: pA, b: pB }]
	)[0];
	if (!prepared.result.valid) {
		return null;
	}

	sketch.beginTransaction();

	// Map from original point ID to reflected point ID
	const pointMap = new Map<string, string>();

	const getOrReflectPoint = (origPtId: string): string => {
		if (pointMap.has(origPtId)) {
			return pointMap.get(origPtId)!;
		}
		const pt = sketch.points.get(origPtId);
		if (!pt) return origPtId;

		// Only sketch points can be shared with the new geometry.
		if (
			!sketch.isFixedReference(origPtId) &&
			(origPtId === mirrorLine.p1Id ||
				origPtId === mirrorLine.p2Id ||
				(prepared.near(origPtId, pt) && !sketch.isSplineHandlePoint(origPtId)))
		) {
			pointMap.set(origPtId, origPtId);
			if (origPtId !== mirrorLine.p1Id && origPtId !== mirrorLine.p2Id) {
				if (mirrorLine.id === 'axis_x') {
					sketch.addPointOnAxisConstraint(origPtId, 'x');
				} else if (mirrorLine.id === 'axis_y') {
					sketch.addPointOnAxisConstraint(origPtId, 'y');
				} else {
					sketch.addPointOnLineConstraint(origPtId, mirrorLine.id);
				}
			}
			return origPtId;
		}

		// Reflect point
		const refPos = prepared.point(origPtId, pt);
		const newPt = sketch.addPoint(refPos, false);
		pointMap.set(origPtId, newPt.id);

		// Automatically add SymmetryConstraint
		sketch.addSymmetryConstraint(origPtId, newPt.id, mirrorLine.id, true);
		return newPt.id;
	};

	const newCreatedItems: CreatedItem[] = [];

	// Mirror each primitive in objectIds
	for (const objId of objectIds) {
		if (objId === mirrorLineId) continue; // Cannot mirror mirror line across itself

		// 1. Line
		const line = sketch.lines.get(objId);
		if (line) {
			const np1Id = getOrReflectPoint(line.p1Id);
			const np2Id = getOrReflectPoint(line.p2Id);
			if (np1Id !== np2Id) {
				const newLine = sketch.addLine(np1Id, np2Id, line.isSplineHandle ? 'construction' : line.lineType);
				newCreatedItems.push({ id: newLine.id, type: 'line' });
			}
			continue;
		}

		// 2. Circle
		const circle = sketch.circles.get(objId);
		if (circle) {
			const nCenterId = getOrReflectPoint(circle.centerId);
			const newCircle = sketch.addCircle(nCenterId, circle.radius, circle.lineType);
			sketch.addEqualRadiusConstraint(circle.id, newCircle.id);
			newCreatedItems.push({ id: newCircle.id, type: 'circle' });
			continue;
		}

		// 3. Arc
		const arc = sketch.arcs.get(objId);
		if (arc) {
			const nCenterId = getOrReflectPoint(arc.centerId);
			const nStartId = getOrReflectPoint(arc.startPointId);
			const nEndId = getOrReflectPoint(arc.endPointId);
			const newArc = sketch.addArc(nCenterId, nStartId, nEndId, arc.radius, !arc.clockwise, arc.lineType);
			sketch.inferConstraints(() => sketch.addEqualRadiusConstraint(arc.id, newArc.id));
			newCreatedItems.push({ id: newArc.id, type: 'arc' });
			continue;
		}

		// 4. Ellipse
		const ellipse = sketch.ellipses.get(objId);
		if (ellipse) {
			const nCenterId = getOrReflectPoint(ellipse.centerId);
			const nMajorId = getOrReflectPoint(ellipse.majorAxisPointId);
			const nMinorId = getOrReflectPoint(ellipse.minorAxisPointId);
			const newEllipse = sketch.addEllipse(nCenterId, nMajorId, nMinorId, ellipse.isConstruction);
			newCreatedItems.push({ id: newEllipse.id, type: 'ellipse' });
			continue;
		}

		// 5. Elliptical Arc
		const elArc = sketch.ellipticalArcs.get(objId);
		if (elArc) {
			const nCenterId = getOrReflectPoint(elArc.centerId);
			const nMajorId = getOrReflectPoint(elArc.majorAxisPointId);
			const nMinorId = getOrReflectPoint(elArc.minorAxisPointId);
			const nStartId = getOrReflectPoint(elArc.startPointId);
			const nEndId = getOrReflectPoint(elArc.endPointId);
			const newElArc = sketch.addEllipticalArc(
				nCenterId,
				nMajorId,
				nMinorId,
				nStartId,
				nEndId,
				!elArc.clockwise,
				elArc.isConstruction
			);
			newCreatedItems.push({ id: newElArc.id, type: 'elliptical_arc' });
			continue;
		}

		const spline = sketch.splines.get(objId);
		if (spline) {
			const copy = sketch.copySpline(spline, getOrReflectPoint);
			newCreatedItems.push({ id: copy.id, type: 'spline' });
			continue;
		}

		// Standalone Point
		const pt = sketch.points.get(objId);
		if (pt) {
			const nPtId = getOrReflectPoint(pt.id);
			if (nPtId !== pt.id) {
				newCreatedItems.push({ id: nPtId, type: 'point' });
			}
			continue;
		}
	}

	sketch.solve();
	sketch.commitTransaction();
	return newCreatedItems;
}

export interface CircularPatternOptions {
	sourceIds: string[];
	centerPointId: string;
	/** With the original. */
	quantity: number;
	distribution: 'full' | 'partial' | 'symmetric';
	angle: number;
	angleExpression?: string;
	suppression: boolean;
	suppressedIndices: number[];
}

/** Null when there is no center, or no copy is left. */
export function createCircularPattern(
	sketch: SketchDocument,
	options: CircularPatternOptions
): CircularPatternConstraint | null {
	const { sourceIds, centerPointId, quantity, distribution, angle, suppression, suppressedIndices } = options;
	const center = sketch.points.get(centerPointId);
	if (!center) return null;
	const suppressed = new Set(suppression ? suppressedIndices : []);
	const keys = Array.from({ length: quantity - 1 }, (_, i) => i + 1).filter(k => !suppressed.has(k));
	const prepared = prepareCopies(
		sketch,
		sourceIds,
		keys.map(index => ({ type: 'circular' as const, center, index, quantity, distribution, angle }))
	);
	sketch.beginTransaction();

	const copies = keys
		.map((k, i) => sketch.generatePatternCopy(centerPointId, sourceIds, k, quantity, distribution, angle, prepared[i]))
		.filter((copy): copy is PatternCopyData => copy !== null);
	if (copies.length === 0) {
		sketch.rollbackTransaction();
		return null;
	}

	const constraint = sketch.addCircularPatternConstraint(
		centerPointId,
		sourceIds,
		distribution,
		angle,
		quantity,
		suppression,
		suppressedIndices,
		copies,
		undefined,
		false,
		options.angleExpression
	);

	sketch.solve();
	sketch.commitTransaction();
	return constraint;
}

export interface RectangularPatternOptions {
	sourceIds: string[];
	/** The first direction goes along this line, or along the X axis; the second one is square to it by default. */
	line1Id: string | null;
	quantity1: number;
	distance1: number;
	distance1Expression?: string;
	direction1: 'one_direction' | 'symmetric';
	line2Id: string | null;
	quantity2: number;
	distance2: number;
	distance2Expression?: string;
	direction2: 'one_direction' | 'symmetric';
	suppression: boolean;
	/** Each is 1000 * i + j. */
	suppressedIndices: number[];
}

/** Null when no copy is left. */
export function createRectangularPattern(
	sketch: SketchDocument,
	options: RectangularPatternOptions
): RectangularPatternConstraint | null {
	const { sourceIds, line1Id, line2Id, quantity1, quantity2, distance1, distance2, direction1, direction2 } = options;
	const maxI = Math.abs(distance1) > 1e-6 ? quantity1 : 1;
	const maxJ = Math.abs(distance2) > 1e-6 ? quantity2 : 1;

	const paramMap = new Map<string, number>();
	for (const [id, { x, y }] of sketch.points) {
		paramMap.set(`${id}.x`, x);
		paramMap.set(`${id}.y`, y);
	}
	const line1 = line1Id ? sketch.lines.get(line1Id) : null;
	const line2 = line2Id ? sketch.lines.get(line2Id) : null;
	const { u1, u2 } = patternDirections(paramMap, line1, line2);

	const suppressed = new Set(options.suppression ? options.suppressedIndices : []);
	const indices: Array<{ i: number; j: number }> = [];
	for (let i = 0; i < maxI; i++)
		for (let j = 0; j < maxJ; j++) if ((i || j) && !suppressed.has(i * 1000 + j)) indices.push({ i, j });
	const prepared = prepareCopies(
		sketch,
		sourceIds,
		indices.map(({ i, j }) => ({
			type: 'rectangular' as const,
			i,
			j,
			distance1,
			direction1,
			distance2,
			direction2,
			u1,
			u2,
		}))
	);
	sketch.beginTransaction();

	const copies = indices
		.map(({ i, j }, k) =>
			sketch.generateRectangularPatternCopy(
				sourceIds,
				i,
				j,
				distance1,
				direction1,
				distance2,
				direction2,
				u1,
				u2,
				prepared[k]
			)
		)
		.filter((copy): copy is RectangularPatternCopyData => copy !== null);
	if (copies.length === 0) {
		sketch.rollbackTransaction();
		return null;
	}

	const constraint = sketch.addRectangularPatternConstraint(
		sourceIds,
		line1Id,
		line2Id,
		quantity1,
		distance1,
		direction1,
		quantity2,
		distance2,
		direction2,
		options.suppression,
		options.suppressedIndices,
		copies,
		undefined,
		options.distance1Expression,
		options.distance2Expression
	);

	sketch.solve();
	sketch.commitTransaction();
	return constraint;
}
