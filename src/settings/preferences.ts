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
		id: 'surfaceFinish',
		label: 'Surface Finish',
		icon: 'surfaceFinish',
		hint: 'Roughness symbols, in the toolbar',
	},
	{
		id: 'tolerances',
		label: 'Geometric Tolerances',
		icon: 'geometricTolerance',
		hint: 'Tolerance frames and datums, in the toolbar',
	},
	{ id: 'detailView', label: 'Detail Views', icon: 'detailView', hint: 'Enlarged parts on a sheet, in the toolbar' },
	{
		id: 'centerLines',
		label: 'Center Lines',
		icon: 'centerline',
		hint: 'Center marks and centerlines, in the inspector',
	},
	{ id: 'hatching', label: 'Hatching', icon: 'hatching', hint: 'Lines across a region, in the inspector' },
] as const;

export type Annotation = (typeof ANNOTATIONS)[number]['id'];

/** The tools that a switch of an annotation hides. */
export const ANNOTATION_TOOLS = {
	leader: 'leader',
	surface_finish: 'surfaceFinish',
	geometric_tolerance: 'tolerances',
	datum_feature: 'tolerances',
	detail_view: 'detailView',
} as const satisfies Record<string, Annotation>;
type AnnotationTool = keyof typeof ANNOTATION_TOOLS;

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

/** Whether a tool is offered. Only tools for annotations can be switched off. */
export function isToolEnabled(tool: string): boolean {
	return !Object.hasOwn(ANNOTATION_TOOLS, tool) || isAnnotationEnabled(ANNOTATION_TOOLS[tool as AnnotationTool]);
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
