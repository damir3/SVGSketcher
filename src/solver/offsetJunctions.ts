import { readParamPoint } from './constraints/base';
import {
	ArcEndpointsConstraint,
	CoincidentConstraint,
	OffsetConstraint,
	TangentCircleCircleConstraint,
	TangentLineCircleConstraint,
	type OffsetCirclePair,
	type OffsetLinePair,
} from './constraints';
import { type Description, point } from './nativeConstraintData';
import type { IConstraint } from './types';

/** Centers closer than this give no direction for the common normal of two arcs. */
const MIN_CENTER_DISTANCE = 1e-6;

interface Junction {
	/** Constrained arc endpoint. It belongs to the arc of the last pair. */
	pointId: string;
	pairs: [OffsetLinePair | OffsetCirclePair, OffsetCirclePair];
}

const lineKey = (circleId: string, p1Id: string, p2Id: string) => [circleId, ...[p1Id, p2Id].sort()].join('|');
const circleKey = (id1: string, id2: string) => [id1, id2].sort().join('|');

export const arcEndpointKey = (arcId: string, pointId: string) => `${arcId}|${pointId}`;

/** Points where exactly two curves of one offset meet, at least one of them an arc. */
function offsetJunctions(
	offset: OffsetConstraint,
	arcs: ReadonlyMap<string, ArcEndpointsConstraint>,
	coincident: ReadonlyMap<string, CoincidentConstraint>
): Junction[] {
	// Curves restored after a collapse have separate endpoints joined by constraints.
	const joined = new Map<string, string>();
	for (const id of offset.junctionConstraintIds ?? []) {
		const c = coincident.get(id);
		if (c) joined.set(c.p2Id, c.p1Id);
	}
	const ends = new Map<string, { pointId: string; pair: OffsetLinePair | OffsetCirclePair }[]>();
	for (const pair of offset.pairs) {
		if (pair.kind === 'spline') continue;
		const arc = pair.kind === 'circle' ? arcs.get(pair.offId) : undefined;
		const pointIds =
			pair.kind === 'line' ? [pair.offP1Id, pair.offP2Id] : arc ? [arc.startPointId, arc.endPointId] : [];
		for (const pointId of pointIds) {
			const vertex = joined.get(pointId) ?? pointId;
			const group = ends.get(vertex);
			if (group) group.push({ pointId, pair });
			else ends.set(vertex, [{ pointId, pair }]);
		}
	}
	const junctions: Junction[] = [];
	for (const group of ends.values()) {
		if (group.length !== 2) continue;
		const [a, b] = group[1].pair.kind === 'circle' ? group : [group[1], group[0]];
		if (b.pair.kind === 'circle') junctions.push({ pointId: b.pointId, pairs: [a.pair, b.pair] });
	}
	return junctions;
}

/** Whether offsetting both tangent sources keeps them tangent. The sides disagree at a cusp. */
function staysTangent([a, b]: Junction['pairs'], values: ReadonlyMap<string, number>): boolean {
	const center = readParamPoint(values, b.origCenterId);
	if (a.kind === 'line') {
		const start = readParamPoint(values, a.origP1Id);
		const left = readParamPoint(values, a.origP2Id).sub(start).cross(center.sub(start));
		// Moving the line toward the center must shrink the circle.
		return left * a.side * b.side < 0;
	}
	const distance = readParamPoint(values, a.origCenterId).distanceTo(center);
	if (distance < MIN_CENTER_DISTANCE) return false;
	const r1 = values.get(`${a.origId}.r`) ?? 0;
	const r2 = values.get(`${b.origId}.r`) ?? 0;
	const isInternal = Math.abs(distance - Math.abs(r1 - r2)) < Math.abs(distance - (r1 + r2));
	return isInternal ? a.side === b.side : a.side !== b.side;
}

/**
 * Where tangent curves are offset, the children touch at their junction. Being on one of them and being on the
 * other then have the same first derivative, so that the point is not held along the common tangent: it slides
 * and counts as free. Hold it on the common normal instead of on the arc. Being on the arc follows from that,
 * from the other curve and from the offset radius. Like the rest of an offset, this moves the child only.
 *
 * Applies only while constraints keep the sources tangent, since otherwise a source edit can turn the junction
 * into an ordinary corner. Returns the replaced equations by `arcEndpointKey`.
 */
export function smoothOffsetJunctions(
	constraints: IConstraint[],
	values: ReadonlyMap<string, number>
): Map<string, Description> {
	const rows = new Map<string, Description>();
	const hard = constraints.filter(c => !c.isReference && !c.isSoft);
	const offsets = hard.filter(c => c instanceof OffsetConstraint);
	if (!offsets.length) return rows;

	const tangent = new Set<string>();
	const arcs = new Map<string, ArcEndpointsConstraint>();
	const coincident = new Map<string, CoincidentConstraint>();
	for (const c of hard) {
		if (c instanceof TangentLineCircleConstraint) tangent.add(lineKey(c.circleId, c.lineP1Id, c.lineP2Id));
		else if (c instanceof TangentCircleCircleConstraint) tangent.add(circleKey(c.circle1Id, c.circle2Id));
		else if (c instanceof ArcEndpointsConstraint) arcs.set(c.arcId, c);
		else if (c instanceof CoincidentConstraint) coincident.set(c.id, c);
	}

	let pending = offsets.flatMap(c => offsetJunctions(c, arcs, coincident));
	for (let count = Infinity; pending.length && pending.length < count; ) {
		count = pending.length;
		pending = pending.filter(({ pointId, pairs }) => {
			const [a, b] = pairs;
			const isLine = a.kind === 'line';
			if (!tangent.has(isLine ? lineKey(b.origId, a.origP1Id, a.origP2Id) : circleKey(a.origId, b.origId))) return true;
			if (!staysTangent(pairs, values)) return false;
			// The children can be the sources of another offset.
			tangent.add(isLine ? lineKey(b.offId, a.offP1Id, a.offP2Id) : circleKey(a.offId, b.offId));
			rows.set(
				arcEndpointKey(b.offId, pointId),
				isLine
					? {
							kind: 32,
							refs: [...point(pointId), ...point(b.offCenterId), ...point(a.origP1Id), ...point(a.origP2Id)],
							a: 0,
							b: 0,
							equations: 1,
						}
					: {
							kind: 24,
							refs: [...point(pointId), ...point(a.offCenterId), ...point(b.offCenterId)],
							a: 0,
							b: 0,
							equations: 1,
						}
			);
			return false;
		});
	}
	return rows;
}
