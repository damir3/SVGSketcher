import { getParamAtPoint } from '../math/intersection';
import { Vec2, type XY } from '../math/vector';
import { LeaderConstraint } from '../solver/constraints';
import { addConstraint } from './constraintOperations';
import type { SketchDocument } from './sketch';

export interface LeaderPlacement {
	/** The arrow goes to the place on the curve nearest to this one. */
	touch?: XY;
	/** Where the shelf with the text starts. */
	at?: XY;
	/** A second line, under the shelf. */
	below?: string;
}

/** A note with an arrow to a point or a curve, which is not in the sketch yet. */
export function createLeader(
	sketch: SketchDocument,
	targetId: string,
	text: string,
	{ touch, at, below }: LeaderPlacement = {},
	id = 'leader-preview'
): LeaderConstraint | null {
	if (!sketch.hasOwnPrimitive(targetId)) return null;
	const curve = sketch.points.has(targetId) ? null : sketch.toGeoCurve(targetId);
	const round = curve?.type === 'circle' || curve?.type === 'ellipse';
	// On a full circle the leader goes straight out, towards its text.
	const nearest = touch ?? (round ? at : undefined);
	let along = round ? -Math.PI / 4 : 0.5;
	if (curve && nearest) {
		along = getParamAtPoint(curve, Vec2.from(nearest));
		if (!round) along = Math.min(1, Math.max(0, along));
	}
	const leader = new LeaderConstraint(id, targetId, text, along, { x: 10, y: 10 });
	if (below) leader.below = below;
	const tip = leader.getTip(sketch);
	if (!tip) return null;
	if (at) leader.offset = { x: at.x - tip.x, y: at.y - tip.y };
	return leader;
}

/** Adds a note with an arrow to a point or a curve of the sketch. */
export function addLeader(
	sketch: SketchDocument,
	targetId: string,
	text: string,
	placement?: LeaderPlacement
): LeaderConstraint | null {
	const leader = createLeader(sketch, targetId, text, placement, sketch.nextId('c_leader'));
	return leader && addConstraint(sketch, leader) ? leader : null;
}
