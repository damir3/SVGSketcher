import type { SketchDocument } from '../model/sketch';
import {
	detachEqualLengths,
	matchesEndpoints,
	remapLineConstraints,
	remapRoundConstraint,
	updateArcSweep,
} from '../model/constraintLinks';
import type { SketchPoint } from '../model/types';
import {
	DistanceConstraint,
	HorizontalConstraint,
	VerticalConstraint,
	CoincidentConstraint,
	PointOnLineConstraint,
	PointToLineDistanceConstraint,
	PointOnCircleConstraint,
	PointOnEllipseConstraint,
	PointOnSplineConstraint,
	MidpointConstraint,
} from '../solver/constraints';
import { Vec2 } from './vector';
import type { GeoCurve } from './intersection';
import { computeNaturalFitHandles } from './spline';
import { getGeometryKernel } from '../kernel';

export type ExtendPrimitiveType = 'line' | 'arc' | 'elliptical_arc' | 'spline';

export interface ExtendCandidate {
	target: GeoCurve;
	targetType: ExtendPrimitiveType;
	targetId: string;
	/** 'start' or 'end' - which endpoint is being extended */
	edge: 'start' | 'end';
	/** The current endpoint position that is being extended */
	fromPoint: Vec2;
	/** The target position to which the primitive will extend */
	toPoint: Vec2;
	/** If extending to an intersection with another curve */
	intersectedCurveId?: string;
	intersectedCurveType?: string;
	/** If arc is extending into a full circle/ellipse */
	becomesFullLoop?: boolean;
	/** Type of preview to render */
	previewType: 'line' | 'arc' | 'spline';
	previewData?: any;
}

/**
 * Finds the nearest extendable primitive near the given screen position.
 */
export function findExtendTarget(ctx: any, screen: Vec2, thresholdPx = 18): GeoCurve | null {
	const sketch = ctx.sketch as SketchDocument;
	let bestDist = thresholdPx;
	let bestCurve: GeoCurve | null = null;

	const checkCollection = <
		T extends {
			distanceTo: (s: Vec2, sk: SketchDocument, vp: any, d: number) => number | null;
			toGeoCurve: (sk: SketchDocument) => GeoCurve | null;
		},
	>(
		items: Iterable<T>,
		skip?: (item: T) => boolean
	) => {
		for (const item of items) {
			if (skip?.(item)) continue;
			const d = item.distanceTo(screen, sketch, ctx.viewport, bestDist);
			if (d !== null && d < bestDist) {
				bestDist = d;
				bestCurve = item.toGeoCurve(sketch);
			}
		}
	};

	checkCollection(sketch.lines.values(), line => Boolean(line.isSplineHandle));
	checkCollection(sketch.arcs.values());
	checkCollection(sketch.ellipticalArcs.values());
	checkCollection(sketch.splines.values(), spline => Boolean(spline.isClosed && spline.splineType !== 'control'));

	return bestCurve;
}

/**
 * Calculates the extension candidate for the hovered curve and cursor position.
 */
export function findExtendCandidate(
	_sketch: SketchDocument,
	target: GeoCurve,
	allCurves: GeoCurve[],
	cursorWorldPos: Vec2
): ExtendCandidate | null {
	const editing = getGeometryKernel().editing;
	if (!editing) throw new Error('Curve editing requires the Rust/WASM kernel');
	const result = editing.extend(target, allCurves, cursorWorldPos);
	if (!result) return null;
	if (target.type === 'circle' || target.type === 'ellipse') throw new Error('Invalid native extend target');
	const end = result.edge === 'end';
	const fromPoint =
		target.type === 'segment'
			? end
				? target.p2
				: target.p1
			: target.type === 'spline'
				? Vec2.from(result.from)
				: end
					? target.end
					: target.start;
	const toPoint = result.fullLoop ? fromPoint : Vec2.from(result.to);
	const candidate: ExtendCandidate = {
		target,
		targetType: target.type === 'segment' ? 'line' : target.type,
		targetId: target.id,
		edge: result.edge,
		fromPoint,
		toPoint,
		previewType: target.type === 'segment' ? 'line' : target.type === 'spline' ? 'spline' : 'arc',
	};
	if (!result.fullLoop) {
		const cutter = result.source === undefined ? undefined : (allCurves[result.source] ?? target);
		candidate.intersectedCurveId = cutter?.id;
		candidate.intersectedCurveType = cutter?.type;
	}
	if (target.type === 'arc' || target.type === 'elliptical_arc') {
		candidate.becomesFullLoop = result.fullLoop;
		const geometry =
			target.type === 'arc'
				? { center: target.center, radius: target.radius }
				: { center: target.center, majorAxisPoint: target.majorAxisPoint, minorAxisPoint: target.minorAxisPoint };
		candidate.previewData = result.fullLoop
			? { ...geometry, ...(target.type === 'arc' ? { becomesFullCircle: true } : { becomesFullEllipse: true }) }
			: { ...geometry, from: fromPoint, to: toPoint, clockwise: end ? !!target.clockwise : !target.clockwise };
	} else candidate.previewData = { from: fromPoint, to: toPoint };
	return candidate;
}

function removeExternalPointConstraints(sketch: SketchDocument, movingEndId: string, fixedEndId?: string): void {
	const toRemove: string[] = [];
	for (const c of sketch.constraints.values()) {
		if (
			c instanceof PointOnLineConstraint ||
			c instanceof PointOnCircleConstraint ||
			c instanceof PointOnEllipseConstraint ||
			c instanceof PointOnSplineConstraint
		) {
			if (c.pointId === movingEndId) toRemove.push(c.id);
		} else if (fixedEndId && (c instanceof HorizontalConstraint || c instanceof VerticalConstraint)) {
			const p1 = c.p1Id;
			const p2 = c.p2Id;
			if ((p1 === movingEndId && p2 !== fixedEndId) || (p2 === movingEndId && p1 !== fixedEndId)) {
				toRemove.push(c.id);
			}
		}
	}
	for (const cid of toRemove) {
		sketch.removeConstraint(cid);
	}
}

function attachExtendIntersectionConstraint(
	sketch: SketchDocument,
	pointId: string,
	intersectedCurveId?: string,
	intersectedCurveType?: string
): void {
	if (!intersectedCurveId) return;
	if (intersectedCurveType === 'line' || intersectedCurveType === 'segment') {
		sketch.addPointOnLineConstraint(pointId, intersectedCurveId);
	} else if (intersectedCurveType === 'circle' || intersectedCurveType === 'arc') {
		sketch.addPointOnCircleConstraint(pointId, intersectedCurveId);
	} else if (intersectedCurveType === 'ellipse' || intersectedCurveType === 'elliptical_arc') {
		sketch.addPointOnEllipseConstraint(pointId, intersectedCurveId);
	} else if (intersectedCurveType === 'spline') {
		sketch.addPointOnSplineConstraint(pointId, intersectedCurveId);
	}
}

function isEndpointConnected(sketch: SketchDocument, excludeId: string, pointId: string): boolean {
	for (const curve of sketch.getCurvePrimitives()) {
		if (curve.id !== excludeId && curve.getPointIds(sketch).includes(pointId)) return true;
	}
	const line = sketch.lines.get(excludeId);
	for (const c of sketch.constraints.values()) {
		if (!c.entityIds.includes(pointId)) continue;
		if (c instanceof CoincidentConstraint || c.type === 'circular_pattern' || c.type === 'rectangular_pattern')
			return true;
		if (c instanceof PointOnCircleConstraint && c.pointId === pointId && c.circleId !== excludeId) return true;
		if (c.isReference) continue;
		// Only an unbound length of this line can be resized along with the endpoint.
		if (
			c instanceof DistanceConstraint &&
			(!line || c.expression || !matchesEndpoints(c.p1Id, c.p2Id, line.p1Id, line.p2Id))
		)
			return true;
		if (
			c instanceof PointToLineDistanceConstraint &&
			c.constrainedLineId !== excludeId &&
			(c.pointId === pointId || c.secondPointId === pointId)
		)
			return true;
	}
	return false;
}

/**
 * Executes the extension into the SketchDocument.
 */
export function executeExtend(
	sketch: SketchDocument,
	candidate: ExtendCandidate
): { createdEntityId?: string; modifiedEntityId: string } | null {
	const { targetType, targetId, edge, toPoint, becomesFullLoop, intersectedCurveId, intersectedCurveType } = candidate;

	if (targetType === 'line') {
		const line = sketch.lines.get(targetId);
		if (!line) return null;

		const movingEndId = edge === 'end' ? line.p2Id : line.p1Id;
		const fixedEndId = edge === 'end' ? line.p1Id : line.p2Id;
		const movingPt = sketch.points.get(movingEndId);
		if (!movingPt) return null;

		return sketch.withDeferredSolve(() => {
			const constraints = sketch.getConstraintsForEntity('line', line.id);
			detachEqualLengths(sketch, line, constraints);
			let newEndId = movingEndId;
			if (movingPt.fixed || isEndpointConnected(sketch, line.id, movingEndId)) {
				newEndId = sketch.addPoint(toPoint).id;
				remapLineConstraints(sketch, line, movingEndId, newEndId, 'extend');
				if (edge === 'end') line.p2Id = newEndId;
				else line.p1Id = newEndId;
				sketch.addPointOnLineConstraint(movingEndId, line.id);
			} else {
				removeExternalPointConstraints(sketch, movingEndId, fixedEndId);
				movingPt.copy(toPoint);
				const fixedPt = sketch.points.get(fixedEndId)!;
				for (const c of constraints) {
					if (
						!(c instanceof DistanceConstraint) ||
						c.isReference ||
						c.circleIds ||
						!matchesEndpoints(c.p1Id, c.p2Id, fixedEndId, movingEndId)
					)
						continue;
					c.targetDistance =
						c.orientation === 'horizontal'
							? Math.abs(toPoint.x - fixedPt.x)
							: c.orientation === 'vertical'
								? Math.abs(toPoint.y - fixedPt.y)
								: fixedPt.distanceTo(toPoint);
					c.value = c.targetDistance;
				}
			}
			attachExtendIntersectionConstraint(sketch, newEndId, intersectedCurveId, intersectedCurveType);
			return { modifiedEntityId: line.id };
		});
	}

	if (targetType === 'arc') {
		const arc = sketch.arcs.get(targetId);
		if (!arc) return null;
		const movingEndId = edge === 'end' ? arc.endPointId : arc.startPointId;
		const movingPt = sketch.points.get(movingEndId);
		if (!movingPt) return null;
		return sketch.withDeferredSolve(() => {
			const constraints = sketch.getConstraintsForEntity('arc', arc.id);
			if (becomesFullLoop) {
				const circle = sketch.addCircle(arc.centerId, arc.radius, arc.lineType);
				const keep = new Set([arc.startPointId, arc.endPointId].filter(id => isEndpointConnected(sketch, arc.id, id)));
				for (const c of constraints) remapRoundConstraint(c, arc.id, circle.id, 'circle');
				sketch.passName(arc.id, circle.id);
				sketch.removeEntity(arc.id, keep);
				for (const id of keep) sketch.addPointOnCircleConstraint(id, circle.id);
				return { createdEntityId: circle.id, modifiedEntityId: arc.id };
			}

			let newEndId = movingEndId;
			if (movingPt.fixed || isEndpointConnected(sketch, arc.id, movingEndId)) {
				newEndId = sketch.addPoint(toPoint).id;
				sketch.replaceArcEndpoint(arc, edge, newEndId);
				sketch.addPointOnCircleConstraint(movingEndId, arc.id);
			} else {
				removeExternalPointConstraints(sketch, movingEndId);
				movingPt.copy(toPoint);
			}
			updateArcSweep(sketch, arc, constraints, 'extend');
			attachExtendIntersectionConstraint(sketch, newEndId, intersectedCurveId, intersectedCurveType);
			return { modifiedEntityId: arc.id };
		});
	}

	if (targetType === 'elliptical_arc') {
		const ea = sketch.ellipticalArcs.get(targetId);
		if (!ea) return null;

		if (becomesFullLoop) {
			const ellipse = sketch.addEllipse(ea.centerId, ea.majorAxisPointId, ea.minorAxisPointId, ea.isConstruction);
			sketch.passName(ea.id, ellipse.id);
			sketch.removeEntity(ea.id);
			sketch.solve();
			return { createdEntityId: ellipse.id, modifiedEntityId: ea.id };
		}

		const movingEndId = edge === 'end' ? ea.endPointId : ea.startPointId;
		const movingPt = sketch.points.get(movingEndId);
		if (!movingPt) return null;

		movingPt.x = toPoint.x;
		movingPt.y = toPoint.y;
		sketch.solve();
		return { modifiedEntityId: ea.id };
	}

	if (targetType === 'spline') {
		const spline = sketch.splines.get(targetId);
		if (!spline) return null;

		const newPt = sketch.addPoint(toPoint);
		if (spline.splineType === 'control') {
			extendControlSpline(sketch, spline, edge, toPoint, newPt);
		} else {
			extendFitSpline(sketch, spline, edge, toPoint, newPt);
		}

		if (intersectedCurveId !== spline.id) {
			attachExtendIntersectionConstraint(sketch, newPt.id, intersectedCurveId, intersectedCurveType);
		}

		sketch.rebuildParamManager();
		sketch.solve();
		return { modifiedEntityId: spline.id };
	}

	return null;
}

function addHandlePolygonLine(sketch: SketchDocument, splineId: string, p1Id: string, p2Id: string): string {
	const polyLine = sketch.addLine(p1Id, p2Id, 'spline_handle');
	polyLine.parentSplineId = splineId;
	return polyLine.id;
}

function addFitHandle(
	sketch: SketchDocument,
	splineId: string,
	fitPt: SketchPoint,
	h1Pos: Vec2,
	h2Pos: Vec2,
	isAutomaticSplineHandle: boolean
): string {
	const h1 = sketch.addPoint(h1Pos);
	const h2 = sketch.addPoint(h2Pos);
	const hLine = sketch.addLine(h1.id, h2.id, 'spline_handle');
	hLine.parentSplineId = splineId;
	hLine.isAutomaticSplineHandle = isAutomaticSplineHandle;
	const d1 = fitPt.distanceTo(h1Pos);
	const d2 = fitPt.distanceTo(h2Pos);
	const ratio = d1 + d2 > 1e-6 ? d1 / (d1 + d2) : 0.5;
	sketch.addConstraint(new MidpointConstraint(sketch.nextId('c_mid'), fitPt.id, h1.id, h2.id, 1.0, ratio));
	return hLine.id;
}

function defaultClampedKnots(pointCount: number): number[] {
	if (pointCount <= 4) return [0, 0, 0, 0, 1, 1, 1, 1];
	const spans = pointCount - 3;
	const knots = [0, 0, 0, 0];
	for (let i = 1; i < spans; i++) knots.push(i);
	knots.push(spans, spans, spans, spans);
	return knots;
}

/**
 * Extends a control spline by appending/prepending a straight tangent cubic span
 * while keeping all existing Bezier spans invariant.
 */
function extendControlSpline(
	sketch: SketchDocument,
	spline: NonNullable<ReturnType<SketchDocument['splines']['get']>>,
	edge: 'start' | 'end',
	toPoint: Vec2,
	newPt: SketchPoint
): void {
	const oldPtIds = [...spline.pointIds];
	const oldPts = oldPtIds.map(id => sketch.points.get(id)).filter((p): p is SketchPoint => !!p);
	const oldCurve = spline.toGeoCurve(sketch);
	const oldBoundaryPt = edge === 'end' ? oldPts[oldPts.length - 1] : oldPts[0];
	const oldBoundaryId = edge === 'end' ? oldPtIds[oldPtIds.length - 1] : oldPtIds[0];
	if (!oldBoundaryPt || !oldBoundaryId) return;

	const delta = new Vec2().subVectors(toPoint, oldBoundaryPt);
	// For 'end': oldEnd -> e1 -> e2 -> newPt; for 'start': newPt -> e1 -> e2 -> oldStart.
	const e1Pos =
		edge === 'end'
			? oldBoundaryPt.clone().addScaledVector(delta, 1 / 3)
			: toPoint.clone().addScaledVector(delta, -1 / 3);
	const e2Pos =
		edge === 'end'
			? toPoint.clone().addScaledVector(delta, -1 / 3)
			: oldBoundaryPt.clone().addScaledVector(delta, 1 / 3);
	const e1Pt = sketch.addPoint(e1Pos);
	const e2Pt = sketch.addPoint(e2Pos);
	spline.isClosed = false;

	if (oldPts.length < 4 && oldCurve && oldCurve.bezierSegments.length === 1) {
		// Low-degree (< 4 pts) B-splines ignore knots in bsplineToBezier; elevate the existing span cleanly.
		const seg0 = oldCurve.bezierSegments[0];
		if (spline.tangentLineIds) {
			for (const lid of spline.tangentLineIds) sketch.removeEntity(lid);
		}
		const b1Pt = sketch.addPoint(seg0[1]);
		const b2Pt = sketch.addPoint(seg0[2]);
		const startId = oldPtIds[0];
		const endId = oldPtIds[oldPtIds.length - 1];
		const middleUnusedId = oldPtIds.length === 3 ? oldPtIds[1] : null;
		const baseIds = [startId, b1Pt.id, b2Pt.id, endId];
		spline.pointIds =
			edge === 'end' ? [...baseIds, e1Pt.id, e2Pt.id, newPt.id] : [newPt.id, e1Pt.id, e2Pt.id, ...baseIds];
		spline.knots = [0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 2];
		spline.tangentLineIds = [];
		for (let i = 0; i < spline.pointIds.length - 1; i++) {
			spline.tangentLineIds.push(addHandlePolygonLine(sketch, spline.id, spline.pointIds[i], spline.pointIds[i + 1]));
		}
		if (middleUnusedId) {
			const usedElsewhere =
				[...sketch.constraints.values()].some(c => c.entityIds.includes(middleUnusedId)) ||
				[...sketch.lines.values()].some(l => l.p1Id === middleUnusedId || l.p2Id === middleUnusedId);
			if (!usedElsewhere) sketch.points.delete(middleUnusedId);
		}
		return;
	}

	const baseKnots =
		spline.knots && spline.knots.length === oldPtIds.length + 4
			? [...spline.knots]
			: defaultClampedKnots(oldPtIds.length);

	if (!spline.tangentLineIds) spline.tangentLineIds = [];
	const spanPts =
		edge === 'end' ? [oldBoundaryId, e1Pt.id, e2Pt.id, newPt.id] : [newPt.id, e1Pt.id, e2Pt.id, oldBoundaryId];
	const spanLines = [0, 1, 2].map(i => addHandlePolygonLine(sketch, spline.id, spanPts[i], spanPts[i + 1]));
	if (edge === 'end') {
		const kNew = baseKnots[baseKnots.length - 1] + 1;
		spline.knots = [...baseKnots.slice(0, -1), kNew, kNew, kNew, kNew];
		spline.pointIds.push(e1Pt.id, e2Pt.id, newPt.id);
		spline.tangentLineIds.push(...spanLines);
	} else {
		const kStart = baseKnots[0];
		spline.knots = [kStart, kStart, kStart, kStart, ...baseKnots.slice(1).map(k => k + 1)];
		spline.pointIds.unshift(newPt.id, e1Pt.id, e2Pt.id);
		spline.tangentLineIds.unshift(...spanLines);
	}
}

/**
 * Extends a fit spline without modifying existing handles or segments.
 * Only freezes the old boundary handle (so Catmull-Rom updates do not bend the prior segment),
 * clamps its outward side if shorter extension requires it, and appends the new endpoint handle.
 */
function extendFitSpline(
	sketch: SketchDocument,
	spline: NonNullable<ReturnType<SketchDocument['splines']['get']>>,
	edge: 'start' | 'end',
	toPoint: Vec2,
	newPt: SketchPoint
): void {
	const oldPts = spline.pointIds.map(pid => sketch.points.get(pid)).filter((p): p is SketchPoint => !!p);
	if (oldPts.length < 2) return;

	if (!spline.tangentLineIds || spline.tangentLineIds.length < oldPts.length) {
		const natural = computeNaturalFitHandles(oldPts);
		spline.tangentLineIds = oldPts.map((pt, i) =>
			addFitHandle(sketch, spline.id, pt, natural[i].h1, natural[i].h2, true)
		);
	}

	const oldBoundaryIdx = edge === 'end' ? oldPts.length - 1 : 0;
	const oldBoundaryPt = oldPts[oldBoundaryIdx];
	const oldBoundaryLineId = spline.tangentLineIds[oldBoundaryIdx];
	const oldBoundaryLine = oldBoundaryLineId ? sketch.lines.get(oldBoundaryLineId) : undefined;

	const delta = new Vec2().subVectors(toPoint, oldBoundaryPt);
	const extLen = delta.length();
	const tHat = delta.clone().normalizeOrNull(1e-9);

	let dIn = extLen > 1e-6 ? extLen / 3 : 1;
	if (oldBoundaryLine) {
		// Prevent solve() from recomputing this endpoint's handle with the interior Catmull-Rom rule.
		oldBoundaryLine.isAutomaticSplineHandle = false;
		const h1 = sketch.points.get(oldBoundaryLine.p1Id);
		const h2 = sketch.points.get(oldBoundaryLine.p2Id);
		if (h1 && h2) {
			const inPt = edge === 'end' ? h1 : h2;
			const outPt = edge === 'end' ? h2 : h1;
			dIn = oldBoundaryPt.distanceTo(inPt);
			const outVec = new Vec2().subVectors(outPt, oldBoundaryPt);
			const outLen = outVec.length();
			const isAligned = extLen > 1e-6 && outLen > 1e-6 && tHat !== null && outVec.dot(tHat) / outLen > 1 - 1e-6;
			if (tHat && extLen > 1e-6 && (!isAligned || outLen > extLen * 0.5 || outLen <= 1e-6)) {
				const newOutLen = Math.min(outLen > 1e-6 ? outLen : extLen / 3, extLen * 0.5);
				outPt.x = oldBoundaryPt.x + tHat.x * newOutLen;
				outPt.y = oldBoundaryPt.y + tHat.y * newOutLen;
				const newRatio = dIn + newOutLen > 1e-6 ? (edge === 'end' ? dIn : newOutLen) / (dIn + newOutLen) : 0.5;
				for (const c of Array.from(sketch.constraints.values())) {
					if (
						c instanceof MidpointConstraint &&
						c.midId === oldBoundaryPt.id &&
						c.p1Id === oldBoundaryLine.p1Id &&
						c.p2Id === oldBoundaryLine.p2Id
					) {
						sketch.constraints.set(c.id, new MidpointConstraint(c.id, c.midId, c.p1Id, c.p2Id, c.weight, newRatio));
						break;
					}
				}
			}
		}
	}

	const oppositeIdx = edge === 'end' ? 0 : oldPts.length - 1;
	const oppositePt = oldPts[oppositeIdx];
	if (oppositePt && toPoint.distanceTo(oppositePt) < 1e-3) {
		const oppLine = sketch.lines.get(spline.tangentLineIds[oppositeIdx]);
		if (oppLine) oppLine.isAutomaticSplineHandle = false;
	}

	const dir = tHat ?? new Vec2(1, 0);
	const dNew = extLen > 1e-6 ? Math.min(dIn > 1e-6 ? dIn : extLen / 3, extLen / 3) : 1;
	const dirSign = edge === 'end' ? 1 : -1;
	const newH1Pos = toPoint.clone().addScaledVector(dir, -dirSign * dNew);
	const newH2Pos = toPoint.clone().addScaledVector(dir, dirSign * dNew);
	const newHLineId = addFitHandle(sketch, spline.id, newPt, newH1Pos, newH2Pos, false);

	if (edge === 'end') {
		spline.pointIds.push(newPt.id);
		spline.tangentLineIds.push(newHLineId);
	} else {
		spline.pointIds.unshift(newPt.id);
		spline.tangentLineIds.unshift(newHLineId);
	}
}
