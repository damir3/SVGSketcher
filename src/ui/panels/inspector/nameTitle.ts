import type { SketchDocument } from '../../../model/sketch';
import type { InspectorContext } from './types';

const titleId = 'inspector-name';
const inputId = 'inspector-name-input';
const errorId = 'inspector-name-error';

/** The name of the selected primitive in the title of its card. A click opens a field to change it. */
export function renderNameTitle(sketch: SketchDocument, id: string): string {
	return `
		<button type="button" class="inspector-name" id="${titleId}" title="${id}: click or press F2 to rename">${sketch.displayName(id)}</button>
		${sketch.getName(id) === undefined ? '' : `<span class="inspector-name-id">${id}</span>`}
		<div class="inspector-inline-editor inspector-name-editor hidden">
			<div class="pattern-input-suffix-wrapper inspector-dim-input-wrap">
				<input type="text" class="pattern-num-input inspector-dim-input" id="${inputId}" placeholder="${id}" maxlength="60" autocomplete="off" spellcheck="false" aria-label="Name of ${id}" aria-describedby="${errorId}" />
			</div>
			<div class="dim-eval-preview inspector-dim-preview inspector-name-error error hidden" id="${errorId}" role="alert"></div>
		</div>
	`;
}

/** Opens the field for the name of the selected primitive, if there is one. */
export function editName(container: HTMLElement): void {
	container.querySelector<HTMLElement>(`#${titleId}`)?.click();
}

export function bindNameTitle(container: HTMLElement, context: InspectorContext, id: string): void {
	const title = container.querySelector<HTMLElement>(`#${titleId}`);
	const editor = container.querySelector<HTMLElement>('.inspector-name-editor');
	const input = container.querySelector<HTMLInputElement>(`#${inputId}`);
	const errorEl = container.querySelector<HTMLElement>(`#${errorId}`);
	if (!title || !editor || !input || !errorEl) return;
	const { sketch } = context;
	/** What the field showed when it opened. Undefined while it is closed. */
	let opened: string | undefined;

	const showError = (message?: string) => {
		input.setAttribute('aria-invalid', String(message !== undefined));
		input.parentElement?.classList.toggle('error', message !== undefined);
		errorEl.textContent = message ?? '';
		errorEl.classList.toggle('hidden', message === undefined);
	};
	const show = (editing: boolean) => {
		title.classList.toggle('hidden', editing);
		editor.classList.toggle('hidden', !editing);
	};
	const close = () => {
		opened = undefined;
		showError();
		show(false);
		// The sidebar is not drawn anew while a field in it has the focus.
		input.blur();
	};

	title.addEventListener('click', () => {
		input.value = opened = sketch.displayName(id);
		show(true);
		input.focus();
		input.select();
	});
	input.addEventListener('input', () => showError());
	input.addEventListener('keydown', event => {
		event.stopPropagation();
		if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
		event.preventDefault();
		if (event.key === 'Enter') {
			const { success, error } = sketch.renameEntity(id, input.value);
			if (!success) {
				showError(error);
				input.select();
				return;
			}
		}
		close();
		context.requestRender?.();
	});
	input.addEventListener('blur', () => {
		if (opened === undefined) return;
		const changed = input.value.trim() !== opened;
		close();
		const rename = () => {
			if (changed) sketch.renameEntity(id, input.value);
		};
		// While a mouse button is down in the panel, drawing it anew would lose the click.
		if (container.matches(':active') && context.withoutSidebarRender) context.withoutSidebarRender(rename);
		else {
			rename();
			context.requestRender?.();
		}
	});
}
