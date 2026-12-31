import { getParamAtPoint } from '../math/intersection';
import { Vec2, type XY } from '../math/vector';
import {
	DatumFeatureConstraint,
	GeometricToleranceConstraint,
	type NoteConstraint,
	SurfaceFinishConstraint,
	type ToleranceContent,
} from '../solver/constraints';
import { addConstraint } from './constraintOperations';
import type { SurfaceFinish } from './drawingSymbols';
import type { SketchDocument } from './sketch';

export interface NotePlacement {
	/** The note belongs to the place on the curve nearest to this one. */
	touch?: XY;
	/** Where the note itself starts. */
	at?: XY;
}

/** Makes a note at a place of a point or a curve, without adding it. */
export function placeNote<Note extends NoteConstraint>(
	sketch: SketchDocument,
	targetId: string,
	{ touch, at }: NotePlacement,
	make: (along: number, offset: XY) => Note
): Note | null {
	if (!sketch.hasOwnPrimitive(targetId)) return null;
	const curve = sketch.points.has(targetId) ? null : sketch.toGeoCurve(targetId);
	const round = curve?.type === 'circle' || curve?.type === 'ellipse';
	// On a full circle the arrow goes straight out, towards the note.
	const nearest = touch ?? (round ? at : undefined);
	let along = round ? -Math.PI / 4 : 0.5;
	if (curve && nearest) {
		along = getParamAtPoint(curve, Vec2.from(nearest));
		if (!round) along = Math.min(1, Math.max(0, along));
	}
	const note = make(along, { x: 10, y: 10 });
	const tip = note.getTip(sketch);
	if (!tip) return null;
	if (at) note.offset = { x: at.x - tip.x, y: at.y - tip.y };
	return note;
}

const PREVIEW_ID = 'note-preview';

export const createSurfaceFinish = (
	sketch: SketchDocument,
	targetId: string,
	{ finish = 'machined', text = '' }: { finish?: SurfaceFinish; text?: string } = {},
	placement: NotePlacement = {},
	id = PREVIEW_ID
) =>
	placeNote(
		sketch,
		targetId,
		placement,
		(along, offset) => new SurfaceFinishConstraint(id, targetId, finish, text, along, offset)
	);

export const createTolerance = (
	sketch: SketchDocument,
	targetId: string,
	content: ToleranceContent,
	placement: NotePlacement = {},
	id = PREVIEW_ID
) =>
	placeNote(
		sketch,
		targetId,
		placement,
		(along, offset) => new GeometricToleranceConstraint(id, targetId, content, along, offset)
	);

export const createDatum = (
	sketch: SketchDocument,
	targetId: string,
	letter: string,
	placement: NotePlacement = {},
	id = PREVIEW_ID
) =>
	placeNote(
		sketch,
		targetId,
		placement,
		(along, offset) => new DatumFeatureConstraint(id, targetId, letter, along, offset)
	);

/** Adds a note that was made with an id of the sketch. */
export function addNote<Note extends NoteConstraint>(sketch: SketchDocument, note: Note | null): Note | null {
	return note && addConstraint(sketch, note) ? note : null;
}

/** The first letter that no datum has yet. ISO 5459 leaves out those that look like numbers. */
export function nextDatumLetter(sketch: SketchDocument): string {
	const used = new Set(
		[...sketch.constraints.values()].flatMap(each => (each instanceof DatumFeatureConstraint ? [each.letter] : []))
	);
	return [...'ABCDEFGHJKLMNPRSTUVWYZ'].find(letter => !used.has(letter)) ?? 'A';
}
