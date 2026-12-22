/** Constraints that drawing tools add on their own. Constraints that define a shape are not optional. */
export const AUTO_CONSTRAINTS = [
	{
		id: 'orientation',
		label: 'Horizontal / Vertical',
		icon: 'horizontalVertical',
		hint: 'Line drawn almost along an axis',
		enabled: true,
	},
	{
		id: 'alignment',
		label: 'Align with points',
		icon: 'snap',
		hint: 'Dashed guides from other points',
		enabled: true,
	},
	{ id: 'parallel', label: 'Parallel', icon: 'parallel', hint: 'Line drawn along another line', enabled: true },
	{
		id: 'perpendicular',
		label: 'Perpendicular',
		icon: 'perpendicular',
		hint: 'Line drawn across another line',
		enabled: true,
	},
	{ id: 'tangent', label: 'Tangent', icon: 'tangent', hint: 'Line touching a circle or arc', enabled: true },
	{
		id: 'midpoint',
		label: 'Midpoint',
		icon: 'midpoint',
		hint: 'If off, the point can slide along the line or arc',
		enabled: true,
	},
	{ id: 'equal', label: 'Equal', icon: 'equal', hint: 'Matching line lengths and radii', enabled: false },
] as const;

export type AutoConstraint = (typeof AUTO_CONSTRAINTS)[number]['id'];

const STORAGE_KEY = 'sketcher.preferences';

const defaults = () =>
	Object.fromEntries(AUTO_CONSTRAINTS.map(({ id, enabled }) => [id, enabled])) as Record<AutoConstraint, boolean>;

let autoConstraints = defaults();

function store(): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ autoConstraints }));
	} catch {
		// Storage may be unavailable (private mode, sandboxed iframe); the choice still applies.
	}
}

export function isAutoConstraintEnabled(id: AutoConstraint): boolean {
	return autoConstraints[id];
}

export function setAutoConstraintEnabled(id: AutoConstraint, enabled: boolean): void {
	autoConstraints[id] = enabled;
	store();
}

export function resetAutoConstraints(): void {
	autoConstraints = defaults();
	store();
}

/** Loads the saved preferences. Missing and invalid values keep their defaults. */
export function initPreferences(): void {
	autoConstraints = defaults();
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')?.autoConstraints;
		for (const { id } of AUTO_CONSTRAINTS) {
			if (typeof saved?.[id] === 'boolean') autoConstraints[id] = saved[id];
		}
	} catch {
		// Keep the defaults when stored preferences are invalid or storage is unavailable.
	}
}
