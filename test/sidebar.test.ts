import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { addCenterMark, findCenterMark } from '../src/model/centerLines';
import { SketchDocument } from '../src/model/sketch';
import { OffsetConstraint } from '../src/solver/constraints';

register('./helpers/rawSvgLoader.mjs', import.meta.url);
const { Sidebar } = await import('../src/ui/sidebar');
const { resetPreferences, setAnnotationEnabled } = await import('../src/settings/preferences');

interface MockElement {
	tagName: string;
	id: string;
	classes: Set<string>;
	attrs: Map<string, string>;
	listeners: Map<string, Array<(e: any) => void>>;
	getAttribute(name: string): string | null;
	addEventListener(type: string, fn: (e: any) => void): void;
	trigger(type: string, eventOverrides?: Record<string, any>): void;
	click(eventOverrides?: Record<string, any>): void;
	closest(selector: string): MockElement | null;
	querySelector(selector: string): MockElement | null;
	querySelectorAll(selector: string): MockElement[];
}

function createMockElement(tagName: string, attrString: string, getAllElements: () => MockElement[]): MockElement {
	const attrs = new Map<string, string>();
	const attrRegex = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
	let m: RegExpExecArray | null;
	while ((m = attrRegex.exec(attrString))) {
		attrs.set(m[1], m[2] ?? '');
	}
	const classes = new Set((attrs.get('class') ?? '').split(/\s+/).filter(Boolean));
	const listeners = new Map<string, Array<(e: any) => void>>();

	const el: MockElement = {
		tagName: tagName.toUpperCase(),
		id: attrs.get('id') ?? '',
		classes,
		attrs,
		listeners,
		getAttribute(name: string) {
			return attrs.get(name) ?? null;
		},
		addEventListener(type: string, fn: (e: any) => void) {
			const list = listeners.get(type) ?? [];
			list.push(fn);
			listeners.set(type, list);
		},
		trigger(type: string, eventOverrides = {}) {
			const evt = {
				target: el,
				shiftKey: false,
				metaKey: false,
				ctrlKey: false,
				stopPropagation() {},
				preventDefault() {},
				...eventOverrides,
			};
			for (const fn of listeners.get(type) ?? []) {
				fn(evt);
			}
		},
		click(eventOverrides = {}) {
			el.trigger('click', eventOverrides);
		},
		closest(selector: string) {
			const parts = selector.split(',').map(s => s.trim());
			for (const part of parts) {
				if (part.startsWith('.') && classes.has(part.slice(1))) return el;
			}
			return null;
		},
		querySelector(selector: string) {
			return getAllElements().find(item => matchesSelector(item, selector)) ?? null;
		},
		querySelectorAll(selector: string) {
			return getAllElements().filter(item => matchesSelector(item, selector));
		},
	};
	return el;
}

function parseElements(html: string): MockElement[] {
	const elements: MockElement[] = [];
	const tagRegex = /<([a-zA-Z][a-zA-Z0-9-]*)(\s+[^>]*)?>/g;
	let m: RegExpExecArray | null;
	while ((m = tagRegex.exec(html))) {
		elements.push(createMockElement(m[1], m[2] ?? '', () => elements));
	}
	return elements;
}

function matchesSelector(el: MockElement, selector: string): boolean {
	if (selector.startsWith('#')) {
		return el.id === selector.slice(1);
	}
	const attrValueMatch = selector.match(/^(\.[a-zA-Z0-9_-]+)\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/);
	if (attrValueMatch) {
		return el.classes.has(attrValueMatch[1].slice(1)) && el.attrs.get(attrValueMatch[2]) === attrValueMatch[3];
	}
	// Support patterns like ".tree-item[data-type]" or ".tree-delete-btn[data-delete-id]" or ".constraint-entity-chip"
	const attrMatch = selector.match(/^(\.[a-zA-Z0-9_-]+)\[([a-zA-Z0-9_-]+)\]$/);
	if (attrMatch) {
		return el.classes.has(attrMatch[1].slice(1)) && el.attrs.has(attrMatch[2]);
	}
	if (selector.startsWith('.')) {
		return el.classes.has(selector.slice(1));
	}
	if (selector.startsWith('[') && selector.endsWith(']')) {
		return el.attrs.has(selector.slice(1, -1));
	}
	return false;
}

function createSidebarContainer() {
	let html = '';
	let parsed: MockElement[] = [];

	const container = {
		get innerHTML() {
			return html;
		},
		set innerHTML(val: string) {
			html = val;
			parsed = parseElements(val);
		},
		contains() {
			return false;
		},
		querySelector(selector: string): MockElement | null {
			return parsed.find(el => matchesSelector(el, selector)) ?? null;
		},
		querySelectorAll(selector: string): MockElement[] {
			return parsed.filter(el => matchesSelector(el, selector));
		},
	};

	return container as unknown as HTMLElement & {
		querySelector(selector: string): MockElement | null;
		querySelectorAll(selector: string): MockElement[];
	};
}

describe('Sidebar', () => {
	it('collapses Primitives tree by default and does not render tree items until expanded', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 50, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const container = createSidebarContainer();
		new Sidebar(container, sketch);

		assert.ok(container.innerHTML.includes('Primitives (3)'));
		assert.ok(container.innerHTML.includes('aria-expanded="false"'));
		assert.ok(!container.innerHTML.includes('dof-badge'));
		assert.equal(container.querySelectorAll('.tree-item[data-type]').length, 0);
		assert.ok(!container.innerHTML.includes(line.id));

		const toggleBtn = container.querySelector('#primitives-tree-toggle');
		assert.ok(toggleBtn);
		toggleBtn.click();

		assert.ok(container.innerHTML.includes('aria-expanded="true"'));
		assert.equal(container.querySelectorAll('.tree-item[data-type]').length, 3);
		assert.ok(container.innerHTML.includes(line.id));
		assert.ok(container.innerHTML.includes(p1.id));
		assert.ok(container.innerHTML.includes(p2.id));

		container.querySelector('#primitives-tree-toggle')!.click();
		assert.ok(container.innerHTML.includes('aria-expanded="false"'));
		assert.equal(container.querySelectorAll('.tree-item[data-type]').length, 0);
	});

	it('shows names in place of IDs, and lets primitives be renamed in the title', () => {
		const sketch = new SketchDocument();
		const [p1, p2] = [sketch.addPoint({ x: 0, y: 0 }), sketch.addPoint({ x: 50, y: 0 })];
		const line = sketch.addLine(p1.id, p2.id);
		const distance = sketch.addDistanceConstraint(p1.id, p2.id, 50)!;
		sketch.renameEntity(line.id, 'Нижняя кромка');
		sketch.renameEntity(p1.id, 'Угол');
		const container = createSidebarContainer();
		new Sidebar(container, sketch);
		container.querySelector('#primitives-tree-toggle')!.click();
		assert.match(container.innerHTML, new RegExp(`title="${line.id}">Нижняя кромка<`));

		sketch.selectEntity(line.id, 'line', false);
		assert.match(container.innerHTML, /id="inspector-name"[^>]*>Нижняя кромка</);
		assert.match(container.innerHTML, new RegExp(`inspector-name-id">${line.id}<`));
		sketch.selectEntity(p2.id, 'point', false);
		assert.match(container.innerHTML, new RegExp(`id="inspector-name"[^>]*>${p2.id}<`));
		assert.equal(container.querySelector('.inspector-name-id'), null);
		sketch.selectEntity(distance.id, 'constraint', false);
		assert.ok(container.querySelector('.inspector-card-title'));
		assert.equal(container.querySelector('#inspector-name'), null);
		sketch.clearSelection();
		assert.equal(container.querySelector('#inspector-name'), null);
	});

	it('draws the centerline of two selected circles, and takes it away even when center lines are off', () => {
		const sketch = new SketchDocument();
		const circles = [0, 50].map(x => sketch.addCircle(sketch.addPoint({ x, y: 0 }).id, 10));
		const container = createSidebarContainer();
		new Sidebar(container, sketch);
		const checkbox = () => container.querySelector('#insp-centerline') as any;
		const change = (checked: boolean) => {
			const input = checkbox();
			input.blur = () => {};
			input.checked = checked;
			input.trigger('change');
		};
		const count = () => [...sketch.constraints.values()].filter(({ type }) => type === 'centerline').length;
		try {
			sketch.selectEntity(circles[0].id, 'circle', false);
			assert.equal(checkbox(), null);
			sketch.selectEntity(circles[1].id, 'circle', true);
			assert.ok(!checkbox().attrs.has('checked'));
			change(true);
			assert.equal(count(), 1);
			assert.ok(checkbox().attrs.has('checked'));

			setAnnotationEnabled('centerLines', false);
			change(false);
			assert.equal(count(), 0);
			assert.equal(checkbox(), null);
		} finally {
			resetPreferences();
		}
	});

	it('turns center marks on and off for all selected curves', () => {
		const sketch = new SketchDocument();
		const circles = [0, 50, 100].map(x => sketch.addCircle(sketch.addPoint({ x, y: 0 }).id, 10));
		const line = sketch.addLine(sketch.addPoint({ x: 0, y: 50 }).id, sketch.addPoint({ x: 9, y: 50 }).id);
		const container = createSidebarContainer();
		new Sidebar(container, sketch);
		const checkbox = () => container.querySelector('#insp-center-marks') as any;
		const change = (checked: boolean) => {
			const input = checkbox();
			input.blur = () => {};
			input.checked = checked;
			input.trigger('change');
		};
		const marked = () => circles.map(({ id }) => sketch.hasCenterMark(id));
		const state = () => [checkbox().attrs.has('checked'), !!checkbox().indeterminate];
		try {
			sketch.setCenterMark(circles[0].id, true);
			sketch.selectEntity(circles[0].id, 'circle', false);
			assert.equal(checkbox(), null, 'A single curve has a checkbox of its own');
			sketch.selectEntity(circles[1].id, 'circle', true);
			sketch.selectEntity(line.id, 'line', true);
			assert.deepEqual(state(), [false, true]);
			change(true);
			assert.deepEqual([marked(), state()], [[true, true, false], [true, false]]);
			sketch.undo();
			assert.deepEqual(marked(), [true, false, false], 'One step to undo');
			sketch.redo();

			for (const { id } of circles) sketch.selectEntity(id, 'circle', id !== circles[0].id);
			setAnnotationEnabled('centerLines', false);
			sketch.notify();
			assert.deepEqual(state(), [true, false], 'Only those with a mark count when center lines are off');
			assert.equal(container.querySelector('#insp-turn-marks'), null);
			change(false);
			assert.deepEqual([marked(), checkbox()], [[false, false, false], null]);
		} finally {
			resetPreferences();
		}
	});

	it('sets the marks of selected circles upright', () => {
		const sketch = new SketchDocument();
		const around = sketch.addPoint({ x: 50, y: 50 }).id;
		const circles = [0, 50, 100].map(x => sketch.addCircle(sketch.addPoint({ x, y: 0 }).id, 10));
		for (const { id } of circles) addCenterMark(sketch, id, { aroundId: around });
		const container = createSidebarContainer();
		new Sidebar(container, sketch);
		for (const { id } of circles.slice(0, 2)) sketch.selectEntity(id, 'circle', true);
		assert.equal(container.querySelector('#insp-turn-marks'), null);
		container.querySelector('#insp-upright-marks')!.click();
		assert.deepEqual(
			circles.map(({ id }) => findCenterMark(sketch, id)!.aroundId),
			[undefined, undefined, around]
		);
		assert.ok(container.querySelector('#insp-turn-marks'));
		assert.equal(container.querySelector('#insp-upright-marks'), null);
	});

	it('shows Selected Primitives list when multiple primitives are selected while Primitives tree stays collapsed', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);
		const circle = sketch.addCircle(p1.id, 25);

		const container = createSidebarContainer();
		new Sidebar(container, sketch);

		// Single selection shows single-entity inspector, not Selected Primitives list
		sketch.selectEntity(line.id, 'line', false);
		assert.ok(!container.innerHTML.includes('Selected Primitives'));
		assert.ok(container.innerHTML.includes('insp-line-length'));

		// Multi-selection shows Selected Primitives list
		sketch.selectEntities(
			[
				{ id: line.id, type: 'line' },
				{ id: circle.id, type: 'circle' },
				{ id: p2.id, type: 'point' },
			],
			false
		);

		assert.ok(container.innerHTML.includes('Selected Primitives (3)'));
		assert.ok(container.innerHTML.includes('aria-expanded="false"'));
		const rows = container.querySelectorAll('.tree-item[data-type]');
		assert.equal(rows.length, 3);
		assert.ok(rows.some(r => r.getAttribute('data-id') === line.id));
		assert.ok(rows.some(r => r.getAttribute('data-id') === circle.id));
		assert.ok(rows.some(r => r.getAttribute('data-id') === p2.id));

		// Shift-click removes one item from selection
		const p2Row = rows.find(r => r.getAttribute('data-id') === p2.id)!;
		p2Row.click({ shiftKey: true });
		assert.ok(container.innerHTML.includes('Selected Primitives (2)'));
		assert.equal(sketch.selection.pointIds.has(p2.id), false);

		// Normal click focuses single primitive inspector
		const lineRow = container
			.querySelectorAll('.tree-item[data-type]')
			.find(r => r.getAttribute('data-id') === line.id)!;
		lineRow.click();
		assert.ok(!container.innerHTML.includes('Selected Primitives'));
		assert.ok(container.innerHTML.includes('insp-line-length'));

		// Clear button clears multi-selection
		sketch.selectEntities(
			[
				{ id: line.id, type: 'line' },
				{ id: circle.id, type: 'circle' },
			],
			false
		);
		assert.ok(container.innerHTML.includes('Selected Primitives (2)'));
		container.querySelector('#btn-clear-selection')!.click();
		assert.ok(!container.innerHTML.includes('Selected Primitives'));
	});

	it('excludes spline handle points and lines from Primitives count and Selected Primitives list', () => {
		const sketch = new SketchDocument();
		const sp1 = sketch.addPoint({ x: 0, y: 0 });
		const sp2 = sketch.addPoint({ x: 40, y: 20 });
		const sp3 = sketch.addPoint({ x: 80, y: 0 });
		const spline = sketch.addFitSpline([sp1.id, sp2.id, sp3.id]);
		const line = sketch.addLine(spline.pointIds[0], spline.pointIds[2]);

		const container = createSidebarContainer();
		new Sidebar(container, sketch);

		// 3 fit points + 1 spline + 1 line = 5 visible primitives (handle points/lines excluded)
		assert.ok(container.innerHTML.includes('Primitives (5)'));

		const handleLine = sketch.lines.get(spline.tangentLineIds![0])!;
		const handlePointId = handleLine.p1Id === sp1.id ? handleLine.p2Id : handleLine.p1Id;

		sketch.selectEntities(
			[
				{ id: spline.id, type: 'spline' },
				{ id: line.id, type: 'line' },
				{ id: handlePointId, type: 'point' },
				...spline.tangentLineIds!.map(id => ({ id, type: 'line' as const })),
			],
			false
		);

		assert.ok(container.innerHTML.includes('Selected Primitives (2)'));
		const rows = container.querySelectorAll('.tree-item[data-type]');
		assert.equal(rows.length, 2);
	});

	it('caps rendered Selected Primitives items at 200 and reports remaining count', () => {
		const sketch = new SketchDocument();
		const items: Array<{ id: string; type: 'point' }> = [];
		for (let i = 0; i < 205; i++) {
			const pt = sketch.addPoint({ x: i, y: 0 });
			items.push({ id: pt.id, type: 'point' });
		}

		const container = createSidebarContainer();
		new Sidebar(container, sketch);
		sketch.selectEntities(items, false);

		assert.ok(container.innerHTML.includes('Selected Primitives (205)'));
		assert.equal(container.querySelectorAll('.tree-item[data-type]').length, 200);
		assert.ok(container.innerHTML.includes('...and 5 more selected'));
	});

	it('highlights primitive on canvas when hovering over it in Selected Primitives', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 50, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);
		const circle = sketch.addCircle(p1.id, 15);

		const externalTargets: Array<{ id: string; type: string } | null> = [];
		const mockInteraction: any = {
			activeTool: 'select',
			highlightManager: {
				setExternalTarget: (target: { id: string; type: string } | null) => {
					externalTargets.push(target);
				},
			},
			render: () => {},
		};

		const container = createSidebarContainer();
		new Sidebar(container, sketch, mockInteraction);
		sketch.selectEntities(
			[
				{ id: line.id, type: 'line' },
				{ id: circle.id, type: 'circle' },
			],
			false
		);

		const rows = container.querySelectorAll('.tree-item[data-type]');
		const lineRow = rows.find(r => r.getAttribute('data-id') === line.id)!;
		const circleRow = rows.find(r => r.getAttribute('data-id') === circle.id)!;

		lineRow.trigger('mouseenter');
		assert.deepEqual(externalTargets.at(-1), { id: line.id, type: 'line' });

		circleRow.trigger('mouseenter');
		assert.deepEqual(externalTargets.at(-1), { id: circle.id, type: 'circle' });

		circleRow.trigger('mouseleave');
		assert.equal(externalTargets.at(-1), null);

		// Clearing selection while an item is hovered clears external highlight
		lineRow.trigger('mouseenter');
		assert.deepEqual(externalTargets.at(-1), { id: line.id, type: 'line' });
		sketch.clearSelection();
		assert.equal(externalTargets.at(-1), null);
	});

	it('hides linked primitive chips for offset constraints in primitive constraints list', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 50, y: 0 });
		const origLine = sketch.addLine(p1.id, p2.id);
		const op1 = sketch.addPoint({ x: 0, y: 10 });
		const op2 = sketch.addPoint({ x: 50, y: 10 });
		const offLine = sketch.addLine(op1.id, op2.id);

		const offset = new OffsetConstraint(
			'c_offset_1',
			[
				{
					kind: 'line',
					origLineId: origLine.id,
					origP1Id: p1.id,
					origP2Id: p2.id,
					offLineId: offLine.id,
					offP1Id: op1.id,
					offP2Id: op2.id,
					side: 1,
				},
			],
			10
		);
		sketch.addConstraint(offset);

		const container = createSidebarContainer();
		new Sidebar(container, sketch);

		sketch.selectEntity(origLine.id, 'line', false);
		assert.ok(container.innerHTML.includes('Offset'));
		assert.ok(container.innerHTML.includes('10.0 mm'));
		// Only the line's own endpoint links remain.
		assert.deepEqual(
			container.querySelectorAll('.constraint-entity-chip').map(el => el.getAttribute('data-entity-id')),
			[p1.id, p2.id]
		);
		assert.ok(!container.innerHTML.includes('constraint-linked-entities'));
	});

	it('links circles, arcs and ellipses to their center point', () => {
		const sketch = new SketchDocument();
		const pt = (x: number, y: number) => sketch.addPoint({ x, y }).id;
		const centers = [pt(0, 0), pt(100, 0), pt(200, 0), pt(300, 0)];
		const entities = [
			sketch.addCircle(centers[0], 10),
			sketch.addArc(centers[1], pt(110, 0), pt(100, 10), 10),
			sketch.addEllipse(centers[2], pt(220, 0), pt(200, 10)),
			sketch.addEllipticalArc(centers[3], pt(320, 0), pt(300, 10), pt(320, 0), pt(300, 10)),
		];
		const container = createSidebarContainer();
		new Sidebar(container, sketch);

		entities.forEach((entity, i) => {
			sketch.selectEntity(entity.id, entity.type, false);
			const html = container.innerHTML;
			assert.ok(html.indexOf('Center:') > html.lastIndexOf('data-dim-row'), `${entity.type} center follows its sizes`);
			const chip = container
				.querySelectorAll('.constraint-entity-chip')
				.find(el => el.getAttribute('data-entity-id') === centers[i]);
			assert.ok(chip, `${entity.type} should link its center`);
			chip.click();
			assert.deepEqual([...sketch.selection.pointIds], [centers[i]]);
			assert.equal(sketch.isEntitySelected(entity.id, entity.type), false);
			assert.ok(container.innerHTML.includes('insp-pt-x'));
		});
	});

	it('links a line to its start and end points', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 50, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);
		const container = createSidebarContainer();
		new Sidebar(container, sketch);

		for (const [i, point] of [p1, p2].entries()) {
			sketch.selectEntity(line.id, 'line', false);
			const html = container.innerHTML;
			assert.ok(html.lastIndexOf('data-dim-row') < html.indexOf('Start:'));
			assert.ok(html.indexOf('Start:') < html.indexOf('End:'));
			const chips = container.querySelectorAll('.constraint-entity-chip');
			assert.deepEqual(
				chips.map(el => el.getAttribute('data-entity-id')),
				[p1.id, p2.id]
			);
			chips[i].click();
			assert.deepEqual([...sketch.selection.pointIds], [point.id]);
			assert.equal(sketch.selection.lineIds.size, 0);
		}
	});

	it('names an origin center without a link', () => {
		const sketch = new SketchDocument();
		const circle = sketch.addCircle('origin', 10);
		const container = createSidebarContainer();
		new Sidebar(container, sketch);

		sketch.selectEntity(circle.id, 'circle', false);
		assert.ok(container.innerHTML.includes('<strong>Origin</strong>'));
		assert.equal(container.querySelectorAll('.constraint-entity-chip').length, 0);
	});
});
