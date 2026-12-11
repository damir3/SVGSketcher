import { CoincidentConstraint } from './constraints/coincident';
import { HorizontalConstraint } from './constraints/horizontal';
import { describeNativeConstraint } from './nativeConstraints';
import type { IConstraint, ParamRef } from './types';

function coordinateGroups(constraints: IConstraint[], values: Map<string, number>): string[][] {
	const parent = new Map<string, string>();
	function root(id: string): string {
		let node = id;
		while (parent.get(node) !== node) node = parent.get(node)!;
		while (id !== node) {
			const previous = parent.get(id)!;
			parent.set(id, node);
			id = previous;
		}
		return node;
	}
	function link(a: string, b: string): void {
		if (a === b || !values.has(a) || !values.has(b)) return;
		if (!parent.has(a)) parent.set(a, a);
		if (!parent.has(b)) parent.set(b, b);
		parent.set(root(b), root(a));
	}

	for (const c of constraints) {
		if (c.isSoft || !(c.weight > 0 && Number.isFinite(c.weight))) continue;
		if (c instanceof HorizontalConstraint && describeNativeConstraint(c)) {
			link(`${c.p1Id}.y`, `${c.p2Id}.y`);
		} else if (
			c instanceof CoincidentConstraint &&
			(c.p1Id === 'origin' || c.p2Id === 'origin') &&
			describeNativeConstraint(c)
		) {
			link(`${c.p1Id}.x`, `${c.p2Id}.x`);
			link(`${c.p1Id}.y`, `${c.p2Id}.y`);
		}
	}

	const groups = new Map<string, string[]>();
	for (const id of parent.keys()) {
		const key = root(id);
		const group = groups.get(key);
		if (group) group.push(id);
		else groups.set(key, [id]);
	}
	return [...groups.values()];
}

/** Use one solver variable per exact equality group, or a constant when the group is anchored. */
export function exactCoordinates(
	constraints: IConstraint[],
	values: Map<string, number>,
	free: readonly ParamRef[],
	stiffness?: Map<string, number>
) {
	const groups = coordinateGroups(constraints, values);
	if (!groups.length) return undefined;

	const freeById = new Map(free.map(p => [p.id, p]));
	const fixed = new Map<string, number>();
	const shared = new Map<string, ParamRef[]>();
	for (const group of groups) {
		const anchors = group.filter(id => !freeById.has(id)).map(id => values.get(id)!);
		const members = group.flatMap(id => freeById.get(id) ?? []);
		if (!members.length) continue;
		if (anchors.length) {
			const anchor = anchors[0];
			// Keep conflicting anchors in the numerical system so their residual is reported.
			if (anchors.some(value => value !== anchor) || members.some(p => anchor < (p.min ?? -Infinity))) continue;
			for (const p of members) fixed.set(p.id, anchor);
		} else {
			for (const p of members) shared.set(p.id, members);
		}
	}

	const indices = new Map<string, number>();
	const initial: number[] = [],
		weights: number[] = [],
		bounds: number[] = [];
	for (const p of free) {
		if (fixed.has(p.id) || indices.has(p.id)) continue;
		const members = shared.get(p.id) ?? [p];
		for (const member of members) indices.set(member.id, initial.length);
		const lower = members.reduce((max, member) => Math.max(max, member.min ?? -Infinity), -Infinity);
		// Preserve the current value when the group already agrees.
		const value = values.get(p.id)!;
		const start = members.every(member => values.get(member.id) === value)
			? value
			: members.reduce((sum, member) => sum + values.get(member.id)! / members.length, 0);
		initial.push(members.length === 1 ? value : Math.max(lower, start));
		weights.push(members.reduce((max, member) => Math.max(max, stiffness?.get(member.id) ?? 1), -Infinity));
		bounds.push(lower);
	}

	function applyToMap(state: Float64Array): void {
		for (const [id, index] of indices) values.set(id, state[index]);
		for (const [id, value] of fixed) values.set(id, value);
	}
	function commit(state: Float64Array, onlyChanged = false): void {
		for (const p of free) {
			const index = indices.get(p.id);
			const value = index === undefined ? fixed.get(p.id)! : state[index];
			if (!onlyChanged || !Object.is(p.get(), value)) p.set(value);
		}
	}
	return {
		indices,
		initial: Float64Array.from(initial),
		stiffness: Float64Array.from(weights),
		lowerBounds: Float64Array.from(bounds),
		applyToMap,
		commit,
	};
}
