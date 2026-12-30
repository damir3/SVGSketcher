import { formatDimensionValue } from '../canvas/dimensionGeometry';
import { pointOf, refOf } from '../automation/references';
import { findProblems, type GapRange } from '../automation/sketchCheck';
import type { XY } from '../math/vector';
import type { SelectableEntityType } from '../model/selection';
import type { SketchDocument } from '../model/sketch';
import { RadiusConstraint } from '../solver/constraints';
import type { IConstraint } from '../solver/types';

export interface Problem {
	text: string;
	detail?: string;
	/** What to select to see it. */
	entities: { id: string; type: SelectableEntityType }[];
	/** Where it is, when that is not simply where the entities are. */
	at?: XY;
	/** The distance to make visible. */
	gap?: number;
	/** Labels keep their size on the screen, so they get in the way only with the whole sketch in view. */
	inWhole?: boolean;
}

export interface ProblemGroup {
	title: string;
	/** What to do about it. */
	hint: string;
	problems: Problem[];
}

/** Of a constraint, how many curves and points to name. */
const maxNames = 3;

function valueOf(constraint: IConstraint): string {
	if (!constraint.isDimensional || constraint.value === undefined) return '';
	if (constraint instanceof RadiusConstraint && constraint.displayMode === 'diameter')
		return ` ${formatDimensionValue(constraint.value * 2)} mm`;
	return ` ${formatDimensionValue(constraint.value)}${constraint.type === 'angle' ? '°' : ' mm'}`;
}

function nameOf(constraint: IConstraint): string {
	if (constraint instanceof RadiusConstraint) return constraint.displayMode === 'diameter' ? 'Diameter' : 'Radius';
	return 'displayName' in constraint ? String(constraint.displayName) : constraint.name;
}

const distance = (gap: number) => `${gap < 0.01 ? '< 0.01' : formatDimensionValue(gap)} mm`;

/** What is wrong with a sketch, for a person to go through. Groups without problems are left out. */
export function listProblems(
	sketch: SketchDocument,
	gaps?: GapRange
): { groups: ProblemGroup[]; notes: string[]; near: number } {
	const found = findProblems(sketch, gaps);
	const ref = (id: string) => refOf(sketch, id);
	const entity = (id: string) => ({ id, type: sketch.getPrimitive(id)!.type as SelectableEntityType });
	const constraintProblem = (constraint: IConstraint): Problem => {
		const names = sketch.getEntitiesForConstraint(constraint).map(({ id }) => ref(id));
		return {
			text: `${nameOf(constraint)}${valueOf(constraint)}`,
			detail: names.slice(0, maxNames).join(', ') + (names.length > maxNames ? '…' : ''),
			entities: [{ id: constraint.id, type: 'constraint' }],
		};
	};
	// Two ends that nearly meet are one problem, and joining them settles it.
	const joints = new Set(found.notJoined.flatMap(({ points }) => points));
	const openEnds = found.openEnds.flatMap(({ curve, end, at, nearly }): Problem[] => {
		const point = pointOf(sketch, curve, end);
		if (!point || (nearly && joints.has(point))) return [];
		return [
			{
				text: `${ref(curve)}, ${end}`,
				...(nearly && { detail: `${distance(nearly.gap)} from ${ref(nearly.curve)}`, gap: nearly.gap }),
				entities: [entity(point)],
				at,
			},
		];
	});
	const groups: ProblemGroup[] = [
		{
			title: 'Contradicting constraints',
			hint: 'They cannot all hold. Delete or change one.',
			problems: found.conflict.map(constraintProblem),
		},
		{
			title: 'Redundant constraints',
			hint: 'You can delete them, and nothing gets free.',
			problems: found.redundant.map(constraintProblem),
		},
		{ title: 'Open ends', hint: 'No other curve touches them.', problems: openEnds },
		{
			title: 'Points not joined',
			hint: 'To join a pair, select it and choose Coincident.',
			problems: found.notJoined.map(({ points, at, gap }) => ({
				text: points.map(ref).join(', '),
				detail: gap < 1e-3 ? 'At one place, but free to part' : `${distance(gap)} apart`,
				entities: points.map(entity),
				at,
				gap,
			})),
		},
		{
			title: 'Overlapping curves',
			hint: 'One lies on the other. Delete or trim one.',
			problems: found.overlapping.map(pair => ({ text: pair.map(ref).join(', '), entities: pair.map(entity) })),
		},
		{
			title: 'Curves without length',
			hint: 'Too small to see. Delete them.',
			problems: found.collapsed.map(id => ({ text: ref(id), entities: [entity(id)] })),
		},
		{
			title: 'Unreadable labels',
			hint: 'Drag the label to a clear place, or select it and choose Edit → Arrange Dimensions.',
			problems: found.crowdedLabels.map(({ id, on }) => {
				const constraint = sketch.constraints.get(id)!;
				const names = on.map(other => {
					const label = sketch.constraints.get(other);
					return label ? `${nameOf(label)}${valueOf(label)}` : ref(other);
				});
				return {
					...constraintProblem(constraint),
					detail: `Over ${names.slice(0, maxNames).join(', ')}${names.length > maxNames ? '…' : ''}`,
					inWhole: true,
				};
			}),
		},
	];
	return {
		near: found.near,
		groups: groups.filter(({ problems }) => problems.length),
		notes: [
			...(found.broken && !found.conflict.length
				? ['Some constraints do not hold, but it is not clear which of them contradict each other.']
				: []),
			...(found.partial ? ['Part of the sketch is too large to look for redundant constraints.'] : []),
		],
	};
}
