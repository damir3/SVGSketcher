import {
	ANNOTATIONS,
	AUTO_CONSTRAINTS,
	isAnnotationEnabled,
	isAutoConstraintEnabled,
	resetPreferences,
	setAnnotationEnabled,
	setAutoConstraintEnabled,
} from '../settings/preferences';
import { ICONS } from './icons';

interface SettingsRow {
	id: string;
	label: string;
	icon: keyof typeof ICONS;
	hint: string;
	isEnabled: () => boolean;
	setEnabled: (enabled: boolean) => void;
}

const SECTIONS: { id: string; title: string; description: string; rows: SettingsRow[] }[] = [
	{
		id: 'auto-constraints',
		title: 'Auto Constraints',
		description: 'Added automatically while you draw. You can still add any of them by hand.',
		rows: AUTO_CONSTRAINTS.map(row => ({
			...row,
			isEnabled: () => isAutoConstraintEnabled(row.id),
			setEnabled: enabled => setAutoConstraintEnabled(row.id, enabled),
		})),
	},
	{
		id: 'annotations',
		title: 'Annotations',
		description: 'For drawings. If you turn one off, those already in the sketch stay.',
		rows: ANNOTATIONS.map(row => ({
			...row,
			isEnabled: () => isAnnotationEnabled(row.id),
			setEnabled: enabled => setAnnotationEnabled(row.id, enabled),
		})),
	},
];

/** Preferences of the editor. Every change applies at once and is remembered in the browser. */
export class SettingsDialog {
	private dialog: HTMLDialogElement;
	private inputs: { input: HTMLInputElement; row: SettingsRow }[];
	private tabs: HTMLButtonElement[];
	private panels: HTMLElement[];

	constructor(onChange: () => void) {
		this.dialog = document.createElement('dialog');
		this.dialog.className = 'settings-dialog';
		this.dialog.setAttribute('aria-labelledby', 'settings-title');
		this.dialog.innerHTML = `
			<div class="settings-content">
				<h2 id="settings-title">Settings</h2>
				<div class="settings-body">
					<div class="settings-sections" role="tablist" aria-orientation="vertical" aria-labelledby="settings-title">
						${SECTIONS.map(
							({ id, title }) =>
								`<button type="button" role="tab" id="settings-tab-${id}" aria-controls="settings-panel-${id}">${title}</button>`
						).join('')}
					</div>
					${SECTIONS.map(
						({ id, description, rows }) => `
					<div class="settings-panel" role="tabpanel" id="settings-panel-${id}" aria-labelledby="settings-tab-${id}">
						<p>${description}</p>
						${rows
							.map(
								({ id, label, icon, hint }) => `
							<label class="settings-row">
								<input type="checkbox" value="${id}" aria-describedby="settings-hint-${id}" />
								<span class="settings-icon" aria-hidden="true">${ICONS[icon]}</span>
								<span>${label}<small id="settings-hint-${id}">${hint}</small></span>
							</label>`
							)
							.join('')}
					</div>`
					).join('')}
				</div>
				<div class="settings-actions">
					<button type="button" class="btn-header" data-action="reset" title="In all sections">Restore All Defaults</button>
					<button type="button" class="btn-header primary" data-action="close">Done</button>
				</div>
			</div>
		`;
		document.body.appendChild(this.dialog);

		this.tabs = Array.from(this.dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
		this.panels = Array.from(this.dialog.querySelectorAll<HTMLElement>('[role="tabpanel"]'));
		this.tabs.forEach((tab, index) => {
			tab.addEventListener('click', () => this.showSection(index));
			tab.addEventListener('keydown', e => {
				const last = this.tabs.length - 1;
				const next = {
					ArrowDown: index === last ? 0 : index + 1,
					ArrowUp: index === 0 ? last : index - 1,
					Home: 0,
					End: last,
				}[e.key];
				if (next === undefined) return;
				e.preventDefault();
				this.showSection(next);
				this.tabs[next].focus();
			});
		});
		this.showSection(0);

		const rows = SECTIONS.flatMap(section => section.rows);
		this.inputs = Array.from(this.dialog.querySelectorAll('input'), (input, index) => ({ input, row: rows[index] }));
		for (const { input, row } of this.inputs) {
			input.addEventListener('change', () => {
				row.setEnabled(input.checked);
				onChange();
			});
		}
		this.dialog.querySelector('[data-action="reset"]')!.addEventListener('click', () => {
			resetPreferences();
			this.update();
			onChange();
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

	private showSection(shown: number): void {
		this.tabs.forEach((tab, index) => {
			tab.setAttribute('aria-selected', String(index === shown));
			tab.tabIndex = index === shown ? 0 : -1;
		});
		this.panels.forEach((panel, index) => panel.classList.toggle('active', index === shown));
	}

	private update(): void {
		for (const { input, row } of this.inputs) input.checked = row.isEnabled();
	}
}
