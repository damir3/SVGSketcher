import newDocument from '../assets/icons/new-document.svg?raw';
import save from '../assets/icons/save.svg?raw';
import { canAskWhereToSave } from './fileSave';
import { ICONS } from './icons';

export function headerMenus(isMac: boolean, svgAction: 'save' | 'export', agent = false): string {
	const item = (
		id: string,
		label: string,
		icon: string,
		key?: string,
		modifier: 'primary' | 'shift' | 'none' = 'primary'
	) => {
		const shift = modifier === 'shift';
		const shortcut =
			key && modifier !== 'none' ? (isMac ? (shift ? '⇧⌘' : '⌘') : shift ? 'Ctrl+Shift+' : 'Ctrl+') + key : key;
		const keys = key && modifier !== 'none' ? `${isMac ? 'Meta' : 'Control'}+${shift ? 'Shift+' : ''}${key}` : key;
		return `<button type="button" role="menuitem" tabindex="-1" id="btn-${id}" ${keys ? `aria-keyshortcuts="${keys}"` : ''}>
			<span>${icon}</span>${label}${shortcut ? `<kbd aria-hidden="true">${shortcut}</kbd>` : ''}
		</button>`;
	};
	const toggle = (id: string, label: string, key?: string) => `
		<button type="button" role="menuitemcheckbox" tabindex="-1" id="${id}" aria-checked="true" ${key ? `aria-keyshortcuts="Shift+${key}"` : ''}>
			<span aria-hidden="true">✓</span>${label}${key ? `<kbd aria-hidden="true">${isMac ? '⇧' : 'Shift+'}${key}</kbd>` : ''}
		</button>`;
	const menu = (name: string, groups: string[][]) => `
		<div class="header-menu">
			<button class="btn-header" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="${name}-menu">${name}</button>
			<div role="menu" id="${name}-menu" aria-label="${name}" hidden>${groups.map(group => group.join('')).join('<hr>')}</div>
		</div>`;
	// Without a file to write to again, every save is a new download, and Save As would be the same command.
	const saveItems = canAskWhereToSave()
		? [item('save', 'Save', save, 'S'), item('save-as', 'Save As…', save, 'S', 'shift')]
		: [item('save', 'Save…', save, 'S')];
	return [
		menu('File', [
			[
				item('new', 'New', newDocument, 'N'),
				item('import', 'Open…', ICONS.open, 'O'),
				item('import-link', 'Open from Link…', ICONS.link),
			],
			[
				...(svgAction === 'save' ? saveItems : [item('export', 'Export SVG…', ICONS.export, 'E')]),
				item('export-dxf', 'Export DXF…', ICONS.export, 'E', svgAction === 'save' ? 'primary' : 'shift'),
			],
			[item('add-image', 'Add Image…', ICONS.image), item('add-image-link', 'Add Image from Link…', ICONS.link)],
			...(agent ? [[item('agent', 'Connect Agent…', ICONS.agent)]] : []),
			[item('settings', 'Settings…', ICONS.settings)],
		]),
		menu('Edit', [
			[item('undo', 'Undo', ICONS.undo, 'Z'), item('redo', 'Redo', ICONS.redo, 'Z', 'shift')],
			[item('edit-parameters', 'Parameters…', ICONS.parameters, 'P')],
			[
				item('arrange-dimensions', 'Arrange Dimensions', ICONS.arrangeDimensions),
				item('check-sketch', 'Check Sketch', ICONS.check),
			],
		]),
		menu('View', [
			[item('fit-view', 'Fit to View', ICONS.fitView, 'Z', 'none')],
			[
				toggle('grid-toggle', 'Grid', 'G'),
				toggle('btn-constraint-badges-header', 'Constraints', 'C'),
				toggle('btn-dimensions-header', 'Dimensions', 'D'),
				toggle('btn-regions-header', 'Region Fill'),
			],
			[item('theme', 'Theme', '')],
		]),
	].join('');
}

export function bindHeaderMenus(header: HTMLElement): void {
	const menus = Array.from(header.querySelectorAll<HTMLElement>('.header-menu'));
	for (const group of menus) {
		const trigger = group.querySelector('button')!;
		const menu = group.querySelector<HTMLElement>('[role="menu"]')!;
		const items = () => Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'));
		const close = () => {
			menu.hidden = true;
			trigger.setAttribute('aria-expanded', 'false');
		};
		const open = (last = false) => {
			menu.hidden = false;
			trigger.setAttribute('aria-expanded', 'true');
			items()
				.at(last ? -1 : 0)
				?.focus();
		};
		trigger.onclick = () => (menu.hidden ? open() : close());
		menu.addEventListener(
			'click',
			event => {
				if ((event.target as Element).closest('[role="menuitemcheckbox"]')) return;
				close();
				trigger.focus();
			},
			true
		);
		group.addEventListener('focusout', e => {
			if (!group.contains(e.relatedTarget as Node | null)) close();
		});
		document.addEventListener('pointerdown', e => {
			if (!group.contains(e.target as Node)) close();
		});
		group.addEventListener('keydown', e => {
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			const enabled = items();
			const current = enabled.indexOf(document.activeElement as HTMLButtonElement);
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				const up = e.key === 'ArrowUp';
				if (menu.hidden) open(up);
				else enabled[(current + (up ? -1 : 1) + enabled.length) % enabled.length]?.focus();
			} else if (e.key === 'Escape' && !menu.hidden) {
				close();
				trigger.focus();
			} else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
				const step = e.key === 'ArrowLeft' ? -1 : 1;
				const next = menus[(menus.indexOf(group) + step + menus.length) % menus.length].querySelector('button')!;
				const expanded = !menu.hidden;
				next.focus();
				if (expanded) next.click();
			} else if (!menu.hidden && (e.key === 'Home' || e.key === 'End')) {
				enabled.at(e.key === 'Home' ? 0 : -1)?.focus();
			} else {
				if (!menu.hidden) e.stopPropagation();
				return;
			}
			e.preventDefault();
			e.stopPropagation();
		});
	}
}
