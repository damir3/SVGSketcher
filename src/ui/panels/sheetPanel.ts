import { type SheetField, SHEET_FIELDS, withSheetField } from '../../model/sheet';
import type { SketchDocument } from '../../model/sketch';
import { SHEET_LABELS } from '../../model/titleBlock';
import { rememberSheetField } from '../../settings/sheetDefaults';
import { ICONS } from '../icons';
import { escapeHtml } from './inspector/inlineValueControl';

/** Writes in the title block, as the user does. What seldom changes goes to the next sheet too. */
export function editSheetField(sketch: SketchDocument, field: SheetField, text: string): void {
	const { sheet } = sketch;
	if (!sheet || text.trim() === (sheet.fields[field] ?? '')) return;
	rememberSheetField(field, text);
	sketch.setSheet(withSheetField(sheet, field, text));
}

const inputId = (field: SheetField) => `insp-sheet-${field}`;

/** The inspector of the sheet: what is written in its title block. */
export function renderSheetPanel({ sheet }: SketchDocument): string {
	if (!sheet) return '';
	// The labels here are in the language of the editor, whatever the sheet is in.
	const labels = SHEET_LABELS.en;
	return `
		<div class="inspector-card">
			<div class="inspector-card-title">
				<span class="panel-card-icon">${ICONS.sheet}</span>
				<span>Drawing Sheet</span>
			</div>
			<div class="pattern-param-row">
				<span class="pattern-param-label">${sheet.format} ${sheet.landscape ? 'landscape' : 'portrait'}, ${sheet.scale}</span>
				<button type="button" class="btn-mirror-cancel" id="insp-sheet-setup">Change…</button>
			</div>
			<div class="panel-params-list in-inspector">
				${SHEET_FIELDS.map(
					field => `
				<div class="pattern-param-row">
					<label class="pattern-param-label" for="${inputId(field)}">${labels[field]}</label>
					<input type="text" id="${inputId(field)}" value="${escapeHtml(sheet.fields[field] ?? '')}" autocomplete="off" class="pattern-num-input pattern-text-input" />
				</div>`
				).join('')}
			</div>
		</div>
	`;
}

export function bindSheetPanel(container: HTMLElement, sketch: SketchDocument, onSetUp: () => void): void {
	container.querySelector('#insp-sheet-setup')?.addEventListener('click', onSetUp);
	for (const field of SHEET_FIELDS) {
		const input = container.querySelector<HTMLInputElement>(`#${inputId(field)}`);
		input?.addEventListener('change', () => editSheetField(sketch, field, input.value));
		input?.addEventListener('keydown', e => {
			if (e.key === 'Escape') input.value = sketch.sheet?.fields[field] ?? '';
			if (e.key !== 'Escape' && e.key !== 'Enter') return;
			e.preventDefault();
			e.stopPropagation();
			input.blur();
		});
	}
}
