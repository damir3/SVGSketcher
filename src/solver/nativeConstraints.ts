import { perimeterModes } from '../math/circleDistance';
import {
	FixedConstraint,
	DragPointConstraint,
	CoincidentConstraint,
	ConcentricConstraint,
	HorizontalConstraint,
	VerticalConstraint,
	RadiusConstraint,
	EqualRadiusConstraint,
	DistanceConstraint,
	EqualLengthConstraint,
	MidpointConstraint,
	PointOnCircleConstraint,
	PointOnLineConstraint,
	ParallelConstraint,
	PerpendicularConstraint,
	CollinearConstraint,
	AngleConstraint,
	TangentLineCircleConstraint,
	TangentCircleCircleConstraint,
	EllipseAxisConstraint,
	PointOnEllipseConstraint,
	ArcEndpointsConstraint,
	EllipticalArcEndpointsConstraint,
	PointToLineDistanceConstraint,
	SymmetryConstraint,
	CircularPatternConstraint,
	RectangularPatternConstraint,
	OffsetConstraint,
	PointOnSplineConstraint,
} from './constraints';
import type { IConstraint } from './types';
import { type Description, point, scalar, constant } from './nativeConstraintData';
import { describePatternConstraint } from './nativePatterns';
import { describeSplineConstraint } from './nativeSplines';
import { arcEndpointKey, smoothOffsetJunctions } from './offsetJunctions';
import { AutomaticSplineHandlesConstraint } from './constraints/automaticSplineHandles';
import { readParamPoint } from './constraints/base';
export interface ConstraintRow {
	constraint: IConstraint;
	row: number;
}
export interface CompiledConstraints {
	data: Float64Array;
	fallbackAll: ConstraintRow[];
	fallbackHard: ConstraintRow[];
	nativeCount: number;
}

const classes = new Set<Function>([
	FixedConstraint,
	DragPointConstraint,
	CoincidentConstraint,
	ConcentricConstraint,
	HorizontalConstraint,
	VerticalConstraint,
	RadiusConstraint,
	EqualRadiusConstraint,
	DistanceConstraint,
	EqualLengthConstraint,
	MidpointConstraint,
	PointOnCircleConstraint,
	PointOnLineConstraint,
	ParallelConstraint,
	PerpendicularConstraint,
	CollinearConstraint,
	AngleConstraint,
	TangentLineCircleConstraint,
	TangentCircleCircleConstraint,
	EllipseAxisConstraint,
	PointOnEllipseConstraint,
	ArcEndpointsConstraint,
	EllipticalArcEndpointsConstraint,
	PointToLineDistanceConstraint,
	SymmetryConstraint,
	CircularPatternConstraint,
	RectangularPatternConstraint,
	OffsetConstraint,
	PointOnSplineConstraint,
	AutomaticSplineHandlesConstraint,
]);
const isAxis = (id: string) => id === 'axis_x' || id === 'axis_y';

export function describeNativeConstraint(c: IConstraint): Description | Description[] | null {
	const constructor = c.constructor as Function & { prototype: IConstraint };
	// Overridden methods and custom/subclassed constraints retain their JS semantics.
	if (
		!classes.has(constructor) ||
		c.evaluate !== constructor.prototype.evaluate ||
		c.jacobian !== constructor.prototype.jacobian ||
		c.getEquationsCount !== constructor.prototype.getEquationsCount
	)
		return null;
	if (c instanceof FixedConstraint || c instanceof DragPointConstraint) {
		return {
			kind: 0,
			refs: [scalar(`${c.pointId}.x`, c.targetX), scalar(`${c.pointId}.y`, c.targetY)],
			a: c.targetX,
			b: c.targetY,
		};
	}
	if (c instanceof CoincidentConstraint) return { kind: 1, refs: [...point(c.p1Id), ...point(c.p2Id)], a: 0, b: 0 };
	if (c instanceof ConcentricConstraint)
		return { kind: 1, refs: [...point(c.c1CenterId), ...point(c.c2CenterId)], a: 0, b: 0 };
	if (c instanceof HorizontalConstraint || c instanceof VerticalConstraint) {
		return { kind: c instanceof HorizontalConstraint ? 2 : 3, refs: [...point(c.p1Id), ...point(c.p2Id)], a: 0, b: 0 };
	}
	if (c instanceof RadiusConstraint)
		return { kind: 4, refs: [scalar(`${c.circleId}.r`, c.targetRadius)], a: c.targetRadius, b: 0 };
	if (c instanceof EqualRadiusConstraint)
		return { kind: 5, refs: [scalar(`${c.circle1Id}.r`), scalar(`${c.circle2Id}.r`)], a: 0, b: 0 };
	if (c instanceof DistanceConstraint && c.circleIds) {
		if (c.perimeterMode)
			return {
				kind: 31,
				refs: [...point(c.p1Id), ...point(c.p2Id), scalar(`${c.circleIds[0]}.r`), scalar(`${c.circleIds[1]}.r`)],
				a: c.targetDistance,
				b: perimeterModes[c.perimeterMode].tag,
			};
		const gap: Description = {
			kind: 6,
			refs: [scalar(`${c.circleIds[0]}.r`), constant(0), scalar(`${c.circleIds[1]}.r`), constant(0)],
			a: c.targetDistance,
			b: 1,
			equations: 1,
		};
		return c.p1Id === c.p2Id
			? gap
			: [
					gap,
					{
						kind: 1,
						refs: [...point(c.p1Id), ...point(c.p2Id)],
						a: 0,
						b: 0,
						equations: 2,
					},
				];
	}
	if (c instanceof DistanceConstraint && c.side !== undefined && c.orientation !== 'aligned') {
		if (c.p1Id !== 'origin') return null;
		return {
			kind: 27,
			refs: [...point(c.p2Id), constant(c.side)],
			a: c.targetDistance,
			b: c.orientation === 'horizontal' ? 1 : 2,
		};
	}
	if (c instanceof DistanceConstraint)
		return {
			kind: 6,
			refs: [...point(c.p1Id), ...point(c.p2Id)],
			a: c.targetDistance,
			b: c.orientation === 'horizontal' ? 1 : c.orientation === 'vertical' ? 2 : 0,
		};
	if (c instanceof EqualLengthConstraint)
		return {
			kind: 7,
			refs: [...point(c.line1P1), ...point(c.line1P2), ...point(c.line2P1), ...point(c.line2P2)],
			a: 0,
			b: 0,
		};
	if (c instanceof MidpointConstraint)
		return { kind: 8, refs: [...point(c.midId), ...point(c.p1Id), ...point(c.p2Id)], a: c.ratio, b: 0 };
	if (c instanceof PointOnCircleConstraint)
		return {
			kind: 9,
			refs: [...point(c.pointId), ...point(c.circleCenterId), scalar(`${c.circleId}.r`, 10)],
			a: 0,
			b: 0,
		};
	if (c instanceof PointOnLineConstraint && c.axisCoordinate)
		return { kind: 27, refs: [...point(c.pointId), constant(1)], a: 0, b: c.axisCoordinate === 'x' ? 1 : 2 };
	if (c instanceof CollinearConstraint && c.axisCoordinate)
		return {
			kind: 28,
			refs: [scalar(`${c.l2P1}.${c.axisCoordinate}`), scalar(`${c.l2P2}.${c.axisCoordinate}`), constant(1)],
			a: 0,
			b: 1,
		};
	if (c instanceof PointOnLineConstraint)
		return {
			kind: 10,
			refs: [...point(c.pointId), ...point(c.lineP1Id), ...point(c.lineP2Id)],
			a: 0,
			b: 0,
			numeric: true,
		};
	if (c instanceof ParallelConstraint || c instanceof PerpendicularConstraint || c instanceof CollinearConstraint) {
		if (c instanceof CollinearConstraint && c.isThreePoint !== CollinearConstraint.prototype.isThreePoint) return null;
		return {
			kind: c instanceof ParallelConstraint ? 11 : c instanceof PerpendicularConstraint ? 12 : 13,
			refs: [...point(c.l1P1), ...point(c.l1P2), ...point(c.l2P1), ...point(c.l2P2)],
			a: c instanceof CollinearConstraint && c.isThreePoint() ? 1 : 0,
			b: 0,
			numeric: true,
		};
	}
	if (c instanceof AngleConstraint)
		return {
			kind: 14,
			refs: [
				...point(c.l1P1),
				...point(c.l1P2),
				...point(c.l2P1),
				...point(c.l2P2),
				constant(c.s1),
				constant(c.s2),
				constant(c.sign),
			],
			a: c.targetAngle,
			b: isAxis(c.line1Id) ? 1 : isAxis(c.line2Id) ? 2 : 0,
		};
	if (c instanceof TangentLineCircleConstraint)
		return {
			kind: 15,
			refs: [...point(c.circleCenterId), ...point(c.lineP1Id), ...point(c.lineP2Id), scalar(`${c.circleId}.r`, 10)],
			a: c.initialSide,
			b: 0,
			numeric: true,
		};
	if (c instanceof TangentCircleCircleConstraint) {
		if (c.sharedPointId)
			return {
				kind: 10,
				refs: [...point(c.sharedPointId), ...point(c.circle1CenterId), ...point(c.circle2CenterId)],
				a: 0,
				b: 0,
				numeric: true,
			};
		return {
			kind: 16,
			refs: [
				...point(c.circle1CenterId),
				...point(c.circle2CenterId),
				scalar(`${c.circle1Id}.r`, 10),
				scalar(`${c.circle2Id}.r`, 10),
			],
			a: !c.isInternal || !c.outerCircleId ? 0 : c.outerCircleId === c.circle1Id ? 1 : 2,
			b: 0,
			numeric: true,
		};
	}
	if (c instanceof EllipseAxisConstraint)
		return {
			kind: 12,
			refs: [...point(c.centerId), ...point(c.majorAxisPointId), ...point(c.centerId), ...point(c.minorAxisPointId)],
			a: 0,
			b: 0,
			numeric: true,
		};
	if (c instanceof PointOnEllipseConstraint)
		return {
			kind: 17,
			refs: [...point(c.centerId), ...point(c.majorAxisPointId), ...point(c.minorAxisPointId), ...point(c.pointId)],
			a: 0,
			b: 0,
			numeric: true,
		};
	if (c instanceof EllipticalArcEndpointsConstraint)
		return {
			kind: 18,
			refs: [
				...point(c.centerId),
				...point(c.majorAxisPointId),
				...point(c.minorAxisPointId),
				...point(c.startPointId),
				...point(c.endPointId),
			],
			a: 0,
			b: 0,
			numeric: true,
		};
	if (c instanceof ArcEndpointsConstraint)
		return {
			kind: 19,
			refs: [...point(c.centerId), ...point(c.startPointId), ...point(c.endPointId), scalar(`${c.arcId}.r`, 10)],
			a: 0,
			b: 0,
		};
	if (c instanceof PointToLineDistanceConstraint && c.axisCoordinate)
		return {
			kind: 28,
			refs: [
				scalar(`${c.pointId}.${c.axisCoordinate}`),
				scalar(`${c.secondPointId}.${c.axisCoordinate}`),
				constant(c.axisCoordinate === 'y' ? -c.side : c.side),
			],
			a: c.targetDistance,
			b: 0,
		};
	if (c instanceof PointToLineDistanceConstraint && c.secondPointId)
		return [c.pointId, c.secondPointId].map(id => ({
			kind: 20,
			refs: [...point(id), ...point(c.lineP1Id), ...point(c.lineP2Id)],
			a: c.targetDistance,
			b: c.side,
			numeric: true,
			equations: 1,
		}));
	if (c instanceof PointToLineDistanceConstraint)
		return {
			kind: 20,
			refs: [...point(c.pointId), ...point(c.lineP1Id), ...point(c.lineP2Id)],
			a: c.targetDistance,
			b: c.side,
			numeric: true,
		};
	return describePatternConstraint(c) ?? describeSplineConstraint(c);
}

// At a contact endpoint, signed distance to the line and distance to the
// endpoint have the same first derivative. Use the independent normal
// direction instead, only while the endpoint is constrained to this circle.
function circularContacts(constraints: IConstraint[]) {
	const contacts = new Map<string, Set<string>>();
	const add = (circle: string, point: string) => {
		let ids = contacts.get(circle);
		if (!ids) contacts.set(circle, (ids = new Set()));
		ids.add(point);
	};
	for (const c of constraints) {
		if (c.isReference || c.isSoft) continue;
		if (c instanceof PointOnCircleConstraint && describeNativeConstraint(c)) add(c.circleId, c.pointId);
		if (c instanceof ArcEndpointsConstraint && describeNativeConstraint(c)) {
			add(c.arcId, c.startPointId);
			add(c.arcId, c.endPointId);
		}
	}
	return contacts;
}

/** Records: [kind, allRow, hardRow/-1, weight, a, b, refCount, ...[freeIndex/-1, constant]]. */
export function compileNativeConstraints(
	constraints: IConstraint[],
	values: ReadonlyMap<string, number>,
	indices: ReadonlyMap<string, number>,
	descriptions?: ReadonlyMap<IConstraint, Description | Description[] | null>
): CompiledConstraints {
	const data: number[] = [],
		fallbackAll: ConstraintRow[] = [],
		fallbackHard: ConstraintRow[] = [];
	let row = 0,
		hardRow = 0,
		nativeCount = 0;
	let contacts: ReturnType<typeof circularContacts> | undefined;
	const smoothJunctions = smoothOffsetJunctions(constraints, values);
	for (const constraint of constraints) {
		if (constraint.isReference) continue;
		let description = descriptions?.get(constraint) ?? describeNativeConstraint(constraint);
		if (constraint instanceof TangentLineCircleConstraint && description && !constraint.isSoft) {
			contacts ??= circularContacts(constraints);
			const { circleId, circleCenterId, lineP1Id, lineP2Id } = constraint;
			const ids = contacts.get(circleId);
			const contact = ids?.has(lineP1Id) ? lineP1Id : ids?.has(lineP2Id) ? lineP2Id : null;
			if (contact && !(ids?.has(lineP1Id) && ids.has(lineP2Id))) {
				// Keep the signed distance equation if the line has crossed the center.
				const a = readParamPoint(values, lineP1Id);
				const direction = readParamPoint(values, lineP2Id).sub(a);
				const side = readParamPoint(values, circleCenterId).sub(a).cross(direction);
				if (side * constraint.initialSide > 0) {
					description = describeNativeConstraint(
						new PerpendicularConstraint(constraint.id, lineP1Id, lineP2Id, circleCenterId, contact)
					);
				}
			}
		}
		if (constraint instanceof ArcEndpointsConstraint && description && !constraint.isSoft && smoothJunctions.size) {
			const { arcId, centerId, startPointId, endPointId } = constraint;
			const ends = [startPointId, endPointId].map(id => smoothJunctions.get(arcEndpointKey(arcId, id)));
			if (ends.some(Boolean)) {
				description = [startPointId, endPointId].map(
					(id, i) =>
						ends[i] ?? {
							kind: 9,
							refs: [...point(id), ...point(centerId), scalar(`${arcId}.r`, 10)],
							a: 0,
							b: 0,
							equations: 1,
						}
				);
			}
		}
		const count = constraint.getEquationsCount();
		const parts = Array.isArray(description) ? description : description ? [description] : null;
		const records: number[][] = [];
		let offset = 0;
		const valid = parts?.every(part => {
			if (
				part.numeric &&
				part.refs.some(
					ref =>
						ref.id !== null &&
						indices.has(ref.id) &&
						!constraint.entityIds.some(entity => ref.id!.startsWith(`${entity}.`))
				)
			)
				return false;
			const record = [
				part.kind,
				row + offset,
				constraint.isSoft ? -1 : hardRow + offset,
				constraint.weight,
				part.a,
				part.b,
				part.refs.length,
			];
			for (const ref of part.refs) {
				record.push(
					ref.id === null ? -1 : (indices.get(ref.id) ?? -1),
					ref.id === null ? ref.fallback : (values.get(ref.id) ?? ref.fallback)
				);
			}
			offset += part.equations ?? count;
			records.push(record);
			return record.every(Number.isFinite);
		});
		if (valid && offset === count) {
			for (const record of records) for (const value of record) data.push(value);
			nativeCount++;
		} else {
			fallbackAll.push({ constraint, row });
			if (!constraint.isSoft) fallbackHard.push({ constraint, row: hardRow });
		}
		row += count;
		if (!constraint.isSoft) hardRow += count;
	}
	return { data: new Float64Array(data), fallbackAll, fallbackHard, nativeCount };
}
