import type { DxfExportOptions } from '../model/io/dxfExport';
import { DXF_UNITS, type DxfUnit } from '../model/io/dxfFormat';

const SETTINGS_KEY = 'sketcher.dxfExportSettings';
const UNIT_LABELS: Record<DxfUnit, string> = {
	mm: 'Millimeters (mm)',
	cm: 'Centimeters (cm)',
	m: 'Meters (m)',
	in: 'Inches (in)',
	ft: 'Feet (ft)',
};

/** Asks for the name and contents of a DXF. The browser remembers everything but the name. */
export class DxfExportDialog {
	onExport: ((fileName: string, options: DxfExportOptions) => void) | null = null;
	private dialog: HTMLDialogElement;
	private fileName: HTMLInputElement;
	private units: HTMLSelectElement;
	private layers: HTMLInputElement[];

	constructor() {
		this.dialog = document.createElement('dialog');
		this.dialog.className = 'svg-export-dialog';
		this.dialog.setAttribute('aria-labelledby', 'dxf-export-title');
		this.dialog.innerHTML = `
			<form method="dialog">
				<h2 id="dxf-export-title">Export DXF</h2>
				<label class="svg-export-row">
					File name
					<input type="text" name="fileName" autocomplete="off" spellcheck="false" pattern=".*\\S.*" required />
				</label>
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
				</fieldset>
				<p>Constraints, dimensions and parameters are not stored in DXF. Keep an SVG to edit the sketch later.</p>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" data-action="cancel">Cancel</button>
					<button type="submit" class="btn-header primary">Export DXF</button>
				</div>
			</form>
		`;
		document.body.appendChild(this.dialog);

		const form = this.dialog.querySelector('form')!;
		this.fileName = form.querySelector('input[name="fileName"]')!;
		this.units = form.querySelector('select')!;
		this.layers = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
		this.restoreSettings();
		form.addEventListener('change', () => this.saveSettings());
		form.addEventListener('submit', e => {
			e.preventDefault();
			const name = this.fileName.value.trim();
			this.dialog.close();
			this.onExport?.(/\.dxf$/i.test(name) ? name : `${name}.dxf`, this.getOptions());
		});
		form.querySelector('[data-action="cancel"]')!.addEventListener('click', () => this.dialog.close());
		// Canvas shortcuts must not react to keys pressed in the dialog.
		this.dialog.addEventListener('keydown', e => e.stopPropagation());
	}

	open(fileName: string): void {
		if (this.dialog.open) return;
		this.fileName.value = fileName;
		this.dialog.showModal();
	}

	private getOptions(): DxfExportOptions {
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
