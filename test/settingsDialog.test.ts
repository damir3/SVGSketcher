import assert from 'node:assert/strict';
import { register } from 'node:module';
import { afterEach, beforeEach, test } from 'node:test';

register('./helpers/rawSvgLoader.mjs', import.meta.url);
const { SettingsDialog } = await import('../src/ui/settings-dialog');
const { isAnnotationEnabled, isAutoConstraintEnabled, resetPreferences } = await import('../src/settings/preferences');

/** Just enough of an element for the dialog. */
class FakeElement {
	attributes: Record<string, string> = {};
	classes = new Set<string>();
	listeners: Record<string, (e: any) => void> = {};
	children: FakeElement[] = [];
	tabIndex = 0;
	checked = false;
	open = false;
	focused = false;
	className = '';
	classList = { toggle: (name: string, on: boolean) => void (on ? this.classes.add(name) : this.classes.delete(name)) };
	set innerHTML(html: string) {
		for (const [, tag, attributes] of html.matchAll(/<([a-z]\w*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g)) {
			const child = new FakeElement();
			child.attributes.tag = tag;
			for (const [, name, value] of attributes.matchAll(/([\w-]+)="([^"]*)"/g)) child.attributes[name] = value;
			this.children.push(child);
		}
	}
	setAttribute(name: string, value: string) {
		this.attributes[name] = value;
	}
	addEventListener(type: string, listener: (e: any) => void) {
		this.listeners[type] = listener;
	}
	querySelectorAll(selector: string) {
		const [, name, value] = /^\[([\w-]+)="(.*)"\]$/.exec(selector) ?? [undefined, 'tag', selector];
		return this.children.filter(child => child.attributes[name] === value);
	}
	querySelector(selector: string) {
		return this.querySelectorAll(selector)[0] ?? null;
	}
	focus() {
		this.focused = true;
	}
	showModal() {
		this.open = true;
	}
	close() {
		this.open = false;
	}
}

let dialog: FakeElement;
let changes: number;
beforeEach(() => {
	resetPreferences();
	dialog = new FakeElement();
	changes = 0;
	(globalThis as any).document = { createElement: () => dialog, body: { appendChild() {} } };
	new SettingsDialog(() => changes++).open();
});
afterEach(() => {
	delete (globalThis as any).document;
	resetPreferences();
});

const tabs = () => dialog.querySelectorAll('[role="tab"]');
const shown = () => {
	const selected = tabs().filter(tab => tab.attributes['aria-selected'] === 'true');
	const panels = dialog.querySelectorAll('[role="tabpanel"]').filter(panel => panel.classes.has('active'));
	assert.deepEqual([selected.length, panels.length], [1, 1]);
	assert.equal(selected[0].attributes['aria-controls'], panels[0].attributes.id);
	assert.deepEqual(
		tabs().filter(tab => tab.tabIndex === 0),
		selected
	);
	return selected[0].attributes.id;
};

test('shows one section at a time, chosen by a click or with the arrow keys', () => {
	assert.equal(shown(), 'settings-tab-auto-constraints');
	tabs()[1].listeners.click({});
	assert.equal(shown(), 'settings-tab-annotations');
	const press = (index: number, key: string) => {
		let prevented = false;
		tabs()[index].listeners.keydown({ key, preventDefault: () => (prevented = true) });
		return prevented;
	};
	assert.ok(press(1, 'ArrowDown'));
	assert.equal(shown(), 'settings-tab-auto-constraints');
	assert.ok(tabs()[0].focused);
	assert.ok(press(0, 'End'));
	assert.equal(shown(), 'settings-tab-annotations');
	assert.ok(!press(1, 'Tab'));
	assert.equal(shown(), 'settings-tab-annotations');
});

test('changes the settings of every section, and restores all of them', () => {
	const input = (value: string) => dialog.querySelector(`[value="${value}"]`)!;
	const set = (value: string, checked: boolean) => {
		input(value).checked = checked;
		input(value).listeners.change({});
	};
	assert.deepEqual([input('equal').checked, input('leader').checked], [false, true]);
	set('equal', true);
	set('leader', false);
	assert.deepEqual([isAutoConstraintEnabled('equal'), isAnnotationEnabled('leader'), changes], [true, false, 2]);
	dialog.querySelector('[data-action="reset"]')!.listeners.click({});
	assert.deepEqual([isAutoConstraintEnabled('equal'), isAnnotationEnabled('leader'), changes], [false, true, 3]);
	assert.deepEqual([input('equal').checked, input('leader').checked], [false, true]);
});
