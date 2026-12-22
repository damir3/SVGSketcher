import {
	CoincidentConstraint,
	ConcentricConstraint,
	CollinearConstraint,
	EqualLengthConstraint,
	HorizontalConstraint,
	MidpointConstraint,
	ParallelConstraint,
	PerpendicularConstraint,
	PointOnLineConstraint,
	VerticalConstraint,
} from '../solver/constraints';
import type { SketchDocument } from './sketch';

type Axis = 'x' | 'y';
const AXES = ['x', 'y'] as const;

/** Points that the constraints force to share an X or Y coordinate. */
export interface AxisAlignment {
	/** With 'y' the points lie on one horizontal, with 'x' on one vertical. */
	shares(axis: Axis, p1Id: string, p2Id: string): boolean;
	/** Whether the lengths match anyway, as opposite sides of an axis-aligned rectangle do. */
	impliesEqualLength(equal: EqualLengthConstraint): boolean;
}

/**
 * Follows the constraints exactly instead of comparing Jacobian ranks: a rank test
 * also reports constraints that depend on others only in the current position.
 */
export function getAxisAlignment(sketch: SketchDocument): AxisAlignment {
	const parents = { x: new Map<string, string>(), y: new Map<string, string>() };
	const find = (axis: Axis, id: string): string => {
		const parent = parents[axis].get(id);
		return parent === undefined ? id : find(axis, parent);
	};
	const shares = (axis: Axis, a: string, b: string) => find(axis, a) === find(axis, b);
	let changed = true;
	const join = (axis: Axis, first: string, ...others: string[]) => {
		for (const id of others) {
			const from = find(axis, id);
			const to = find(axis, first);
			if (from === to) continue;
			parents[axis].set(from, to);
			changed = true;
		}
	};

	join('y', 'origin', 'axis_x');
	join('x', 'origin', 'axis_y');
	const constraints = [...sketch.constraints.values()].filter(
		c => !c.isReference && !c.isSoft && !sketch.hasMissingFixedReference(c)
	);
	// One alignment can reveal another, so repeat until nothing new is found.
	while (changed) {
		changed = false;
		for (const c of constraints) {
			if (c instanceof HorizontalConstraint) join('y', c.p1Id, c.p2Id);
			else if (c instanceof VerticalConstraint) join('x', c.p1Id, c.p2Id);
			else if (c instanceof CoincidentConstraint) {
				for (const axis of AXES) join(axis, c.p1Id, c.p2Id);
			} else if (c instanceof ConcentricConstraint) {
				for (const axis of AXES) join(axis, c.c1CenterId, c.c2CenterId);
			} else if (c instanceof PointOnLineConstraint) {
				for (const axis of AXES) {
					if (shares(axis, c.lineP1Id, c.lineP2Id)) join(axis, c.lineP1Id, c.pointId);
				}
			} else if (c instanceof MidpointConstraint) {
				for (const axis of AXES) {
					if (
						shares(axis, c.p1Id, c.p2Id) ||
						(c.ratio === 0.5 && (shares(axis, c.midId, c.p1Id) || shares(axis, c.midId, c.p2Id)))
					) {
						join(axis, c.midId, c.p1Id, c.p2Id);
					}
				}
			} else if (c instanceof CollinearConstraint) {
				for (const axis of AXES) {
					if (shares(axis, c.l1P1, c.l1P2) || shares(axis, c.l2P1, c.l2P2)) {
						join(axis, c.l1P1, c.l1P2, c.l2P1, c.l2P2);
					}
				}
			} else if (c instanceof ParallelConstraint || c instanceof PerpendicularConstraint) {
				for (const axis of AXES) {
					const other = c instanceof ParallelConstraint ? axis : axis === 'x' ? 'y' : 'x';
					if (shares(axis, c.l1P1, c.l1P2)) join(other, c.l2P1, c.l2P2);
					if (shares(other, c.l2P1, c.l2P2)) join(axis, c.l1P1, c.l1P2);
				}
			}
		}
	}

	return {
		shares,
		impliesEqualLength({ line1P1: a, line1P2: b, line2P1: c, line2P2: d }) {
			return (
				(shares('y', a, b) &&
					shares('y', c, d) &&
					((shares('x', a, c) && shares('x', b, d)) || (shares('x', a, d) && shares('x', b, c)))) ||
				(shares('x', a, b) &&
					shares('x', c, d) &&
					((shares('y', a, c) && shares('y', b, d)) || (shares('y', a, d) && shares('y', b, c))))
			);
		},
	};
}
