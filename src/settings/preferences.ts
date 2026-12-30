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

/** Marks of a drawing, which hold nothing. Switching one off hides its command and keeps what is drawn. */
export const ANNOTATIONS = [
	{
		id: 'dimensionText',
		label: 'Dimension Text',
		icon: 'dimension',
		hint: 'Words around a value, in the inspector',
	},
	{ id: 'leader', label: 'Leader', icon: 'leader', hint: 'Notes with an arrow, in the toolbar' },
	{
		id: 'centerLines',
		label: 'Center Lines',
		icon: 'centerline',
		hint: 'Center marks and centerlines, in the inspector',
	},
] as const;

export type Annotation = (typeof ANNOTATIONS)[number]['id'];

const STORAGE_KEY = 'sketcher.preferences';

let annotationsByDefault = true;

const defaults = () => ({
	autoConstraints: Object.fromEntries(AUTO_CONSTRAINTS.map(({ id, enabled }) => [id, enabled])) as Record<
		AutoConstraint,
		boolean
	>,
	annotations: Object.fromEntries(ANNOTATIONS.map(({ id }) => [id, annotationsByDefault])) as Record<
		Annotation,
		boolean
	>,
});

let preferences = defaults();

function store(): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
	} catch {
		// Storage may be unavailable (private mode, sandboxed iframe); the choice still applies.
	}
}

export function isAutoConstraintEnabled(id: AutoConstraint): boolean {
	return preferences.autoConstraints[id];
}

export function setAutoConstraintEnabled(id: AutoConstraint, enabled: boolean): void {
	preferences.autoConstraints[id] = enabled;
	store();
}

export function isAnnotationEnabled(id: Annotation): boolean {
	return preferences.annotations[id];
}

export function setAnnotationEnabled(id: Annotation, enabled: boolean): void {
	preferences.annotations[id] = enabled;
	store();
}

export function resetPreferences(): void {
	preferences = defaults();
	store();
}

function restore(target: Record<string, boolean>, saved: unknown): void {
	for (const id of Object.keys(target)) {
		const value = (saved as Record<string, unknown> | null | undefined)?.[id];
		if (typeof value === 'boolean') target[id] = value;
	}
}

/** Loads the saved preferences. Missing and invalid values keep their defaults. */
export function initPreferences(options: { annotations?: boolean } = {}): void {
	annotationsByDefault = options.annotations ?? true;
	preferences = defaults();
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
		restore(preferences.autoConstraints, saved?.autoConstraints);
		restore(preferences.annotations, saved?.annotations);
	} catch {
		// Keep the defaults when stored preferences are invalid or storage is unavailable.
	}
}
