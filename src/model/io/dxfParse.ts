export type DxfTag = readonly [code: number, value: string];

/** One record of a DXF: its type and the tags that follow it up to the next record. */
export interface DxfRecord {
	type: string;
	tags: DxfTag[];
}

export interface DxfBlock {
	x: number;
	y: number;
	entities: DxfRecord[];
}

export interface DxfLayer {
	linetype: string;
	visible: boolean;
}

export interface DxfFile {
	/** $INSUNITS, or zero if the file does not have it. */
	unitCode: number;
	/** By upper-case name, as DXF names ignore case. */
	layers: Map<string, DxfLayer>;
	blocks: Map<string, DxfBlock>;
	entities: DxfRecord[];
}

export const dxfName = (name: string) => name.trim().toUpperCase();

export function getText(record: DxfRecord, code: number): string | undefined {
	return record.tags.find(tag => tag[0] === code)?.[1];
}

export function getNumber(record: DxfRecord, code: number, fallback = 0): number {
	const text = getText(record, code);
	return text === undefined ? fallback : toNumber(text);
}

export function toNumber(text: string): number {
	const value = Number(text.trim() || NaN);
	if (!Number.isFinite(value)) throw new Error(`Invalid number "${text.trim()}" in DXF`);
	return value;
}

/** The points of a record, each starting with an X in `code` and followed by its Y in `code + 10`. */
export function getPoints(record: DxfRecord, code: number): Array<{ x: number; y: number }> {
	const points: Array<{ x: number; y: number }> = [];
	for (const [tagCode, value] of record.tags) {
		if (tagCode === code) points.push({ x: toNumber(value), y: 0 });
		else if (tagCode === code + 10 && points.length) points[points.length - 1].y = toNumber(value);
	}
	return points;
}

function readRecords(content: string): DxfRecord[] {
	const lines = content.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
	const records: DxfRecord[] = [];
	for (let i = 0; i + 1 < lines.length; i += 2) {
		const codeText = lines[i].trim();
		if (!/^-?\d+$/.test(codeText)) {
			if (!codeText && lines.slice(i).every(line => !line.trim())) break;
			throw new Error(`Invalid DXF group code on line ${i + 1}`);
		}
		const code = Number(codeText);
		if (code === 0) {
			const type = lines[i + 1].trim().toUpperCase();
			records.push({ type, tags: [] });
			if (type === 'EOF') break;
		} else if (code !== 999) {
			// Anything before the first record can only be a comment.
			records.at(-1)?.tags.push([code, lines[i + 1]]);
		}
	}
	return records;
}

/** Splits an ASCII DXF into the parts that describe geometry. */
export function parseDxf(content: string): DxfFile {
	if (content.startsWith('AutoCAD Binary DXF')) {
		throw new Error('Binary DXF is not supported. Save the drawing as an ASCII DXF.');
	}
	const file: DxfFile = { unitCode: 0, layers: new Map(), blocks: new Map(), entities: [] };
	let section = '';
	let block: DxfBlock | null = null;
	let sections = 0;
	for (const record of readRecords(content)) {
		if (record.type === 'SECTION') {
			section = dxfName(getText(record, 2) ?? '');
			sections++;
			if (section === 'HEADER') {
				const at = record.tags.findIndex(([code, value]) => code === 9 && dxfName(value) === '$INSUNITS');
				if (at >= 0 && record.tags[at + 1]) file.unitCode = toNumber(record.tags[at + 1][1]);
			}
		} else if (record.type === 'ENDSEC') {
			section = '';
			block = null;
		} else if (section === 'TABLES' && record.type === 'LAYER') {
			file.layers.set(dxfName(getText(record, 2) ?? ''), {
				linetype: dxfName(getText(record, 6) ?? ''),
				// A frozen layer has the first flag set, a layer that is off has a negative color.
				visible: !(getNumber(record, 70) & 1) && getNumber(record, 62, 7) >= 0,
			});
		} else if (section === 'BLOCKS') {
			if (record.type === 'BLOCK') {
				block = { x: getNumber(record, 10), y: getNumber(record, 20), entities: [] };
				file.blocks.set(dxfName(getText(record, 2) ?? ''), block);
			} else if (record.type === 'ENDBLK') {
				block = null;
			} else {
				block?.entities.push(record);
			}
		} else if (section === 'ENTITIES') {
			file.entities.push(record);
		}
	}
	if (!sections) throw new Error('The file is not a DXF');
	return file;
}
