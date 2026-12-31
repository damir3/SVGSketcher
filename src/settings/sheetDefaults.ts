import { SHEET_FORMATS, type SheetField, type SheetFormat } from '../model/sheet';

const STORAGE_KEY = 'sketcher.sheet';
/** What is the same on most drawings of one user. */
const REMEMBERED_FIELDS = ['owner', 'creator'] as const satisfies SheetField[];

export interface SheetDefaults {
	format: SheetFormat;
	landscape: boolean;
	fields: Partial<Record<(typeof REMEMBERED_FIELDS)[number], string>>;
}

/** What the user chose for the last sheet. */
export function getSheetDefaults(): SheetDefaults {
	const defaults: SheetDefaults = { format: 'A4', landscape: false, fields: {} };
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
		if (Object.hasOwn(SHEET_FORMATS, String(saved?.format))) defaults.format = saved.format;
		if (typeof saved?.landscape === 'boolean') defaults.landscape = saved.landscape;
		for (const field of REMEMBERED_FIELDS) {
			const text = saved?.fields?.[field];
			if (typeof text === 'string' && text) defaults.fields[field] = text;
		}
	} catch {
		// Start from the usual sheet when stored values are invalid or storage is unavailable.
	}
	return defaults;
}

export function rememberSheet(changes: Partial<Omit<SheetDefaults, 'fields'>>): void {
	store({ ...getSheetDefaults(), ...changes });
}

/** Keeps a text for the next sheet if it is one that seldom changes. */
export function rememberSheetField(field: SheetField, text: string): void {
	if (!(REMEMBERED_FIELDS as readonly SheetField[]).includes(field)) return;
	const { fields, ...rest } = getSheetDefaults();
	store({ ...rest, fields: { ...fields, [field]: text.trim() } });
}

function store(defaults: SheetDefaults): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(defaults));
	} catch {
		// Storage may be unavailable (private mode, sandboxed iframe).
	}
}
