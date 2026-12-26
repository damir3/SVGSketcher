import type { DxfImportResult } from '../model/io/dxfImport';

/** What the user should know about an opened DXF, in sentences. */
export function describeDxfImport({ assumedMillimeters, skipped, hidden }: DxfImportResult): string[] {
	const left = Object.entries(skipped ?? {}).map(([type, count]) => `${count} ${type}`);
	if (hidden) left.push(`${hidden} on hidden layers`);
	return [
		...(assumedMillimeters ? ['No units in the file, read as millimeters.'] : []),
		...(left.length ? [`Skipped: ${left.join(', ')}.`] : []),
	];
}
