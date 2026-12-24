import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SketchDocument } from '../src/model/sketch';
import { HighlightManager } from '../src/canvas/highlightManager';
import { BaseTool } from '../src/canvas/tools/base';
import type { ToolContext } from '../src/canvas/tools/types';
import type { HoverTarget } from '../src/canvas/tools/hoverTarget';
import { Vec2 } from '../src/math/vector';
import { ConstraintTool } from '../src/canvas/tools/constraints/constraint';
import { DimensionTool } from '../src/canvas/tools/constraints/dimension';
import { MirrorTool } from '../src/canvas/tools/modify/mirror';
import { CircularPatternTool } from '../src/canvas/tools/modify/circularPattern';
import { RectangularPatternTool } from '../src/canvas/tools/modify/rectangularPattern';
import { SelectTool } from '../src/canvas/tools/selection/select';

function createMockSvgElement(tagName = 'g', attrs: Record<string, string> = {}): any {
	const children: any[] = [];
	const attributes = new Map<string, string>(Object.entries(attrs));
	const classNames = new Set<string>((attrs.class || '').split(/\s+/).filter(Boolean));
	const styles: Record<string, string> = {};

	return {
		tagName: tagName.toUpperCase(),
		style: {
			setProperty: (prop: string, val: string) => {
				styles[prop] = val;
			},
			removeProperty: (prop: string) => {
				delete styles[prop];
			},
			getPropertyValue: (prop: string) => styles[prop] || '',
		},
		attributes,
		classList: {
			add: (cls: string) => classNames.add(cls),
			remove: (...classes: string[]) => {
				for (const cls of classes) classNames.delete(cls);
			},
			contains: (cls: string) => classNames.has(cls),
		},
		getAttribute: (name: string) =>
			name === 'class' ? Array.from(classNames).join(' ') : (attributes.get(name) ?? null),
		setAttribute: (name: string, val: string) => {
			attributes.set(name, String(val));
		},
		appendChild: (child: any) => {
			children.push(child);
			return child;
		},
		querySelectorAll: (sel: string) => {
			const res: any[] = [];
			function collect(node: any) {
				for (const c of node.children) {
					const classes = sel.split(', ').filter(part => part.startsWith('.'));
					if (classes.some(cls => c.classList.contains(cls.slice(1)))) res.push(c);
					if (sel === '[data-id]' && c.getAttribute('data-id')) res.push(c);
					if (sel.startsWith('[data-id="')) {
						const match = sel.match(/\[data-id="([^"]+)"\]/);
						if (match && c.getAttribute('data-id') === match[1]) {
							res.push(c);
						}
					}
					collect(c);
				}
			}
			collect({ children });
			return res;
		},
		children,
	};
}

function createMockContext(
	sketch: SketchDocument,
	svgRoot: any,
	rendererExtras: Record<string, any> = {}
): ToolContext {
	const viewport = {
		zoom: 1,
		panX: 0,
		panY: 0,
		screenToWorld: (p: { x: number; y: number }) => new Vec2(p.x, p.y),
		worldToScreen: (p: { x: number; y: number }) => new Vec2(p.x, p.y),
	} as any;

	const ctx: any = {
		sketch,
		viewport,
		renderer: {
			clearPreviews: () => {},
			rectangularGizmoHandles: new Map(),
			patternCheckboxPositions: new Map(),
			...rendererExtras,
		},
		svg: svgRoot as any,
		isConstructionMode: false,
		lineType: 'solid',
		requestRender: () => {},
		setCursor: () => {},
		showToast: () => {},
		findPointNear: (screen: Vec2, radius = 14) => {
			for (const pt of sketch.points.values()) {
				const dir = new Vec2().subVectors(pt, screen);
				if (Math.hypot(dir.x, dir.y) <= radius) return pt;
			}
			return null;
		},
		findLineNear: (screen: Vec2, threshold = 18) => {
			for (const l of sketch.lines.values()) {
				const d = l.distanceTo(screen, sketch, viewport, threshold);
				if (d !== null && d <= threshold) return l;
			}
			return null;
		},
		findCircleNear: (screen: Vec2, threshold = 18) => {
			for (const c of sketch.circles.values()) {
				const d = c.distanceTo(screen, sketch, viewport, threshold);
				if (d !== null && d <= threshold) return c;
			}
			return null;
		},
		findArcNear: () => null,
		findSplineNear: () => null,
	};
	return ctx;
}

class TestCustomTool extends BaseTool {
	readonly id = 'select' as const;
	enabled = true;
	customClass = 'custom-hover';
	customColor: string | null = null;
	rejectedId: string | null = null;

	override isHighlightEnabled(): boolean {
		return this.enabled;
	}

	override getHighlightClass(_target: HoverTarget): string {
		return this.customClass;
	}

	override getHighlightColor(_target: HoverTarget): string | null {
		return this.customColor;
	}

	override canHighlight(target: HoverTarget): boolean {
		if (this.rejectedId && target.id === this.rejectedId) return false;
		return true;
	}
}

describe('HighlightManager centralized highlighting', () => {
	it('highlights both primitives of a badge across redraws and clears them on target change', () => {
		const sketch = new SketchDocument();
		const center = sketch.addPoint({ x: 50, y: 50 });
		const circle = sketch.addCircle(center.id, 20);
		const point = sketch.addPoint({ x: 70, y: 50 });
		const constraint = sketch.addPointOnCircleConstraint(point.id, circle.id)!;
		const root = createMockSvgElement('svg');
		const draw = () => {
			root.children.length = 0;
			const badge = root.appendChild(
				createMockSvgElement('g', {
					'data-id': constraint.id,
					'data-type': 'constraint',
					class: 'constraint-badge',
				})
			);
			badge.closest = () => badge;
			const nodes = [point, circle, center].map(item =>
				root.appendChild(createMockSvgElement('g', { 'data-id': item.id }))
			);
			return { badge, highlights: () => nodes.map(node => node.classList.contains('select-hover')) };
		};
		const ctx = createMockContext(sketch, root);
		const manager = new HighlightManager(root, () => ctx);
		const tool = new SelectTool();
		const first = draw();
		const target = manager.update(tool, new Vec2(70, 64), first.badge);
		assert.deepEqual(target, { type: 'constraint', id: constraint.id });
		assert.deepEqual(first.highlights(), [true, true, false]);
		assert.equal(sketch.getSelectedPrimitives().length, 0);
		assert.equal(sketch.selection.constraintIds.size, 0);

		const second = draw();
		manager.refresh(tool);
		assert.deepEqual(second.highlights(), [true, true, false]);
		manager.update(tool, new Vec2(50, 50));
		assert.deepEqual(second.highlights(), [false, false, true]);
		manager.update(tool, new Vec2(70, 64), second.badge);
		manager.clearCanvasHover();
		assert.deepEqual(second.highlights(), [false, false, false]);
	});

	it('highlights the primitives of a hovered measurement', () => {
		const sketch = new SketchDocument();
		const center = sketch.addPoint({ x: 50, y: 50 });
		const circle = sketch.addCircle(center.id, 20);
		const other = sketch.addPoint({ x: 200, y: 50 });
		const radius = sketch.addRadiusConstraint(circle.id, 20)!;
		const root = createMockSvgElement('svg');
		const append = (id: string, cls: string, type = '') =>
			root.appendChild(createMockSvgElement('g', { 'data-id': id, 'data-type': type, class: cls }));
		const dimension = append(radius.id, 'dimension-item', 'constraint');
		dimension.closest = () => dimension;
		const circleEl = append(circle.id, 'sketch-entity');
		const otherEl = append(other.id, 'sketch-point');
		const ctx = createMockContext(sketch, root);
		const manager = new HighlightManager(root, () => ctx);
		const highlighted = () => [dimension, circleEl, otherEl].map(el => el.classList.contains('select-hover'));
		assert.deepEqual(manager.update(new SelectTool(), new Vec2(120, 120), dimension), {
			type: 'constraint',
			id: radius.id,
		});
		assert.deepEqual(highlighted(), [true, true, false]);
		manager.clearCanvasHover();
		assert.deepEqual(highlighted(), [false, false, false]);
	});

	it('highlights only the values of measurements related to the hovered primitive', () => {
		const sketch = new SketchDocument();
		const circle = sketch.addCircle(sketch.addPoint({ x: 50, y: 50 }).id, 20);
		const radius = sketch.addRadiusConstraint(circle.id, 20)!;
		const root = createMockSvgElement('svg');
		const append = (id: string) =>
			root.appendChild(createMockSvgElement('g', { 'data-id': id, class: 'dimension-item' }));
		const related = append(radius.id);
		const hidden = append(radius.id);
		hidden.style.display = 'none';
		const unrelated = append('unrelated');
		const ctx = createMockContext(sketch, root);
		const manager = new HighlightManager(root, () => ctx);
		const tool = new SelectTool();
		const linked = () => [related, hidden, unrelated].map(el => el.classList.contains('linked-hover'));
		assert.deepEqual(manager.update(tool, new Vec2(70, 50)), { type: 'circle', id: circle.id });
		assert.deepEqual(linked(), [true, false, false]);
		assert.equal(related.classList.contains('select-hover'), false);
		manager.refresh(tool);
		assert.deepEqual(linked(), [true, false, false]);
		manager.clearCanvasHover();
		assert.deepEqual(linked(), [false, false, false]);
	});

	it('highlights all visible badges of the hovered line without highlighting the other linked line', () => {
		const sketch = new SketchDocument();
		const lineAt = (y: number) => {
			const a = sketch.addPoint({ x: 0, y });
			const b = sketch.addPoint({ x: 100, y });
			return sketch.addLine(a.id, b.id);
		};
		const first = lineAt(20);
		const second = lineAt(80);
		const horizontal = sketch.addHorizontalConstraint(first.p1Id, first.p2Id)!;
		const parallel = sketch.addParallelConstraint(first.id, second.id)!;
		const root = createMockSvgElement('svg');
		const append = (id: string, cls = 'constraint-badge') =>
			root.appendChild(createMockSvgElement('g', { 'data-id': id, class: cls }));
		const otherLine = append(second.id, 'sketch-entity');
		const hidden = append(horizontal.id);
		hidden.style.display = 'none';
		const nodes = [
			append(horizontal.id),
			append(parallel.id),
			append(parallel.id),
			append('unrelated'),
			append(horizontal.id, 'dimension-item'),
			hidden,
			otherLine,
		];
		const highlighted = () => nodes.map(node => node.classList.contains('select-hover'));
		const ctx = createMockContext(sketch, root);
		const manager = new HighlightManager(root, () => ctx);
		const tool = new SelectTool();
		assert.deepEqual(manager.update(tool, new Vec2(50, 20)), { type: 'line', id: first.id });
		assert.deepEqual(highlighted(), [true, true, true, false, false, false, false]);
		nodes[0] = append(horizontal.id);
		manager.refresh(tool);
		assert.equal(nodes[0].classList.contains('select-hover'), true);
		manager.update(tool, new Vec2(50, 80));
		assert.deepEqual(highlighted(), [false, true, true, false, false, false, true]);
		manager.clearCanvasHover();
		assert.ok(highlighted().every(value => !value));
		assert.equal(sketch.selection.constraintIds.size, 0);
		assert.equal(sketch.selection.lineIds.size, 0);
	});

	it('does not highlight when tool has isHighlightEnabled() = false', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const lineG = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(lineG);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const tool = new TestCustomTool();
		tool.enabled = false;

		const target = manager.update(tool, new Vec2(50, 0));
		assert.strictEqual(target, null);
		assert.strictEqual(manager.getHoveredId(), null);
		assert.strictEqual(lineG.classList.contains('custom-hover'), false);
	});

	it('respects canHighlight() predicate to reject disallowed targets', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const lineG = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(lineG);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const tool = new TestCustomTool();
		tool.rejectedId = line.id;

		const target = manager.update(tool, new Vec2(50, 0));
		assert.strictEqual(target, null);
		assert.strictEqual(manager.getHoveredId(), null);
		assert.strictEqual(lineG.classList.contains('custom-hover'), false);
	});

	it('applies custom class and custom color styling when tool provides them', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const lineG = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(lineG);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const tool = new TestCustomTool();
		tool.customClass = 'danger-hover';
		tool.customColor = '#ef4444';

		const target = manager.update(tool, new Vec2(50, 0));
		assert.ok(target);
		assert.strictEqual(target.id, line.id);
		assert.strictEqual(lineG.classList.contains('danger-hover'), true);
		assert.strictEqual(lineG.style.getPropertyValue('--custom-hover-color'), '#ef4444');

		// Clear highlight
		manager.clear();
		assert.strictEqual(lineG.classList.contains('danger-hover'), false);
		assert.strictEqual(lineG.style.getPropertyValue('--custom-hover-color'), '');
	});

	it('refreshes highlight after DOM re-render without losing hover state', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const lineG1 = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(lineG1);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const tool = new TestCustomTool();

		manager.update(tool, new Vec2(50, 0));
		assert.strictEqual(lineG1.classList.contains('custom-hover'), true);

		// Simulate SVG re-render (children wiped and replaced with new DOM elements)
		svgRoot.children.length = 0;
		const lineG2 = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(lineG2);

		assert.strictEqual(lineG2.classList.contains('custom-hover'), false);

		// Refresh should re-apply hover class to new DOM elements!
		manager.refresh(tool);
		assert.strictEqual(lineG2.classList.contains('custom-hover'), true);
	});

	it('clears hover state during refresh if entity was deleted from sketch', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const lineG = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(lineG);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const tool = new TestCustomTool();

		manager.update(tool, new Vec2(50, 0));
		assert.strictEqual(manager.getHoveredId(), line.id);

		// Delete entity from sketch
		sketch.removeEntity(line.id);

		manager.refresh(tool);
		assert.strictEqual(manager.getHoveredId(), null);
	});

	it('does not keep origin or axes highlighted when switching to Select', () => {
		const sketch = new SketchDocument();
		const svgRoot = createMockSvgElement('svg');
		const origin = createMockSvgElement('g', { 'data-id': 'origin' });
		const axisX = createMockSvgElement('g', { 'data-id': 'axis_x' });
		svgRoot.appendChild(origin);
		svgRoot.appendChild(axisX);
		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const permissiveTool = new TestCustomTool();
		const selectTool = new SelectTool();

		assert.equal(manager.update(permissiveTool, new Vec2(0, 0))?.id, 'origin');
		manager.refresh(selectTool);
		assert.equal(origin.classList.contains('custom-hover'), false);
		assert.equal(manager.getHoveredId(), null);

		assert.equal(manager.update(permissiveTool, new Vec2(50, 0))?.id, 'axis_x');
		manager.refresh(selectTool);
		assert.equal(axisX.classList.contains('custom-hover'), false);
		assert.equal(manager.getHoveredId(), null);
		assert.equal(manager.update(selectTool, new Vec2(50, 0)), null);
	});
});

describe('Constraint and Transform tools hovering', () => {
	it('ConstraintTool: highlights only compatible entities for the active constraint', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);
		const center = sketch.addPoint({ x: 200, y: 200 });
		const circle = sketch.addCircle(center.id, 30);

		const svgRoot = createMockSvgElement('svg');
		const p1El = createMockSvgElement('g', { 'data-id': p1.id });
		const lineEl = createMockSvgElement('g', { 'data-id': line.id });
		const circleEl = createMockSvgElement('g', { 'data-id': circle.id });
		svgRoot.appendChild(p1El);
		svgRoot.appendChild(lineEl);
		svgRoot.appendChild(circleEl);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);

		// Fixed constraint: only points
		const fixedTool = new ConstraintTool('fixed');
		fixedTool.activate(ctx);
		// Over point -> highlight
		let target = manager.update(fixedTool, new Vec2(0, 0));
		assert.strictEqual(target?.id, p1.id);
		// Over line -> rejected
		target = manager.update(fixedTool, new Vec2(50, 0));
		assert.strictEqual(target, null);

		// Parallel constraint: only lines
		const parallelTool = new ConstraintTool('parallel');
		parallelTool.activate(ctx);
		// Over point -> rejected
		target = manager.update(parallelTool, new Vec2(0, 0));
		assert.strictEqual(target, null);
		// Over line -> highlight
		target = manager.update(parallelTool, new Vec2(50, 0));
		assert.strictEqual(target?.id, line.id);

		// Concentric constraint: circles/arcs
		const concentricTool = new ConstraintTool('concentric');
		concentricTool.activate(ctx);
		// Over line -> rejected
		target = manager.update(concentricTool, new Vec2(50, 0));
		assert.strictEqual(target, null);
		// Over circle perimeter -> highlight (circle center is 200, 200, radius 30 -> (230, 200))
		target = manager.update(concentricTool, new Vec2(230, 200));
		assert.strictEqual(target?.id, circle.id);
	});

	it('DimensionTool: highlights in step 0 and 1, disabled in step 2', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line1 = sketch.addLine(p1.id, p2.id);
		const p3 = sketch.addPoint({ x: 0, y: 50 });
		const p4 = sketch.addPoint({ x: 100, y: 50 });
		const line2 = sketch.addLine(p3.id, p4.id);

		const svgRoot = createMockSvgElement('svg');
		const line1El = createMockSvgElement('g', { 'data-id': line1.id });
		const line2El = createMockSvgElement('g', { 'data-id': line2.id });
		svgRoot.appendChild(line1El);
		svgRoot.appendChild(line2El);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const dimTool = new DimensionTool();
		dimTool.activate(ctx);

		// Step 0: can highlight line1
		let target = manager.update(dimTool, new Vec2(50, 0));
		assert.strictEqual(target?.id, line1.id);

		// Switch to step 1 with line1 selected
		dimTool.state = { step: 1, line1Id: line1.id, line2Id: null, point1Id: null, point2Id: null };
		// Hovering line1 again -> rejected (already selected as first entity)
		target = manager.update(dimTool, new Vec2(50, 0));
		assert.strictEqual(target, null);
		// Hovering line2 -> allowed
		target = manager.update(dimTool, new Vec2(50, 50));
		assert.strictEqual(target?.id, line2.id);

		// Step 2: dimension placement phase -> highlighting disabled
		dimTool.state = { step: 2, line1Id: line1.id, line2Id: line2.id, point1Id: null, point2Id: null };
		target = manager.update(dimTool, new Vec2(50, 50));
		assert.strictEqual(target, null);
	});

	it('MirrorTool: highlights all primitives in objects phase, only lines in mirror_line phase', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const p1El = createMockSvgElement('g', { 'data-id': p1.id });
		const lineEl = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(p1El);
		svgRoot.appendChild(lineEl);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const mirrorTool = new MirrorTool();
		mirrorTool.activate(ctx);

		// Phase: 'objects' -> both points and lines are highlightable
		mirrorTool.setPhase('objects');
		let target = manager.update(mirrorTool, new Vec2(0, 0));
		assert.strictEqual(target?.id, p1.id);
		target = manager.update(mirrorTool, new Vec2(50, 0));
		assert.strictEqual(target?.id, line.id);

		// Phase: 'mirror_line' -> points rejected, only lines highlightable
		mirrorTool.setPhase('mirror_line');
		target = manager.update(mirrorTool, new Vec2(0, 0));
		assert.strictEqual(target, null);
		target = manager.update(mirrorTool, new Vec2(50, 0));
		assert.strictEqual(target?.id, line.id);
	});

	it('MirrorTool: highlights built-in axes in mirror_line phase, not in objects phase', () => {
		const sketch = new SketchDocument();
		const svgRoot = createMockSvgElement('svg');
		const axisX = createMockSvgElement('g', { 'data-id': 'axis_x', 'data-type': 'line' });
		const axisY = createMockSvgElement('g', { 'data-id': 'axis_y', 'data-type': 'line' });
		const originEl = createMockSvgElement('g', { 'data-id': 'origin', 'data-type': 'point' });
		svgRoot.appendChild(axisX);
		svgRoot.appendChild(axisY);
		svgRoot.appendChild(originEl);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const mirrorTool = new MirrorTool();
		mirrorTool.activate(ctx);

		// Phase: 'objects' -> axes and origin are not highlightable
		mirrorTool.setPhase('objects');
		assert.strictEqual(manager.update(mirrorTool, new Vec2(50, 0)), null);
		assert.strictEqual(manager.update(mirrorTool, new Vec2(0, 50)), null);
		assert.strictEqual(manager.update(mirrorTool, new Vec2(0, 0)), null);

		// Phase: 'mirror_line' -> X-axis and Y-axis are highlightable, origin is still rejected
		mirrorTool.setPhase('mirror_line');
		assert.strictEqual(manager.update(mirrorTool, new Vec2(50, 0))?.id, 'axis_x');
		assert.ok(axisX.classList.contains('select-hover'));
		assert.strictEqual(manager.update(mirrorTool, new Vec2(0, 50))?.id, 'axis_y');
		assert.ok(axisY.classList.contains('select-hover'));
		assert.strictEqual(mirrorTool.canHighlight({ type: 'point', id: 'origin' }), false);
		assert.notStrictEqual(manager.update(mirrorTool, new Vec2(0, 0), originEl)?.id, 'origin');
	});

	it('CircularPatternTool: highlights primitives in objects phase, only points in center_point phase, disables over checkboxes', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const p1El = createMockSvgElement('g', { 'data-id': p1.id });
		const lineEl = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(p1El);
		svgRoot.appendChild(lineEl);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const circTool = new CircularPatternTool();
		circTool.activate(ctx);

		// Phase: 'objects' -> point and line highlightable
		circTool.setPhase('objects');
		let target = manager.update(circTool, new Vec2(0, 0));
		assert.strictEqual(target?.id, p1.id);
		target = manager.update(circTool, new Vec2(50, 0));
		assert.strictEqual(target?.id, line.id);

		// Phase: 'center_point' -> only point highlightable
		circTool.setPhase('center_point');
		target = manager.update(circTool, new Vec2(50, 0));
		assert.strictEqual(target, null);
		target = manager.update(circTool, new Vec2(0, 0));
		assert.strictEqual(target?.id, p1.id);

		// Suppression checkbox hover: disables highlighting
		circTool.state!.suppression = true;
		(ctx.renderer as any).patternCheckboxPositions.set('test_copy', {
			constraintId: null,
			x: 0,
			y: 0,
			copyIndex: 1,
		});
		target = manager.update(circTool, new Vec2(0, 0));
		assert.strictEqual(target, null);
	});

	it('RectangularPatternTool: highlights primitives in objects phase, only lines in direction phases, disables over handles and dragging', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const p1El = createMockSvgElement('g', { 'data-id': p1.id });
		const lineEl = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(p1El);
		svgRoot.appendChild(lineEl);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const rectTool = new RectangularPatternTool();
		rectTool.activate(ctx);

		// Phase: 'objects' -> point and line highlightable
		rectTool.setPhase('objects');
		let target = manager.update(rectTool, new Vec2(0, 0));
		assert.strictEqual(target?.id, p1.id);
		target = manager.update(rectTool, new Vec2(50, 0));
		assert.strictEqual(target?.id, line.id);

		// Phase: 'direction1' -> only line highlightable
		rectTool.setPhase('direction1');
		target = manager.update(rectTool, new Vec2(0, 0));
		assert.strictEqual(target, null);
		target = manager.update(rectTool, new Vec2(50, 0));
		assert.strictEqual(target?.id, line.id);

		// Over gizmo handle -> disables highlighting
		(ctx.renderer as any).rectangularGizmoHandles.set('handle1', {
			constraintId: null,
			axis: 1,
			x: 50,
			y: 0,
		});
		target = manager.update(rectTool, new Vec2(50, 0));
		assert.strictEqual(target, null);

		// Dragging gizmo -> disables highlighting
		(ctx.renderer as any).rectangularGizmoHandles.clear();
		(rectTool as any).gizmoDragState = {
			axis: 1,
			startMouseWorld: new Vec2(0, 0),
			centroidWorld: new Vec2(0, 0),
			u: new Vec2(1, 0),
			startDistance: 10,
		};
		target = manager.update(rectTool, new Vec2(50, 0));
		assert.strictEqual(target, null);
	});

	it('supports external sidebar hover highlight preserved across clearCanvasHover and refresh', () => {
		const sketch = new SketchDocument();
		const p1 = sketch.addPoint({ x: 0, y: 0 });
		const p2 = sketch.addPoint({ x: 100, y: 0 });
		const line = sketch.addLine(p1.id, p2.id);

		const svgRoot = createMockSvgElement('svg');
		const lineG = createMockSvgElement('g', { 'data-id': line.id });
		svgRoot.appendChild(lineG);

		const ctx = createMockContext(sketch, svgRoot);
		const manager = new HighlightManager(svgRoot, () => ctx);
		const disabledTool = new TestCustomTool();
		disabledTool.enabled = false;

		manager.setExternalTarget({ id: line.id, type: 'line' });
		assert.strictEqual(lineG.classList.contains('select-hover'), true);

		// Canvas hover clearing does not wipe active sidebar hover
		manager.clearCanvasHover();
		assert.strictEqual(lineG.classList.contains('select-hover'), true);

		// Refresh preserves external highlight even when active tool disables canvas hover
		lineG.classList.remove('select-hover');
		manager.refresh(disabledTool);
		assert.strictEqual(lineG.classList.contains('select-hover'), true);

		// Moving onto canvas clears external target
		manager.update(disabledTool, new Vec2(50, 0));
		assert.strictEqual(lineG.classList.contains('select-hover'), false);

		// Setting null explicitly clears highlight
		manager.setExternalTarget({ id: line.id, type: 'line' });
		assert.strictEqual(lineG.classList.contains('select-hover'), true);
		manager.setExternalTarget(null);
		assert.strictEqual(lineG.classList.contains('select-hover'), false);
	});
});
