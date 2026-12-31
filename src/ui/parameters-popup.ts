import {
	evaluateParameterGraph,
	isValidParameterName,
	renameParametersInExpression,
	type SketchParameter,
} from '../math/expression';
import { applySketchParameters, type ParameterDefinition } from '../model/parameterOperations';
import type { SketchDocument } from '../model/sketch';
import { ICONS } from './icons';

interface ParameterRow {
	original?: SketchParameter;
	name: HTMLInputElement;
	expression: HTMLInputElement;
	comment: HTMLInputElement;
	value: HTMLTableCellElement;
}

export class ParametersPopup {
	private readonly sketch: SketchDocument;
	private readonly container = document.createElement('dialog');
	private readonly table: HTMLTableSectionElement;
	private readonly error: HTMLElement;
	private readonly rows = new Map<HTMLTableRowElement, ParameterRow>();

	constructor(sketch: SketchDocument) {
		this.sketch = sketch;
		this.container.className = 'param-modal-backdrop';
		this.container.setAttribute('aria-labelledby', 'param-modal-title');
		this.container.innerHTML = `
			<form class="param-modal-dialog">
				<div class="param-modal-header">
					<div class="param-modal-title-wrap">
						<div class="param-modal-icon">${ICONS.parameters}</div>
						<h2 id="param-modal-title" class="param-modal-title">Parameters</h2>
					</div>
					<button type="button" class="btn-modal-close" id="btn-close-param-modal" title="Close (Esc)" aria-label="Close">
						<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
							<line x1="18" y1="6" x2="6" y2="18"></line>
							<line x1="6" y1="6" x2="18" y2="18"></line>
						</svg>
					</button>
				</div>

				<div class="param-modal-body">
					<div class="param-table-container">
						<table class="param-table">
							<thead>
								<tr>
									<th>Name</th>
									<th>Expression</th>
									<th>Value</th>
									<th>Comment</th>
									<th></th>
								</tr>
							</thead>
							<tbody id="param-table-body"></tbody>
						</table>
					</div>
				</div>

				<div class="param-val-error param-apply-error" role="alert" hidden></div>
				<div class="param-modal-footer">
					<button type="button" class="btn-param-action" id="btn-add-param">Add Parameter</button>
					<div class="param-modal-actions">
						<button type="button" class="btn-param-action" id="btn-cancel-param">Cancel</button>
						<button type="submit" class="btn-param-action primary" id="btn-apply-param">Apply</button>
					</div>
				</div>
			</form>
		`;
		this.table = this.container.querySelector('tbody')!;
		this.error = this.container.querySelector<HTMLElement>('.param-apply-error')!;
		const form = this.container.querySelector('form')!;
		form.addEventListener('submit', event => {
			event.preventDefault();
			const draft = this.readDraft();
			if (!draft) {
				form.reportValidity();
				return;
			}
			const result = applySketchParameters(this.sketch, draft.definitions, draft.renames);
			if (!result.success) {
				this.error.textContent = result.error ?? 'Unable to apply parameters';
				this.error.hidden = false;
				return;
			}
			this.container.close();
		});
		this.container.querySelector('#btn-add-param')!.addEventListener('click', () => this.addRow().name.focus());
		this.container.querySelectorAll('#btn-close-param-modal, #btn-cancel-param').forEach(button => {
			button.addEventListener('click', () => this.container.close());
		});
		this.table.addEventListener('input', () => this.preview());
		this.container.addEventListener('pointermove', event => event.stopPropagation());
		this.container.addEventListener('mousemove', event => event.stopPropagation());
		this.container.addEventListener('keydown', event => {
			event.stopPropagation();
			if (event.code === 'KeyP' && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				this.container.close();
			}
		});
		this.setupDragging();
		document.body.append(this.container);
	}

	public toggle(): void {
		if (this.container.open) {
			this.container.close();
			return;
		}
		this.rows.clear();
		this.table.replaceChildren();
		for (const parameter of this.sketch.getAllParameters()) this.addRow(parameter);
		this.preview();
		this.container.showModal();
	}

	private addRow(parameter?: SketchParameter): ParameterRow {
		const row = this.table.insertRow();
		const field = (label: string, className: string, value = '') => {
			const input = document.createElement('input');
			input.classList.add('param-cell-input', className);
			input.setAttribute('aria-label', label);
			input.spellcheck = false;
			input.autocomplete = 'off';
			input.value = value;
			row.insertCell().append(input);
			return input;
		};
		const name = field('Name', 'param-name-input', parameter?.name);
		const expression = field('Expression', 'param-expr-input', parameter?.expression);
		const value = row.insertCell();
		value.className = 'param-cell-value';
		const comment = field('Comment', 'param-comment-input', parameter?.comment);
		const remove = document.createElement('button');
		remove.type = 'button';
		remove.className = 'btn-param-row-delete';
		remove.title = 'Delete parameter';
		remove.setAttribute('aria-label', remove.title);
		remove.innerHTML = ICONS.delete;
		remove.addEventListener('click', () => {
			this.rows.delete(row);
			row.remove();
			this.preview();
		});
		const action = row.insertCell();
		action.style.textAlign = 'center';
		action.append(remove);
		const entry = { original: parameter, name, expression, comment, value };
		this.rows.set(row, entry);
		return entry;
	}

	private readDraft(): { definitions: ParameterDefinition[]; renames: Map<string, string> } | undefined {
		const definitions: ParameterDefinition[] = [];
		const names = new Set<string>();
		const renames = new Map<string, string>();
		let valid = true;
		for (const row of this.rows.values()) {
			const name = row.name.value.trim();
			const expression = row.expression.value.trim();
			const comment = row.comment.value.trim() || undefined;
			const empty = !row.original && !name && !expression && !comment;
			const nameError = empty
				? ''
				: (isValidParameterName(name).error ?? (names.has(name) ? `Parameter '${name}' already exists` : ''));
			row.name.setCustomValidity(nameError);
			row.expression.setCustomValidity(empty || expression ? '' : 'Enter an expression');
			if (empty) continue;
			if (nameError || !expression) valid = false;
			names.add(name);
			if (row.original && row.original.name !== name) renames.set(row.original.name, name);
			definitions.push({ id: row.original?.id, name, expression, comment });
		}
		if (!valid) return;
		for (const definition of definitions) {
			definition.expression = renameParametersInExpression(definition.expression, renames);
		}
		return { definitions, renames };
	}

	private preview(): void {
		this.error.hidden = true;
		const draft = this.readDraft();
		const graph = draft && evaluateParameterGraph(draft.definitions);
		for (const row of this.rows.values()) {
			const name = row.name.value.trim();
			const value = graph?.values.get(name);
			const error = graph?.errors.get(name);
			row.value.classList.toggle('param-val-error', Boolean(error));
			row.value.title = error ?? (value === undefined ? '' : String(value));
			row.value.textContent = error
				? '! Error'
				: value === undefined
					? '—'
					: Number.isInteger(value)
						? value.toFixed(1)
						: String(Number(value.toFixed(2)));
		}
	}

	private setupDragging(): void {
		const dialog = this.container.querySelector<HTMLElement>('.param-modal-dialog');
		const header = dialog?.querySelector<HTMLElement>('.param-modal-header');
		if (!dialog || !header) return;

		let x = 0;
		let y = 0;
		let drag: { pointerId: number; offsetX: number; offsetY: number } | null = null;
		const moveTo = (nextX: number, nextY: number) => {
			const maxX = Math.max(0, (this.container.clientWidth - dialog.offsetWidth) / 2);
			const maxY = Math.max(0, (this.container.clientHeight - dialog.offsetHeight) / 2);
			x = Math.max(-maxX, Math.min(maxX, nextX));
			y = Math.max(-maxY, Math.min(maxY, nextY));
			dialog.style.translate = `${x}px ${y}px`;
		};

		header.addEventListener('pointerdown', e => {
			if (drag || e.button !== 0 || (e.target instanceof Element && e.target.closest('button'))) return;
			drag = { pointerId: e.pointerId, offsetX: e.clientX - x, offsetY: e.clientY - y };
			header.setPointerCapture(e.pointerId);
			header.classList.add('dragging');
		});
		header.addEventListener('pointermove', e => {
			if (!this.container.open || drag?.pointerId !== e.pointerId) return;
			moveTo(e.clientX - drag.offsetX, e.clientY - drag.offsetY);
		});
		header.addEventListener('lostpointercapture', e => {
			if (drag?.pointerId !== e.pointerId) return;
			drag = null;
			header.classList.remove('dragging');
		});

		const observer = new ResizeObserver(() => {
			if (this.container.open) moveTo(x, y);
		});
		observer.observe(this.container);
		observer.observe(dialog);
	}
}
