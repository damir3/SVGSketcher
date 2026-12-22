import { collectSnapNeighbors, screenQueryCurve, snapPrimitives } from './geometryQueries';
import { alignmentSearch } from './alignmentSnap';
import { applySnapFeature, findSnapFeature } from './snapFeatures';
import { isWithinCurveSpan, type GeoCurve } from '../math/intersection';
import { getQueryKernel } from '../math/queries';
import { getAxisAlignment } from '../model/axisAlignment';
import { getJoinedPointIds } from '../model/constraintOperations';
import type { SketchDocument } from '../model/sketch';
import { isAutoConstraintEnabled } from '../settings/preferences';
import type { SketchLine, SketchPoint } from '../model/types';
import type { Viewport } from './viewport';
import { ORIGIN, Vec2 } from '../math/vector';
import { SNAP_GEOMETRY_DISTANCE_PX, SNAP_GRID_DISTANCE_PX, SNAP_POINT_DISTANCE_PX } from './distances';
import { isConstraintTool, type AlignmentMode, type SnapResult, type ToolType } from './tools';
import { showToast } from '../ui/toast';

export function getSelectedSplineIds(sketch: SketchDocument): Set<string> {
	const selectedSplineIds = new Set<string>(sketch.selection.splineIds);
	for (const spline of sketch.splines.values()) {
		if (spline.pointIds.some(pid => sketch.selection.pointIds.has(pid))) {
			selectedSplineIds.add(spline.id);
			continue;
		}
		if (spline.tangentLineIds) {
			for (const lid of spline.tangentLineIds) {
				const line = sketch.lines.get(lid);
				if (
					line &&
					(sketch.selection.lineIds.has(lid) ||
						sketch.selection.pointIds.has(line.p1Id) ||
						sketch.selection.pointIds.has(line.p2Id))
				) {
					selectedSplineIds.add(spline.id);
					break;
				}
			}
		}
	}
	return selectedSplineIds;
}

export function isSplineHandleLineVisible(
	sketch: SketchDocument,
	line: SketchLine,
	activeTool: ToolType,
	selectedSplineIds?: Set<string>
): boolean {
	if (!line.isSplineHandle || isConstraintTool(activeTool)) return true;
	if (
		sketch.selection.lineIds.has(line.id) ||
		sketch.selection.pointIds.has(line.p1Id) ||
		sketch.selection.pointIds.has(line.p2Id)
	) {
		return true;
	}
	if (!line.parentSplineId) return false;
	if (selectedSplineIds) return selectedSplineIds.has(line.parentSplineId);
	const parentSpline = sketch.splines.get(line.parentSplineId);
	return Boolean(
		parentSpline &&
			(sketch.selection.splineIds.has(parentSpline.id) ||
				parentSpline.pointIds.some(pid => sketch.selection.pointIds.has(pid)))
	);
}

function cleanGridCoordinate(val: number, step: number): number {
	const stepStr = step.toString();
	const decimalIdx = stepStr.indexOf('.');
	const decimals = decimalIdx >= 0 ? Math.min(stepStr.length - decimalIdx - 1 + 4, 10) : 4;
	return parseFloat(val.toFixed(decimals));
}

function snapLineToCoordinate(
	line: SketchLine,
	sketch: SketchDocument,
	viewport: Viewport,
	world: Vec2,
	nearestGrid: Vec2 | null
): Pick<SnapResult, 'worldPos' | 'screenPos'> | null {
	const segment = line.toGeoCurve(sketch);
	if (!segment) return null;
	const { p1, p2 } = segment;
	const coordinates: ['x' | 'y', number][] = [
		['x', 0],
		['y', 0],
	];
	if (nearestGrid) coordinates.unshift(['x', nearestGrid.x], ['y', nearestGrid.y]);
	let best: Pick<SnapResult, 'worldPos' | 'screenPos'> | null = null;
	let bestDistance = SNAP_GEOMETRY_DISTANCE_PX;
	for (const [axis, coordinate] of coordinates) {
		const delta = p2[axis] - p1[axis];
		const tolerance = coordinate === 0 ? SNAP_GEOMETRY_DISTANCE_PX : SNAP_GRID_DISTANCE_PX;
		if (delta === 0 || Math.abs(world[axis] - coordinate) * viewport.zoom > tolerance) continue;
		const t = (coordinate - p1[axis]) / delta;
		if (t < 0 || t > 1) continue;
		const worldPos = p1.clone().lerp(p2, t);
		worldPos[axis] = coordinate;
		const distance = world.distanceTo(worldPos) * viewport.zoom;
		if (distance < bestDistance) {
			bestDistance = distance;
			best = { worldPos, screenPos: viewport.worldToScreen(worldPos) };
		}
	}
	return best;
}

export interface SnapReferences {
	readonly vertices: readonly SketchPoint[];
	readonly curves: readonly GeoCurve[];
}

function snapReferenceCurves(
	curves: readonly GeoCurve[],
	viewport: Viewport,
	screenPos: Vec2,
	threshold: number,
	nearby?: GeoCurve[]
): SnapResult | null {
	if (!curves.length) return null;
	const screenCurves = curves.map(curve => screenQueryCurve(curve, viewport));
	if (nearby) collectSnapNeighbors(curves, screenCurves, screenPos, nearby);
	const hit = getQueryKernel().closest(screenCurves, screenPos, threshold, true, SNAP_GEOMETRY_DISTANCE_PX);
	if (!hit?.point) return null;

	const curve = curves[hit.index];
	const screen = Vec2.from(hit.point);
	const world = curve.type === 'segment' ? curve.p1.clone().lerp(curve.p2, hit.param!) : viewport.screenToWorld(screen);
	const type =
		curve.type === 'segment'
			? 'line'
			: curve.type === 'arc'
				? 'circle'
				: curve.type === 'elliptical_arc'
					? 'ellipse'
					: curve.type;
	return { type, id: curve.id, reference: true, worldPos: world, screenPos: screen };
}

export function findSnapTarget(
	sketch: SketchDocument,
	viewport: Viewport,
	screenPos: Vec2,
	options: {
		activeTool: ToolType;
		isSnapModifierPressed: boolean;
		/** Grid and alignment guides. Snaps to geometry and axes do not depend on it. */
		isSnappingEnabled: boolean;
		excludePointId?: string;
		allowGrid?: boolean;
		alignment?: AlignmentMode;
		references?: SnapReferences;
	}
): SnapResult | null {
	const {
		activeTool,
		isSnapModifierPressed,
		isSnappingEnabled,
		excludePointId,
		allowGrid = true,
		alignment = activeTool === 'point' || activeTool === 'line',
		references,
	} = options;
	// Suppress all snapping if snap modifier is held (metaKey on Mac, ctrlKey on Windows)
	if (isSnapModifierPressed) {
		return null;
	}

	// Priority 1: Point snapping (Always active, highest priority)
	const pointSnapDistPx = SNAP_POINT_DISTANCE_PX;
	let closestPointDist = pointSnapDistPx;
	let foundPoint: SnapResult | null = null;

	// Geometry that moves with the dragged point cannot be a snap target.
	const excludedSplineIds = new Set<string>();
	const excludedLineIds = new Set<string>();
	const excludedPointIds = new Set<string>();
	const movingPointIds = new Set<string>();
	if (excludePointId) {
		movingPointIds.add(excludePointId);
		for (const id of getJoinedPointIds(sketch, excludePointId)) {
			if (id !== 'origin' && !sketch.isPointFixed(id)) movingPointIds.add(id);
		}
	}
	for (const movingId of movingPointIds) {
		excludedPointIds.add(movingId);
		for (const { line, midId } of sketch.getDragMidpointLines(movingId)) {
			if (midId !== movingId) continue;
			excludedLineIds.add(line.id);
			excludedPointIds.add(line.p1Id);
			excludedPointIds.add(line.p2Id);
		}
		for (const spline of sketch.splines.values()) {
			const handles = (spline.tangentLineIds ?? []).map(id => sketch.lines.get(id));
			if (
				!spline.pointIds.includes(movingId) &&
				!handles.some(line => line?.p1Id === movingId || line?.p2Id === movingId)
			) {
				continue;
			}
			excludedSplineIds.add(spline.id);
			for (const line of handles) {
				if (!line) continue;
				excludedLineIds.add(line.id);
				if (spline.splineType === 'fit') {
					excludedPointIds.add(line.p1Id);
					excludedPointIds.add(line.p2Id);
				}
			}
		}
	}

	const selectedSplineIds = getSelectedSplineIds(sketch);
	const guides =
		isSnappingEnabled && alignment && !excludePointId && isAutoConstraintEnabled('alignment')
			? alignmentSearch(viewport, screenPos, alignment)
			: undefined;

	for (const pt of sketch.points.values()) {
		if (excludedPointIds.has(pt.id)) continue;
		// If point belongs to a spline handle or control polygon, only snap if spline is selected or constraint tool active
		let isHiddenSplinePoint = false;
		if (!isConstraintTool(activeTool)) {
			for (const spline of sketch.splines.values()) {
				if (selectedSplineIds.has(spline.id)) continue;
				if (spline.splineType === 'control') {
					const isEndpoint = pt.id === spline.pointIds[0] || pt.id === spline.pointIds[spline.pointIds.length - 1];
					if (!isEndpoint && spline.pointIds.includes(pt.id)) {
						isHiddenSplinePoint = true;
						break;
					}
				} else if (spline.tangentLineIds) {
					for (const lid of spline.tangentLineIds) {
						const l = sketch.lines.get(lid);
						if (l && (l.p1Id === pt.id || l.p2Id === pt.id)) {
							isHiddenSplinePoint = true;
							break;
						}
					}
				}
				if (isHiddenSplinePoint) break;
			}
		}
		if (isHiddenSplinePoint) continue;

		const s = viewport.worldToScreen(pt);
		guides?.add(pt, s);
		const d = screenPos.distanceTo(s);
		if (d < closestPointDist) {
			closestPointDist = d;
			foundPoint = { type: 'point', id: pt.id, worldPos: pt.clone(), screenPos: s };
		}
	}

	for (const vertex of references?.vertices ?? []) {
		const screen = viewport.worldToScreen(vertex);
		if (guides && sketch.getPoint(vertex.id)) guides.add(vertex, screen);
		const distance = screenPos.distanceTo(screen);
		if (distance < closestPointDist) {
			closestPointDist = distance;
			foundPoint = { type: 'point', id: vertex.id, reference: true, worldPos: vertex.clone(), screenPos: screen };
		}
	}

	if (excludePointId !== 'origin') {
		const sOrigin = viewport.worldToScreen(ORIGIN);
		const dOrigin = screenPos.distanceTo(sOrigin);
		if (dOrigin < closestPointDist) {
			closestPointDist = dOrigin;
			foundPoint = { type: 'point', id: 'origin', worldPos: new Vec2(0, 0), screenPos: sOrigin };
		}
	}

	if (foundPoint) {
		// Keep sharing the existing vertex when a quadrant is an ellipse control.
		for (const group of [sketch.ellipses, sketch.ellipticalArcs]) {
			for (const ellipse of group.values()) {
				if (foundPoint.id === ellipse.majorAxisPointId || foundPoint.id === ellipse.minorAxisPointId) {
					if (ellipse.type === 'elliptical_arc') {
						const arc = ellipse.toGeoCurve(sketch);
						if (!arc || !isWithinCurveSpan(foundPoint.worldPos, arc)) continue;
					}
					foundPoint.feature = {
						kind: 'quadrant',
						axis: foundPoint.id === ellipse.majorAxisPointId ? 'major' : 'minor',
					};
					return foundPoint;
				}
			}
		}
		return foundPoint;
	}

	// Priority 2: Line, Circle/Arc, Ellipse & Spline snapping
	const geomSnapDistPx = SNAP_GEOMETRY_DISTANCE_PX;
	const candidates = [];

	for (const prim of sketch.getCurvePrimitives()) {
		if (prim.type === 'spline') {
			if (excludedSplineIds.has(prim.id)) continue;
		} else if (movingPointIds.size && prim.getPointIds().some(id => movingPointIds.has(id))) {
			continue;
		}
		if (prim.type === 'line') {
			const line = prim as SketchLine;
			if (excludedLineIds.has(line.id)) continue;
			if (!isSplineHandleLineVisible(sketch, line, activeTool, selectedSplineIds)) continue;
		}

		candidates.push(prim);
	}
	const nearby: GeoCurve[] = [];
	const foundGeom = snapPrimitives(candidates, sketch, viewport, screenPos, geomSnapDistPx, nearby);
	const referenceSnap =
		references &&
		snapReferenceCurves(references.curves, viewport, screenPos, foundGeom?.dist ?? geomSnapDistPx, nearby);
	if (nearby.length) {
		const feature = findSnapFeature(nearby, viewport, screenPos, references?.curves);
		if (feature) return feature;
	}
	const geometrySnap: SnapResult | null =
		referenceSnap ||
		(foundGeom && {
			type: foundGeom.type,
			id: foundGeom.id,
			worldPos: foundGeom.worldPos,
			screenPos: foundGeom.screenPos,
		});

	if (!allowGrid) return geometrySnap ?? guides?.result() ?? null;
	if (geometrySnap && geometrySnap.type !== 'line') return geometrySnap;

	const world = viewport.screenToWorld(screenPos);
	const { step, subStep } = viewport.getGridStep();
	const subStepPx = subStep * viewport.zoom;
	const gridStep = subStepPx >= 6 ? subStep : step;
	const nearestWorld = new Vec2(
		cleanGridCoordinate(Math.round(world.x / gridStep) * gridStep, gridStep),
		cleanGridCoordinate(Math.round(world.y / gridStep) * gridStep, gridStep)
	);
	if (geometrySnap) {
		const line = geometrySnap.id ? sketch.lines.get(geometrySnap.id) : undefined;
		const coordinateSnap =
			line && snapLineToCoordinate(line, sketch, viewport, world, isSnappingEnabled ? nearestWorld : null);
		return coordinateSnap ? { ...geometrySnap, ...coordinateSnap } : geometrySnap;
	}

	// Priority 3: Coordinate axes, then alignment guides, then grid
	const sOrigin = viewport.worldToScreen(ORIGIN);
	const dAxisX = Math.abs(screenPos.y - sOrigin.y);
	const dAxisY = Math.abs(screenPos.x - sOrigin.x);
	const nearestScreen = viewport.worldToScreen(nearestWorld);

	const axis = dAxisX < geomSnapDistPx && dAxisX <= dAxisY ? 'x' : dAxisY < geomSnapDistPx ? 'y' : null;
	if (axis) {
		const isX = axis === 'x';
		const snapToGrid =
			isSnappingEnabled &&
			Math.abs(isX ? screenPos.x - nearestScreen.x : screenPos.y - nearestScreen.y) <= SNAP_GRID_DISTANCE_PX;
		return {
			type: 'line',
			id: isX ? 'axis_x' : 'axis_y',
			worldPos: isX
				? new Vec2(snapToGrid ? nearestWorld.x : world.x, 0)
				: new Vec2(0, snapToGrid ? nearestWorld.y : world.y),
			screenPos: isX
				? new Vec2(snapToGrid ? nearestScreen.x : screenPos.x, sOrigin.y)
				: new Vec2(sOrigin.x, snapToGrid ? nearestScreen.y : screenPos.y),
		};
	}

	const aligned = guides?.result();
	if (aligned) return aligned;

	if (isSnappingEnabled && screenPos.distanceTo(nearestScreen) <= SNAP_GRID_DISTANCE_PX) {
		return {
			type: 'grid',
			worldPos: nearestWorld,
			screenPos: nearestScreen,
		};
	}

	return null;
}

export function applySnapConstraint(sketch: SketchDocument, pointId: string, snap: SnapResult | null): void {
	sketch.inferConstraints(() => addSnapConstraint(sketch, pointId, snap));
}

function addSnapConstraint(sketch: SketchDocument, pointId: string, snap: SnapResult | null): void {
	if (snap?.alignment) {
		const { x, y } = snap.alignment;
		sketch.withDeferredSolve(() => {
			if (x && x !== pointId && sketch.getPoint(x)) sketch.addVerticalConstraint(x, pointId);
			if (y && y !== pointId && sketch.getPoint(y)) sketch.addHorizontalConstraint(y, pointId);
		});
		return;
	}
	if (!snap?.id) return;
	const { feature } = snap;
	// The point keeps its place at the midpoint, but is only held on the curve.
	const attachesFeature = feature?.kind !== 'midpoint' || isAutoConstraintEnabled('midpoint');
	if (feature && snap.type !== 'point' && attachesFeature) {
		if (applySnapFeature(sketch, pointId, snap.id, feature)) {
			showToast(`Point constrained to ${feature.kind}`);
		}
		return;
	}
	if (snap.type === 'point' && snap.id !== pointId) {
		if (snap.id === 'origin') {
			if (sketch.addOriginCoincidentConstraint(pointId)) {
				showToast('Coincident with origin applied');
			}
		} else {
			const added = sketch.addCoincidentConstraint(pointId, snap.id);
			if (added) showToast(`${added.type === 'concentric' ? 'Concentric' : 'Coincident'} constraint applied`);
		}
	} else if (snap.type === 'line') {
		if (snap.id === 'axis_x' || snap.id === 'axis_y') {
			const axis = snap.id === 'axis_x' ? 'x' : 'y';
			if (sketch.addPointOnAxisConstraint(pointId, axis)) {
				showToast(`Point constrained to ${axis.toUpperCase()}-axis`);
			}
		} else if (sketch.addPointOnLineConstraint(pointId, snap.id)) {
			showToast('Point constrained to line');
		}
	} else if (snap.type === 'circle') {
		if (sketch.addPointOnCircleConstraint(pointId, snap.id)) {
			showToast('Point constrained to circle');
		}
	} else if (snap.type === 'ellipse') {
		const isArc = sketch.ellipticalArcs.has(snap.id);
		if (sketch.addPointOnEllipseConstraint(pointId, snap.id)) {
			showToast(isArc ? 'Point constrained to elliptical arc' : 'Point constrained to ellipse');
		}
	} else if (snap.type === 'spline') {
		if (sketch.addPointOnSplineConstraint(pointId, snap.id)) {
			showToast('Point constrained to spline');
		}
	}
}

function detectAxisAlignment(p1: Vec2, p2: Vec2): 'horizontal' | 'vertical' | null {
	const dir = new Vec2().subVectors(p2, p1);
	if (Math.abs(dir.x) < 1e-6 && Math.abs(dir.y) < 1e-6) return null;
	const angleDeg = dir.angleToXAxisDeg();
	if (angleDeg < 1.0) return 'horizontal';
	return 90 - angleDeg < 1.0 ? 'vertical' : null;
}

export function applyAutoOrientation(sketch: SketchDocument, p1Id: string, p2Id: string): void {
	if (!isAutoConstraintEnabled('orientation')) return;
	const p1 = sketch.getPoint(p1Id);
	const p2 = sketch.getPoint(p2Id);
	if (!p1 || !p2) return;

	const axis = detectAxisAlignment(p1, p2);
	if (!axis) return;

	const isHoriz = axis === 'horizontal';
	// Both ends may already be held in line, for example by lying on the same axis.
	if (getAxisAlignment(sketch).shares(isHoriz ? 'y' : 'x', p1Id, p2Id)) return;
	sketch.inferConstraints(() =>
		isHoriz ? sketch.addHorizontalConstraint(p1Id, p2Id) : sketch.addVerticalConstraint(p1Id, p2Id)
	);
	showToast(`${isHoriz ? 'Horizontal' : 'Vertical'} constraint applied`);
}

export function computeAxisSnappedWorldPos(
	startPos: Vec2,
	targetPos: Vec2,
	snap: SnapResult | null,
	isSnapModifierPressed: boolean
): { pos: Vec2; axis: 'horizontal' | 'vertical' | null } {
	const axis =
		isSnapModifierPressed || snap || !isAutoConstraintEnabled('orientation')
			? null
			: detectAxisAlignment(startPos, targetPos);
	if (axis === 'horizontal') return { pos: new Vec2(targetPos.x, startPos.y), axis };
	if (axis === 'vertical') return { pos: new Vec2(startPos.x, targetPos.y), axis };
	return { pos: targetPos, axis: null };
}
