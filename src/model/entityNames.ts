import type { SketchDocument } from './sketch';

/** A name as snapshots and files keep it. The ID is that of what it names. */
export interface EntityName {
	id: string;
	name: string;
}

const maxLength = 60;
/** Neither quotes nor angle brackets: names are shown in pages and written to files as they are. */
const allowed = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_ .-]*$/u;
/** What agents call the origin and the axes. */
const reserved = new Set(['origin', 'x', 'y', 'axis_x', 'axis_y']);

export const cleanName = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ');

/** Whether there is something of this ID that can have a name. */
export function canBeNamed(sketch: SketchDocument, id: string): boolean {
	return sketch.constraints.has(id) || sketch.texts.has(id) || sketch.hasOwnPrimitive(id);
}

export function findByName(sketch: SketchDocument, name: string): string | undefined {
	const wanted = cleanName(name);
	for (const [id, other] of sketch.names) if (other === wanted && canBeNamed(sketch, id)) return id;
	return undefined;
}

/** Why something cannot have this name. No two things share one, and no name is the ID of another thing. */
export function nameProblem(sketch: SketchDocument, id: string, name: string): string | undefined {
	if (name.length > maxLength) return `A name has up to ${maxLength} characters`;
	if (!allowed.test(name)) return 'A name has letters, digits, spaces, _ - and . and starts with a letter or a digit';
	if (reserved.has(name)) return `"${name}" is the sketch's own`;
	const other = findByName(sketch, name);
	if ((other !== undefined && other !== id) || (name !== id && (canBeNamed(sketch, name) || sketch.getPrimitive(name))))
		return `There is a "${name}" already`;
	return undefined;
}

/** Names something, or takes its name away when the new one is empty or its own ID. One undoable step. */
export function renameEntity(sketch: SketchDocument, id: string, to: string): { success: boolean; error?: string } {
	if (!canBeNamed(sketch, id)) return { success: false, error: `There is no ${id} to name` };
	const name = cleanName(to);
	const old = sketch.getName(id);
	if (!name || name === id) {
		if (old === undefined) return { success: true };
		sketch.pushHistory(false);
		sketch.names.delete(id);
		sketch.notify();
		return { success: true };
	}
	if (name === old) return { success: true };
	const end = /\.(start|end|center)$/.exec(name)?.[0];
	const error = end ? `A name does not end with ${end}: that is a point of a curve` : nameProblem(sketch, id, name);
	if (error) return { success: false, error };
	sketch.pushHistory(false);
	sketch.names.set(id, name);
	sketch.notify();
	return { success: true };
}

/** A curve that takes the place of another one takes its name too. */
export function passName(sketch: SketchDocument, from: string, to: string | undefined): void {
	const name = sketch.names.get(from);
	if (name === undefined || to === undefined || to === from) return;
	sketch.names.delete(from);
	sketch.names.set(to, name);
}

/** The names of what is still there, in an order that does not depend on how it came about. */
export function serializeNames(sketch: SketchDocument): EntityName[] {
	return [...sketch.names]
		.filter(([id]) => canBeNamed(sketch, id))
		.map(([id, name]) => ({ id, name }))
		.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Takes names from a snapshot. A file may come from elsewhere, so those that cannot be are left out. */
export function restoreNames(sketch: SketchDocument, names: readonly EntityName[] | undefined): void {
	sketch.names.clear();
	for (const { id, name } of Array.isArray(names) ? names : []) {
		if (typeof id !== 'string' || typeof name !== 'string') continue;
		if (canBeNamed(sketch, id) && name === cleanName(name) && !nameProblem(sketch, id, name))
			sketch.names.set(id, name);
	}
}
