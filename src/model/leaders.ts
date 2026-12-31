import { LeaderConstraint } from '../solver/constraints';
import { addNote, type NotePlacement, placeNote } from './notes';
import type { SketchDocument } from './sketch';

export interface LeaderPlacement extends NotePlacement {
	/** A second line, under the shelf. */
	below?: string;
}

/** A note with an arrow to a point or a curve, which is not in the sketch yet. */
export function createLeader(
	sketch: SketchDocument,
	targetId: string,
	text: string,
	{ below, ...placement }: LeaderPlacement = {},
	id = 'leader-preview'
): LeaderConstraint | null {
	return placeNote(sketch, targetId, placement, (along, offset) => {
		const leader = new LeaderConstraint(id, targetId, text, along, offset);
		if (below) leader.below = below;
		return leader;
	});
}

/** Adds a note with an arrow to a point or a curve of the sketch. */
export function addLeader(
	sketch: SketchDocument,
	targetId: string,
	text: string,
	placement?: LeaderPlacement
): LeaderConstraint | null {
	return addNote(sketch, createLeader(sketch, targetId, text, placement, sketch.nextId('c_leader')));
}
