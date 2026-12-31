/** The characteristics of ISO 1101, with their names. */
export const TOLERANCE_KINDS = {
	straightness: 'Straightness',
	flatness: 'Flatness',
	circularity: 'Circularity',
	cylindricity: 'Cylindricity',
	line_profile: 'Profile of a line',
	surface_profile: 'Profile of a surface',
	parallelism: 'Parallelism',
	perpendicularity: 'Perpendicularity',
	angularity: 'Angularity',
	position: 'Position',
	concentricity: 'Concentricity',
	symmetry: 'Symmetry',
	circular_runout: 'Circular run-out',
	total_runout: 'Total run-out',
} as const;
export type ToleranceKind = keyof typeof TOLERANCE_KINDS;
export const toleranceKinds = Object.keys(TOLERANCE_KINDS) as ToleranceKind[];

/** At maximum or at least material, as a letter in a circle. */
export const TOLERANCE_MODIFIERS = { none: 'None', M: 'Maximum material', L: 'Least material' } as const;
export type ToleranceModifier = keyof typeof TOLERANCE_MODIFIERS;
export const toleranceModifiers = Object.keys(TOLERANCE_MODIFIERS) as ToleranceModifier[];

/** How a surface is made, as the symbol of ISO 1302 tells it. */
export const SURFACE_FINISHES = { any: 'Any process', machined: 'Machined', unmachined: 'Not machined' } as const;
export type SurfaceFinish = keyof typeof SURFACE_FINISHES;
export const surfaceFinishes = Object.keys(SURFACE_FINISHES) as SurfaceFinish[];

export const MAX_DATUMS = 3;

/** One datum by its letter, or a common one of two: "A", "A-B". */
const DATUM = /^[A-Z]{1,2}(-[A-Z]{1,2})?$/;

export const isDatumLetter = (text: string): boolean => /^[A-Z]{1,2}$/.test(text);

/** Letters of datums out of a text such as "A, B" or "a b". Null when there is something else in it. */
export function readDatums(text: string): string[] | null {
	const datums = text
		.toUpperCase()
		.split(/[\s,;|]+/)
		.filter(Boolean);
	return datums.length <= MAX_DATUMS && datums.every(datum => DATUM.test(datum)) ? datums : null;
}
