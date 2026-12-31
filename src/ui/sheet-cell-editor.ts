import { SHEET_LABELS } from '../model/titleBlock';
import type { SheetField } from '../model/sheet';

export interface SheetCellRequest {
	field: SheetField;
	value: string;
	/** The place of the cell in the window. */
	rect: { left: number; top: number; width: number; height: number };
	onCommit: (text: string) => void;
}

/** A field over a cell of the title block, to write in it where it is. */
export class SheetCellEditor {
	private readonly input = document.createElement('input');
	private request: SheetCellRequest | null = null;

	constructor() {
		this.input.type = 'text';
		this.input.className = 'sheet-cell-editor hidden';
		this.input.autocomplete = 'off';
		document.body.appendChild(this.input);
		this.input.addEventListener('blur', () => this.close(true));
		this.input.addEventListener('keydown', e => {
			e.stopPropagation();
			if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
			e.preventDefault();
			this.close(e.key === 'Enter');
		});
	}

	open(request: SheetCellRequest): void {
		this.close(true);
		this.request = request;
		const { input } = this;
		const { left, top, width, height } = request.rect;
		// A cell can be tiny when the whole sheet is in view, and partly outside of the window.
		const [w, h] = [Math.max(width, 160), Math.max(height, 26)];
		input.style.width = `${w}px`;
		input.style.height = `${h}px`;
		input.style.left = `${Math.max(4, Math.min(left, window.innerWidth - w - 4))}px`;
		input.style.top = `${Math.max(4, Math.min(top + (height - h) / 2, window.innerHeight - h - 4))}px`;
		input.style.fontSize = `${Math.min(Math.max(h * 0.4, 12), 28)}px`;
		input.setAttribute('aria-label', SHEET_LABELS.en[request.field]);
		input.value = request.value;
		input.classList.remove('hidden');
		input.focus();
		input.select();
	}

	/** Takes what was typed, or drops it. */
	close(commit: boolean): void {
		const { request } = this;
		if (!request) return;
		// Hiding the field takes the focus from it, which closes it once more.
		this.request = null;
		this.input.classList.add('hidden');
		if (commit) request.onCommit(this.input.value);
	}
}
