import { fetchLink } from '../model/io/fetchLink';
import type { LinkedFile, LinkedFileKind } from '../model/io/linkedFile';

interface LinkRequest {
	kind: LinkedFileKind;
	title: string;
	/** What the button says. */
	action: string;
}

const hints: Record<LinkedFileKind, string> = {
	drawing: 'A link to an SVG or DXF file. The file opens in place of this sketch, and unsaved changes are lost.',
	image:
		'A link to an image. The sketch keeps only its file name, so download the image too if you will need it later.',
};

/** Asks for a link and gets its file. It stays open, with what went wrong, until the file is taken. */
export class LinkDialog {
	private readonly dialog: HTMLDialogElement;
	private readonly field: HTMLInputElement;
	private readonly error: HTMLElement;
	private readonly submit: HTMLButtonElement;
	private request: LinkRequest | undefined;
	private use: ((file: LinkedFile) => string | undefined | Promise<string | undefined>) | undefined;
	private loading: AbortController | undefined;

	constructor() {
		this.dialog = document.createElement('dialog');
		this.dialog.className = 'svg-export-dialog link-dialog';
		this.dialog.setAttribute('aria-labelledby', 'link-title');
		this.dialog.innerHTML = `
			<form method="dialog">
				<h2 id="link-title"></h2>
				<label class="svg-export-row">
					Link
					<input type="text" inputmode="url" placeholder="https://" autocomplete="off" spellcheck="false" aria-describedby="link-hint link-error" required />
				</label>
				<p id="link-hint"></p>
				<p id="link-error" class="dialog-error" role="alert" hidden></p>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" data-action="cancel">Cancel</button>
					<button type="submit" class="btn-header primary"></button>
				</div>
			</form>
		`;
		document.body.appendChild(this.dialog);
		this.field = this.dialog.querySelector('input')!;
		this.error = this.dialog.querySelector('#link-error')!;
		this.submit = this.dialog.querySelector('[type="submit"]')!;
		this.field.addEventListener('input', () => this.showError());
		this.dialog.querySelector('form')!.addEventListener('submit', e => {
			e.preventDefault();
			void this.load();
		});
		this.dialog.querySelector('[data-action="cancel"]')!.addEventListener('click', () => this.dialog.close());
		this.dialog.addEventListener('close', () => {
			// This comes a moment later, when it may be open again.
			if (!this.dialog.open) this.setLoading(undefined);
		});
		// Canvas shortcuts must not react to keys pressed in the dialog.
		this.dialog.addEventListener('keydown', e => e.stopPropagation());
	}

	/** `use` takes the file, or gives why it cannot. */
	open(request: LinkRequest, use: NonNullable<LinkDialog['use']>): void {
		if (this.dialog.open) return;
		this.request = request;
		this.use = use;
		this.dialog.querySelector('h2')!.textContent = request.title;
		this.dialog.querySelector('#link-hint')!.textContent = hints[request.kind];
		this.field.value = '';
		this.showError();
		this.setLoading(undefined);
		this.dialog.showModal();
	}

	private async load(): Promise<void> {
		if (this.loading) return;
		const loading = new AbortController();
		this.showError();
		this.setLoading(loading);
		let error: string | undefined;
		try {
			const file = await fetchLink(this.field.value, this.request!.kind, loading.signal);
			// It was closed in the meantime.
			if (this.loading !== loading) return;
			error = await this.use!(file);
		} catch (reason) {
			error = reason instanceof Error ? reason.message : String(reason);
		}
		if (this.loading !== loading) return;
		if (!error) {
			this.dialog.close();
			return;
		}
		this.setLoading(undefined);
		this.showError(error);
		// The next link takes its place.
		this.field.focus();
		this.field.select();
	}

	/** Stops what was loading before. */
	private setLoading(loading: AbortController | undefined): void {
		this.loading?.abort();
		this.loading = loading;
		this.field.readOnly = this.submit.disabled = loading !== undefined;
		this.submit.title = loading ? 'Wait until the file is loaded.' : '';
		this.submit.textContent = loading ? 'Loading…' : (this.request?.action ?? '');
	}

	private showError(message = ''): void {
		this.error.textContent = message;
		this.error.hidden = !message;
		this.field.setAttribute('aria-invalid', String(Boolean(message)));
	}
}
