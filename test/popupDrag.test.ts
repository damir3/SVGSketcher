import assert from 'node:assert/strict';
import test from 'node:test';
import { makePopupDraggable, type PopupPlace } from '../src/ui/popup-drag';

/** A popup at 100, 50 with only what dragging needs of a page. */
function setUp() {
	const classes = new Set<string>();
	const popup = Object.assign(new EventTarget(), {
		ownerDocument: new EventTarget(),
		captured: undefined as number | undefined,
		getBoundingClientRect: () => ({ left: 100, top: 50 }),
		setPointerCapture: (id: number) => {
			popup.captured = id;
		},
		classList: {
			add: (...names: string[]) => names.forEach(name => classes.add(name)),
			remove: (...names: string[]) => names.forEach(name => classes.delete(name)),
		},
	});
	const places: PopupPlace[] = [];
	makePopupDraggable(popup as unknown as HTMLElement, place => places.push(place));
	const fire = (type: string, x = 0, y = 0, { field = false, ...more }: Record<string, unknown> = {}) => {
		const event = Object.assign(new Event(type, { cancelable: true }), {
			clientX: x,
			clientY: y,
			button: 0,
			buttons: 1,
			pointerId: 7,
			isPrimary: true,
			...more,
		});
		Object.defineProperty(event, 'target', { value: { closest: () => (field ? {} : null) } });
		// What the pointer does once it is down may be off the popup.
		(['pointermove', 'pointerup'].includes(type) ? popup.ownerDocument : popup).dispatchEvent(event);
		return event;
	};
	return { popup, places, fire, classes };
}

test('a popup is dragged by its labels', () => {
	const { popup, places, fire, classes } = setUp();
	fire('pointerdown', 110, 60);
	assert.ok(fire('mousedown', 110, 60).defaultPrevented, 'the field being edited keeps the focus');
	fire('pointermove', 112, 61);
	assert.ok(!classes.has('popup-dragging') && !places.length, 'a click may shake a little');
	fire('pointermove', 140, 40);
	assert.ok(classes.has('popup-dragging'));
	assert.equal(popup.captured, 7);
	assert.deepEqual(places, [{ left: 130, top: 30 }]);
	fire('pointerup', 140, 40);
	assert.ok(!classes.has('popup-dragging') && !classes.has('popup-pressed'));
	fire('pointermove', 200, 200);
	assert.equal(places.length, 1);
	assert.ok(fire('click').defaultPrevented, 'the drag does not click the label');
	assert.ok(!fire('click').defaultPrevented);
});

test('a popup is not dragged by its fields or with other buttons', () => {
	const { places, fire } = setUp();
	for (const more of [{ field: true }, { button: 2 }, { isPrimary: false }]) {
		fire('pointerdown', 110, 60, more);
		fire('pointermove', 160, 60);
	}
	assert.ok(!fire('mousedown', 110, 60, { field: true }).defaultPrevented);
	fire('pointerdown', 110, 60);
	fire('pointermove', 150, 60, { buttons: 0 });
	assert.ok(!places.length, 'the button was let go outside of the window');
});
