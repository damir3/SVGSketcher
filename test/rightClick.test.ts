import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CanvasInteraction } from '../src/canvas/interaction';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { SketchDocument } from '../src/model/sketch';

(globalThis as any).KeyboardEvent ??= class extends Event {
	readonly key: string;
	readonly code: string;
	constructor(type: string, init: KeyboardEventInit) {
		super(type, init);
		this.key = init.key ?? '';
		this.code = init.code ?? '';
	}
};

function setup(focused: unknown = null) {
	const received: string[] = [];
	const viewport = new Viewport(800, 600);
	const svg = {
		style: {},
		classList: { remove() {} },
		ownerDocument: { activeElement: focused },
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
		dispatchEvent: (e: KeyboardEvent) => received.push(`canvas ${e.code}`),
	};
	const interaction: CanvasInteraction = Object.assign(Object.create(CanvasInteraction.prototype), {
		sketch: new SketchDocument(),
		viewport,
		activeTool: 'line',
		lastMouseScreen: new Vec2(),
		svg,
		renderer: { clearPreviews() {}, updateRegionHover() {} },
		highlightManager: { clear() {}, update() {} },
		render() {},
		updateToolPreview() {},
	});
	let prevented = false;
	const at = (clientX: number, clientY: number, button = 2, buttons = 0) =>
		({
			clientX,
			clientY,
			button,
			buttons,
			preventDefault: () => {
				prevented = true;
			},
		}) as unknown as MouseEvent;
	return { interaction, viewport, received, at, wasPrevented: () => prevented };
}

test('a right click acts as Escape and does not pan', () => {
	const { interaction, viewport, received, at, wasPrevented } = setup();
	const panX = viewport.panX;
	interaction['handleMouseDown'](at(100, 100));
	interaction['handleMouseMove'](at(102, 101));
	assert.deepEqual(received, []);
	interaction['handleMouseUp'](at(102, 101));
	assert.deepEqual(received, ['canvas Escape']);
	assert.equal(viewport.panX, panX);
	assert.equal(wasPrevented(), false);
});

test('a right drag still pans, even when it returns to its start', () => {
	const { interaction, viewport, received, at } = setup();
	const panX = viewport.panX;
	interaction['handleMouseDown'](at(100, 100));
	interaction['handleMouseMove'](at(140, 100));
	assert.equal(viewport.panX, panX + 40);
	interaction['handleMouseMove'](at(100, 100));
	interaction['handleMouseUp'](at(100, 100));
	assert.deepEqual(received, []);
});

test('middle clicks and right clicks during a left drag do not act as Escape', () => {
	const { interaction, received, at } = setup();
	interaction['handleMouseDown'](at(100, 100, 1));
	interaction['handleMouseUp'](at(100, 100, 1));
	interaction['handleMouseDown'](at(100, 100, 2, 3));
	interaction['handleMouseUp'](at(100, 100, 2, 1));
	assert.deepEqual(received, []);
});

test('a right click sends Escape to the focused popup and leaves it focused', () => {
	const popupEvents: string[] = [];
	const input = {
		closest: (selector: string) => (selector.includes('.tool-popup') ? input : null),
		dispatchEvent: (e: KeyboardEvent) => popupEvents.push(e.key),
	};
	const { interaction, received, at, wasPrevented } = setup(input);
	interaction['handleMouseDown'](at(100, 100));
	assert.equal(wasPrevented(), true);
	interaction['handleMouseUp'](at(100, 100));
	assert.deepEqual(popupEvents, ['Escape']);
	assert.deepEqual(received, []);
});
