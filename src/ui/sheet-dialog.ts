import {
	type DrawingSheet,
	paperSize,
	isStandardScale,
	readScale,
	SHEET_FORMATS,
	SHEET_SCALES,
	type SheetFormat,
	type SheetLayout,
	type SheetScale,
} from '../model/sheet';
import type { SketchDocument } from '../model/sketch';
import { keepOnPaper } from '../model/detailViews';
import { measureOnPaper } from '../automation/dimensionLayout';
import { findScale, newSheetFields, placeSheet } from '../model/titleBlock';
import { getSheetDefaults, rememberSheet } from '../settings/sheetDefaults';

export interface SheetDialogOptions {
	sketch: SketchDocument;
	/** What to call the drawing, if the sketch has a name. */
	title: () => string | undefined;
	/** A sheet was added, or the one that was there is of another size or in another place. */
	onLaidOut: (isNew: boolean) => void;
}

/** Adds a sheet of paper around the sketch, or changes its size and scale. */
export class SheetDialog {
	private readonly options: SheetDialogOptions;
	private readonly dialog: HTMLDialogElement;
	private readonly form: HTMLFormElement;
	private readonly format: HTMLSelectElement;
	private readonly orientation: HTMLSelectElement;
	private readonly scale: HTMLSelectElement;
	private readonly customScale: HTMLInputElement;
	private readonly note: HTMLElement;

	constructor(options: SheetDialogOptions) {
		this.options = options;
		this.dialog = document.createElement('dialog');
		this.dialog.className = 'svg-export-dialog';
		this.dialog.setAttribute('aria-labelledby', 'sheet-dialog-title');
		this.dialog.innerHTML = `
			<form method="dialog">
				<h2 id="sheet-dialog-title">Drawing Sheet</h2>
				<label class="svg-export-row">
					Size
					<select name="format" autofocus>
						${Object.entries(SHEET_FORMATS)
							.map(([id, [width, height]]) => `<option value="${id}">${id} (${width} × ${height} mm)</option>`)
							.join('')}
					</select>
				</label>
				<label class="svg-export-row">
					Orientation
					<select name="orientation">
						<option value="portrait">Portrait</option>
						<option value="landscape">Landscape</option>
					</select>
				</label>
				<label class="svg-export-row">
					Scale
					<select name="scale">
						<option value="auto">Auto</option>
						${SHEET_SCALES.map(scale => `<option value="${scale}">${scale}</option>`).join('')}
						<option value="custom">Custom…</option>
					</select>
				</label>
				<label class="svg-export-row" data-row="custom-scale" hidden>
					Custom scale
					<input type="text" name="custom-scale" placeholder="1:3" autocomplete="off" spellcheck="false" />
				</label>
				<p role="status"></p>
				<div class="svg-export-actions">
					<button type="button" class="btn-header sheet-remove" data-action="remove">Remove Sheet</button>
					<button type="button" class="btn-header" data-action="cancel">Cancel</button>
					<button type="submit" class="btn-header primary"></button>
				</div>
			</form>
		`;
		document.body.appendChild(this.dialog);
		this.form = this.dialog.querySelector('form')!;
		this.format = this.form.querySelector('[name="format"]')!;
		this.orientation = this.form.querySelector('[name="orientation"]')!;
		this.scale = this.form.querySelector('[name="scale"]')!;
		this.customScale = this.form.querySelector('[name="custom-scale"]')!;
		this.note = this.form.querySelector('[role="status"]')!;

		this.scale.addEventListener('change', () => {
			if (this.scale.value !== 'custom') return;
			this.showCustomScale();
			this.customScale.focus();
			this.customScale.select();
		});
		this.customScale.addEventListener('input', () => this.update());
		this.form.addEventListener('change', () => this.update());
		this.form.addEventListener('submit', e => {
			if (!this.apply()) e.preventDefault();
		});
		this.form.querySelector('[data-action="cancel"]')!.addEventListener('click', () => this.dialog.close());
		this.form.querySelector('[data-action="remove"]')!.addEventListener('click', () => {
			this.dialog.close();
			this.options.sketch.setSheet(null);
		});
		// Canvas shortcuts must not react to keys pressed in the dialog.
		this.dialog.addEventListener('keydown', e => e.stopPropagation());
	}

	open(): void {
		if (this.dialog.open) return;
		const { sheet } = this.options.sketch;
		const { format, landscape } = sheet ?? getSheetDefaults();
		this.format.value = format;
		this.orientation.value = landscape ? 'landscape' : 'portrait';
		const scale = sheet?.scale;
		this.scale.value = !scale ? 'auto' : isStandardScale(scale) ? scale : 'custom';
		this.customScale.value = scale ?? '';
		this.showCustomScale();
		this.form.querySelector<HTMLElement>('[data-action="remove"]')!.hidden = !sheet;
		this.form.querySelector('[type="submit"]')!.textContent = sheet ? 'Apply' : 'Add';
		this.update();
		this.dialog.showModal();
	}

	private readonly measure = (scale: SheetScale) => measureOnPaper(this.options.sketch, scale);

	private showCustomScale(): void {
		this.form.querySelector<HTMLElement>('[data-row="custom-scale"]')!.hidden = this.scale.value !== 'custom';
	}

	/** Null while the user is still writing a scale. */
	private getLayout(): SheetLayout | null {
		const { sheet } = this.options.sketch;
		const paper = {
			format: this.format.value as SheetFormat,
			landscape: this.orientation.value === 'landscape',
			standard: sheet?.standard ?? 'iso',
			language: sheet?.language ?? 'en',
		} as const;
		const { value } = this.scale;
		const scale =
			value === 'auto'
				? findScale(paper, this.measure)
				: readScale(value === 'custom' ? this.customScale.value : value);
		return scale && { ...paper, scale };
	}

	/** Shows which scale Auto stands for, and whether the drawing fits. */
	private update(): void {
		this.showCustomScale();
		const layout = this.getLayout();
		this.form.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled = !layout;
		const isAuto = this.scale.value === 'auto';
		this.scale.options[0].textContent = isAuto && layout ? `Auto (${layout.scale})` : 'Auto';
		if (!layout) {
			this.note.classList.add('dialog-error');
			this.note.textContent = 'Write the scale as 1:3 or 2.5:1, the paper first.';
			return;
		}
		const { fits } = placeSheet(layout, this.measure(layout.scale));
		const { width, height } = paperSize(layout);
		this.note.classList.toggle('dialog-error', !fits);
		this.note.textContent = fits
			? `The page is ${width} × ${height} mm. The sketch keeps its real size.`
			: 'The drawing does not fit beside the title block. Choose a larger sheet or a smaller scale.';
	}

	/** False when there is nothing to apply yet. */
	private apply(): boolean {
		const { sketch, title, onLaidOut } = this.options;
		const layout = this.getLayout();
		if (!layout) return false;
		const { format, landscape, scale } = layout;
		const old = sketch.sheet;
		rememberSheet({ format, landscape });
		const isSame = old?.format === format && old.landscape === landscape && old.scale === scale;
		// The place that the user gave the sheet stays, unless the sheet is to be fitted to the drawing anew.
		if (isSame && this.scale.value !== 'auto') return true;
		const { x, y } = placeSheet(layout, this.measure(scale));
		const name = title();
		const fields: DrawingSheet['fields'] = old?.fields ?? {
			...(name && { title: name }),
			...newSheetFields(),
			...getSheetDefaults().fields,
		};
		sketch.setSheet({ ...layout, x, y, fields, ...keepOnPaper(layout, old?.details) });
		onLaidOut(!old);
		return true;
	}
}
