import type { DxfExportOptions } from '../model/io/dxfExport';
import { DXF_UNITS, type DxfUnit } from '../model/io/dxfFormat';
import type { DrawingSheet } from '../model/sheet';
import { fileNameField } from './fileSave';

const SETTINGS_KEY = 'sketcher.dxfExportSettings';
const UNIT_LABELS: Record<DxfUnit, string> = {
	mm: 'Millimeters (mm)',
	cm: 'Centimeters (cm)',
	m: 'Meters (m)',
	in: 'Inches (in)',
	ft: 'Feet (ft)',
};

/** What to write. The dimensions still have to be drawn. */
export type DxfContents = Omit<DxfExportOptions, 'dimensions'> & { dimensions?: boolean };

/** Asks for the units and contents of a DXF. The browser remembers them. */
export class DxfExportDialog {
	/** Gets a file name only where the dialog has a field for it. Closes the dialog once the file is saved. */
	onExport: ((options: DxfContents, fileName?: string) => void) | null = null;
	private dialog: HTMLDialogElement;
	private fileName: HTMLInputElement | null;
	private units: HTMLSelectElement;
	private layers: HTMLInputElement[];

	constructor() {
		this.dialog = document.createElement('dialog');
		this.dialog.className = 'svg-export-dialog';
		this.dialog.setAttribute('aria-labelledby', 'dxf-export-title');
		this.dialog.innerHTML = `
			<form method="dialog">
				<h2 id="dxf-export-title">DXF Options</h2>
				${fileNameField()}
				<label class="svg-export-row">
					Units
					<select name="units" autofocus>
						${Object.entries(UNIT_LABELS)
							.map(([id, label]) => `<option value="${id}">${label}</option>`)
							.join('')}
					</select>
				</label>
				<fieldset>
					<legend>Include in DXF</legend>
					<label><input type="checkbox" value="engineeringLines" checked /> Engineering lines</label>
					<label><input type="checkbox" value="construction" /> Construction geometry</label>
					<label data-sheet hidden><input type="checkbox" value="sheet" checked /> Drawing sheet</label>
					<label data-sheet hidden><input type="checkbox" value="dimensions" checked /> Dimensions</label>
				</fieldset>
				<p class="dxf-note"></p>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" data-action="cancel">Cancel</button>
					<button type="submit" class="btn-header primary">Export…</button>
				</div>
			</form>
		`;
		document.body.appendChild(this.dialog);

		const form = this.dialog.querySelector('form')!;
		this.fileName = form.querySelector('input[name="fileName"]');
		this.units = form.querySelector('select')!;
		this.layers = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
		this.restoreSettings();
		form.addEventListener('change', () => this.saveSettings());
		form.addEventListener('submit', e => {
			e.preventDefault();
			this.onExport?.(this.getOptions(), this.fileName?.value);
		});
		form.querySelector('[data-action="cancel"]')!.addEventListener('click', () => this.dialog.close());
		// Canvas shortcuts must not react to keys pressed in the dialog.
		this.dialog.addEventListener('keydown', e => e.stopPropagation());
	}

	open(fileName: string, sheet: DrawingSheet | null): void {
		if (this.dialog.open) return;
		this.dialog.querySelectorAll<HTMLElement>('[data-sheet]').forEach(row => {
			row.hidden = !sheet;
		});
		this.dialog.querySelector('.dxf-note')!.textContent = sheet
			? `The geometry keeps its real size${sheet.scale === '1:1' ? '' : `, and the sheet is enlarged around it: print the file at ${sheet.scale}`}. Dimensions become plain lines and texts. Constraints and parameters are not stored in DXF. Keep an SVG to edit the sketch later.`
			: 'Constraints, dimensions and parameters are not stored in DXF. Keep an SVG to edit the sketch later.';
		if (this.fileName) this.fileName.value = fileName;
		this.dialog.showModal();
	}

	close(): void {
		this.dialog.close();
	}

	private getOptions(): DxfContents {
		return {
			units: this.units.value as DxfUnit,
			...Object.fromEntries(this.layers.map(input => [input.value, input.checked])),
		};
	}

	private saveSettings(): void {
		try {
			localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.getOptions()));
		} catch {
			// Export remains available when browser storage is unavailable.
		}
	}

	private restoreSettings(): void {
		try {
			const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
			if (!saved || typeof saved !== 'object') return;
			if (Object.hasOwn(DXF_UNITS, saved.units)) this.units.value = saved.units;
			for (const input of this.layers) {
				if (typeof saved[input.value] === 'boolean') input.checked = saved[input.value];
			}
		} catch {
			// Keep the defaults when stored settings are invalid or storage is unavailable.
		}
	}
}
