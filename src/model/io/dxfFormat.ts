import type { DrawingLineType } from '../lineTypes';

/** Units a DXF can declare in $INSUNITS that make sense for a drawing. */
export const DXF_UNITS = {
	mm: { code: 4, millimeters: 1, metric: true },
	cm: { code: 5, millimeters: 10, metric: true },
	m: { code: 6, millimeters: 1000, metric: true },
	in: { code: 1, millimeters: 25.4, metric: false },
	ft: { code: 2, millimeters: 304.8, metric: false },
} as const;

export type DxfUnit = keyof typeof DXF_UNITS;

/** Millimeters in one drawing unit by $INSUNITS code. Zero and unknown codes mean the file has no units. */
export const MILLIMETERS_BY_UNIT_CODE: Readonly<Record<number, number>> = {
	...Object.fromEntries(Object.values(DXF_UNITS).map(({ code, millimeters }) => [code, millimeters])),
	8: 25.4e-6, // microinches
	9: 0.0254, // mils
	10: 914.4, // yards
	12: 1e-6, // nanometers
	13: 1e-3, // microns
	14: 100, // decimeters
};

export const DXF_CONSTRUCTION_LAYER = 'construction';
export const DXF_TEXT_LAYER = 'text';
export const DXF_DIMENSION_LAYER = 'dimensions';
export const DXF_HATCH_LAYER = 'hatching';
export const DXF_DETAIL_LAYER = 'details';
export const DXF_SHEET_LAYER = 'sheet';

/** Standard AutoCAD linetype names for the engineering lines of a sketch. */
export const DXF_LINETYPES: Record<DrawingLineType, string> = {
	centerline: 'CENTER',
	hidden: 'HIDDEN',
	phantom: 'PHANTOM',
	cutting_plane: 'DASHDOT',
};
