import {
	AUTO_CONSTRAINTS,
	isAutoConstraintEnabled,
	resetAutoConstraints,
	setAutoConstraintEnabled,
	type AutoConstraint,
} from '../settings/preferences';
import { ICONS } from './icons';

/** Preferences of the editor. Every change applies at once and is remembered in the browser. */
export class SettingsDialog {
	private dialog: HTMLDialogElement;
	private inputs: HTMLInputElement[];

	constructor() {
		this.dialog = document.createElement('dialog');
		this.dialog.className = 'settings-dialog';
		this.dialog.setAttribute('aria-labelledby', 'settings-title');
		this.dialog.innerHTML = `
			<div class="settings-content">
				<h2 id="settings-title">Settings</h2>
				<fieldset aria-describedby="settings-auto-constraints-desc">
					<legend>Auto Constraints</legend>
					<p id="settings-auto-constraints-desc">Added automatically while you draw. You can still add any of them by hand.</p>
					${AUTO_CONSTRAINTS.map(
						({ id, label, icon, hint }) => `
						<label class="settings-row">
							<input type="checkbox" value="${id}" aria-describedby="settings-hint-${id}" />
							<span class="settings-icon" aria-hidden="true">${ICONS[icon]}</span>
							<span>${label}<small id="settings-hint-${id}">${hint}</small></span>
						</label>`
					).join('')}
				</fieldset>
				<div class="settings-actions">
					<button type="button" class="btn-header" data-action="reset">Restore Defaults</button>
					<button type="button" class="btn-header primary" data-action="close">Done</button>
				</div>
			</div>
		`;
		document.body.appendChild(this.dialog);

		this.inputs = Array.from(this.dialog.querySelectorAll('input'));
		for (const input of this.inputs) {
			input.addEventListener('change', () => setAutoConstraintEnabled(input.value as AutoConstraint, input.checked));
		}
		this.dialog.querySelector('[data-action="reset"]')!.addEventListener('click', () => {
			resetAutoConstraints();
			this.update();
		});
		this.dialog.querySelector('[data-action="close"]')!.addEventListener('click', () => this.dialog.close());
		// Canvas shortcuts must not react to keys pressed in the dialog.
		this.dialog.addEventListener('keydown', e => e.stopPropagation());
		this.dialog.addEventListener('click', e => {
			if (e.target === this.dialog) this.dialog.close();
		});
	}

	open(): void {
		if (this.dialog.open) return;
		this.update();
		this.dialog.showModal();
	}

	private update(): void {
		for (const input of this.inputs) input.checked = isAutoConstraintEnabled(input.value as AutoConstraint);
	}
}
