import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REFUSAL_TOAST_MS, showToast } from '../src/ui/toast';

test('keeps refusals on screen for 10 s and other messages for 2.2 s', t => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const fading: boolean[] = [];
	const previous = globalThis.document;
	globalThis.document = {
		getElementById: () => null,
		createElement: () => {
			const index = fading.push(false) - 1;
			return { classList: { add: () => (fading[index] = true) }, remove() {} };
		},
		body: { appendChild() {} },
	} as unknown as Document;
	try {
		showToast('Applied');
		showToast('Refused', REFUSAL_TOAST_MS);
		t.mock.timers.tick(2200);
		assert.deepEqual(fading, [true, false]);
		t.mock.timers.tick(7799);
		assert.deepEqual(fading, [true, false]);
		t.mock.timers.tick(1);
		assert.deepEqual(fading, [true, true]);
	} finally {
		globalThis.document = previous;
	}
});
