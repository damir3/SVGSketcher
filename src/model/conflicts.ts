import type { IConstraint } from '../solver/types';
import { connectedTo, freeParams, hardConstraints, MAX_FREE_PARAMS, trialOf } from './impliedConstraints';
import type { SketchDocument } from './sketch';

/** Of the sum of squares: 0.1 µm off. */
const tolerance = 1e-8;
/** Where a solution is looked for: from the sketch as it is, and from a little off it. */
const starts = 2;

/**
 * Constraints that cannot hold together, as few as there are: without any one of them, the others of the list
 * can. Those given are taken as if the sketch had them. Undefined when there is no contradiction, or it is in a
 * group of geometry too large to look through.
 */
export function findConflict(
	sketch: SketchDocument,
	added: readonly IConstraint[] = [],
	/** What cannot be taken away, such as the relations that make an arc. */
	isPart: (constraint: IConstraint) => boolean = () => false
): IConstraint[] | undefined {
	const values = sketch.paramManager.getCurrentValues();
	const free = freeParams(sketch);
	const replaced = new Set(added.map(({ id }) => id));
	const waiting = new Set([...added, ...hardConstraints(sketch).filter(({ id }) => !replaced.has(id))]);
	for (const first of waiting) {
		const { connected, params } = connectedTo(
			first.entityIds.filter(id => free.has(id)),
			waiting,
			free
		);
		// All that it is about stands still.
		if (!connected.length) connected.push(first);
		if (params.length > MAX_FREE_PARAMS) continue;
		const agree = (constraints: IConstraint[]) => {
			const trial = trialOf(values, params);
			for (let start = 0; start < starts; start++) {
				if (start) trial.displace();
				const { error, satisfied } = trial.solve(constraints);
				if (satisfied && error < tolerance) return true;
			}
			return false;
		};
		if (agree(connected)) continue;
		const parts = connected.filter(isPart);
		let guilty = connected.filter(constraint => !parts.includes(constraint));
		if (!agree(parts)) continue;
		// Large pieces first: most of the constraints have nothing to do with it.
		for (let size = Math.ceil(guilty.length / 2); ; size = Math.ceil(size / 2)) {
			for (let index = 0; index < guilty.length; ) {
				const fewer = [...guilty.slice(0, index), ...guilty.slice(index + size)];
				if (agree([...parts, ...fewer])) index += size;
				else guilty = fewer;
			}
			if (size <= 1) return guilty;
		}
	}
	return;
}
