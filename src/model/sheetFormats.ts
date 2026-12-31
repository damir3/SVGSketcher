/** Paper sizes in millimeters, upright. */
export const SHEET_FORMATS = {
	A4: [210, 297],
	A3: [297, 420],
	A2: [420, 594],
	A1: [594, 841],
	A0: [841, 1189],
} as const satisfies Record<string, readonly [width: number, height: number]>;

/** The scales of ISO 5455, the largest first. A sheet can have others too, when the user wants one. */
export const SHEET_SCALES = [
	...['50:1', '20:1', '10:1', '5:1', '2:1', '1:1', '1:2', '1:5', '1:10', '1:20', '1:50', '1:100', '1:200', '1:500'],
	...['1:1000', '1:2000', '1:5000', '1:10000'],
] as const satisfies readonly SheetScale[];

/** Beyond these, a scale is a slip of the hand. */
const LARGEST_SCALE = 1000;
const SMALLEST_SCALE = 1 / 100000;

/** Reads a scale as people write it, such as "1:3", "1/3" or "1 : 2,5". Null when it is none. */
export function readScale(text: unknown): SheetScale | null {
	const parts =
		typeof text === 'string' && /^\s*(\d{1,6}(?:[.,]\d{1,4})?)\s*[:/]\s*(\d{1,6}(?:[.,]\d{1,4})?)\s*$/.exec(text);
	if (!parts) return null;
	const [paper, real] = parts.slice(1).map(part => Number(part.replace(',', '.')));
	const factor = paper / real;
	return factor >= SMALLEST_SCALE && factor <= LARGEST_SCALE ? `${paper}:${real}` : null;
}

/** Whether it is a scale in the form that sheets keep it in. */
export const isSheetScale = (value: unknown): value is SheetScale => value !== null && readScale(value) === value;
export const isStandardScale = (scale: SheetScale): boolean => (SHEET_SCALES as readonly SheetScale[]).includes(scale);

/** Standards that say how the frame and the title block look. */
export const SHEET_STANDARDS = ['iso'] as const;
/** Languages of what is printed on the sheet. They have nothing to do with the language of the editor. */
export const SHEET_LANGUAGES = ['en'] as const;

/** What the user writes in the title block, in the order to fill it in. */
export const SHEET_FIELDS = [
	'title',
	'number',
	'revision',
	'date',
	'sheet',
	'owner',
	'creator',
	'checker',
	'approver',
	'material',
	'mass',
	'tolerance',
	'documentType',
	'status',
] as const;

export type SheetFormat = keyof typeof SHEET_FORMATS;
/** Millimeters on the paper to millimeters of the sketch. */
export type SheetScale = `${number}:${number}`;
export type SheetStandard = (typeof SHEET_STANDARDS)[number];
export type SheetLanguage = (typeof SHEET_LANGUAGES)[number];
export type SheetField = (typeof SHEET_FIELDS)[number];
