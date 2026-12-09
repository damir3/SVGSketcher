import { getGeometryKernel, setGeometryKernel } from '../src/kernel';
import assert from 'node:assert/strict';
import { assertSameCubicGeometry } from './helpers/offsetGeometry';
import {
	mixedOffsetScene,
	offsetContourGroups,
	openSplineLoopScene,
	roundedOffsetScene,
} from './helpers/mixedOffsetScene';
import { collapseKinds, collapseOffsetScene } from './helpers/collapseOffsetScene';
import { findCurveRegions } from '../src/math/regions';
import { getAllGeoCurves } from '../src/math/intersection';
import { computeNaturalFitHandles, fitPointsToBezier } from '../src/math/spline';
import { resizeOffsetSpline } from '../src/math/offsetSpline';
import { Vec2 } from '../src/math/vector';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';
import type { SVGRenderer as Renderer } from '../src/canvas/renderer';
import { Viewport } from '../src/canvas/viewport';
import { OFFSET_PREVIEW_ATTRS } from '../src/canvas/styles';
import { SketchDocument } from '../src/model/sketch';
import { OffsetConstraint } from '../src/solver/constraints/offset';
import {
	calculateOffsetGeometry,
	commitOffsetToSketch,
	toggleOrExtendChain,
	type OffsetChain,
	type OffsetDirection,
	type OffsetGeometryResult,
} from '../src/math/offset';
register('./helpers/rawSvgLoader.mjs', import.meta.url);
const { SVGRenderer } = await import('../src/canvas/renderer');
class SvgElement {
	attributes = new Map<string, string>();
	children: SvgElement[] = [];
	parent: SvgElement | null = null;
	style = {};
	classList = { add: (name: string) => this.setAttribute('class', `${this.getAttribute('class') ?? ''} ${name}`) };
	setAttribute(name: string, value: string) {
		this.attributes.set(name, String(value));
	}
	getAttribute(name: string) {
		return this.attributes.get(name) ?? null;
	}
	set innerHTML(_value: string) {
		this.children = [];
	}
	appendChild(child: SvgElement) {
		if (child.parent) child.parent.children = child.parent.children.filter(c => c !== child);
		child.parent = this;
		this.children.push(child);
	}
}
const fixture = JSON.parse(readFileSync(new URL('./fixtures/kernelOffset.json', import.meta.url), 'utf8')) as {
	scenes: { name: string; snapshot: ReturnType<SketchDocument['takeSnapshot']>; chain: OffsetChain }[];
};
function signature(el: SvgElement) {
	return el.getAttribute('d') !== null
		? ['path', el.getAttribute('d')!.replace(/[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?/gi, value => String(Number(value)))]
		: el.getAttribute('r') !== null
			? ['circle', ...['cx', 'cy', 'r'].map(k => Number(el.getAttribute(k)))]
			: ['line', ...['x1', 'y1', 'x2', 'y2'].map(k => Number(el.getAttribute(k)))];
}
function render(
	sketch: SketchDocument,
	chain?: OffsetChain,
	result?: OffsetGeometryResult,
	direction: OffsetDirection = 'one_side',
	flip = false
) {
	const geometry = new SvgElement(),
		preview = new SvgElement(),
		previous = globalThis.document,
		viewport = new Viewport(800, 600);
	viewport.zoom = 2;
	viewport.panX = 350;
	viewport.panY = 290;
	const renderer: Renderer = Object.assign(Object.create(SVGRenderer.prototype), {
		geometryGroup: geometry,
		pointGroup: new SvgElement(),
		offsetGroup: preview,
		offsetGizmoHandles: [],
	});
	try {
		(globalThis as any).document = { createElementNS: () => new SvgElement() };
		renderer['renderGeometry'](sketch, viewport);
		if (chain && result)
			renderer.renderOffsetPreviews(sketch, viewport, {
				chain,
				geomResult: result,
				direction,
				dist1: 3,
				dist2: 5,
				flip,
			});
	} finally {
		globalThis.document = previous;
	}
	return {
		previews: preview.children
			.filter(el => Object.entries(OFFSET_PREVIEW_ATTRS).every(([k, v]) => el.getAttribute(k) === String(v)))
			.map(signature),
		entity(id: string) {
			const group = geometry.children.find(el => el.getAttribute('data-id') === id);
			assert.ok(group);
			const visible = group.children.find(el => el.getAttribute('class')?.includes('entity-visible'));
			assert.ok(visible);
			return signature(visible);
		},
	};
}
function assertAppliedOffset(
	sketch: SketchDocument,
	ids: string[],
	chain: OffsetChain,
	result: OffsetGeometryResult
): void {
	const actual = render(sketch),
		expected = render(sketch, chain, result).previews;
	assert.equal(ids.length, result.sides[0].primitives.length);
	for (let i = 0; i < ids.length; i++) {
		const prim = result.sides[0].primitives[i];
		if (prim.type === 'spline')
			assertSameCubicGeometry(
				sketch.splines.get(ids[i])!.toGeoCurve(sketch)!.bezierSegments!,
				fitPointsToBezier(prim.fitPoints!, prim.handles)
			);
		else assert.deepEqual(actual.entity(ids[i]), expected[i]);
	}
}
function canonical(s: ReturnType<SketchDocument['takeSnapshot']>) {
	return Object.fromEntries(
		Object.entries(s).map(([k, v]) => [
			k,
			Array.isArray(v) && v.every(p => typeof p.id === 'string') ? [...v].sort((a, b) => a.id.localeCompare(b.id)) : v,
		])
	);
}
function assertSnapshotNear(actual: unknown, expected: unknown, path = 'snapshot', tolerance = 1e-8): void {
	if (typeof actual === 'number' && typeof expected === 'number') {
		assert.ok(Math.abs(actual - expected) < tolerance, `${path}: ${actual} != ${expected}`);
	} else if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
		assert.deepEqual(Object.keys(actual), Object.keys(expected), path);
		for (const key of Object.keys(expected))
			assertSnapshotNear(actual[key], expected[key], `${path}.${key}`, tolerance);
	} else assert.deepEqual(actual, expected, path);
}
for (const name of [
	'line',
	'polyline',
	'rectangle ccw',
	'rectangle cw',
	'circle',
	'arc',
	'fit spline',
	'control spline',
	'closed fit spline',
	'ellipse',
	'line arc',
	'arc line',
	'spline line',
	'arc spline',
	'spline arc',
	'spline spline',
	'line spline loop',
])
	for (const direction of ['one_side', 'two_sides', 'symmetric'] as const)
		for (const flip of [false, true])
			test(`offset preview, commit and history: ${name}, ${direction}, flip=${flip}`, () => {
				const scene = fixture.scenes.find(s => s.name === name)!,
					sketch = new SketchDocument();
				sketch.restoreSnapshot(scene.snapshot);
				sketch.clearHistory();
				const before = sketch.takeSnapshot(),
					geometry = calculateOffsetGeometry(sketch, scene.chain, direction, 3, 5, flip);
				assert.ok(geometry.isValid);
				const preview = render(sketch, scene.chain, geometry, direction, flip).previews;
				assert.equal(
					preview.length,
					geometry.sides.reduce((n, s) => n + s.primitives.length, 0)
				);
				assert.deepEqual(sketch.takeSnapshot(), before);
				const created = sketch.withDeferredSolve(() =>
					commitOffsetToSketch(sketch, scene.chain, geometry, direction, 3, 5, flip, {
						dist1: '3',
						dist2: '5',
					})
				);
				assert.ok(created);
				const actual = render(sketch);
				assert.deepEqual(
					created.createdIds.map(id => actual.entity(id)),
					preview,
					'applied curves differ from the SVG preview'
				);
				for (const p of before.points)
					assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-7, 'source geometry moved');
				assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
				const after = sketch.takeSnapshot();
				assert.equal(sketch.undo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
				assert.equal(sketch.canUndo(), false);
				assert.equal(sketch.redo(), true);
				for (const p of after.points)
					assert.ok(
						sketch.points.get(p.id)!.distanceTo(p) < 1e-5,
						`redo moved ${p.id} by ${sketch.points.get(p.id)!.distanceTo(p)}`
					);
				const restored = render(sketch);
				assert.deepEqual(
					created.createdIds.map(id => restored.entity(id)),
					preview
				);
			});

for (const name of ['polyline', 'circle', 'arc', 'fit spline'])
	test(`editing each offset distance preserves its side: ${name}`, () => {
		const scene = fixture.scenes.find(s => s.name === name)!,
			sketch = new SketchDocument();
		sketch.restoreSnapshot(scene.snapshot);
		const geometry = calculateOffsetGeometry(sketch, scene.chain, 'two_sides', 3, 5, true);
		const created = sketch.withDeferredSolve(() =>
			commitOffsetToSketch(sketch, scene.chain, geometry, 'two_sides', 3, 5, true)
		);
		assert.ok(created);
		const count = geometry.sides[0].primitives.length;
		for (const index of [0, 1]) {
			const ids = created.createdIds.slice(index * count, (index + 1) * count),
				other = created.createdIds.filter(id => !ids.includes(id)),
				before = render(sketch);
			const otherBefore = other.map(id => before.entity(id));
			const c = sketch.constraints.get(created.constraintIds[index]);
			assert.ok(c instanceof OffsetConstraint);
			const target = index === 0 ? 4 : 6;
			assert.equal(sketch.applyConstraintValueDirectly(c, target), true);
			sketch.solve();
			const expected = calculateOffsetGeometry(sketch, scene.chain, 'one_side', target, 0, !!c.flip);
			const expectedPaths = render(sketch, scene.chain, expected, 'one_side', !!c.flip).previews,
				actual = render(sketch);
			assert.deepEqual(
				ids.map(id => actual.entity(id)),
				expectedPaths
			);
			assert.deepEqual(
				other.map(id => actual.entity(id)),
				otherBefore,
				'editing one distance moved the opposite offset'
			);
			assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
		}
	});

// User regression: a fit spline with tight shoulders and a straight closing edge.
// The old 17-point normal sampling produced inward loops even at distance 3.
const splineIssue = JSON.parse(
	readFileSync(new URL('./fixtures/spline-offset-issue.svg', import.meta.url), 'utf8').match(
		/<!\[CDATA\[([\s\S]*?)\]\]>/
	)![1]
);
const { toggleOrExtendChain } = await import('../src/math/offset');
const { evaluateBezier } = await import('../src/math/spline');
const { Vec2, projectPointOntoSegment } = await import('../src/math/vector');
function sampledSpline(sketch: SketchDocument, id: string, steps = 24) {
	return sketch.splines
		.get(id)!
		.toGeoCurve(sketch)!
		.bezierSegments!.flatMap((b, i) =>
			Array.from({ length: steps + (i === 0 ? 1 : 0) }, (_, j) => evaluateBezier(b, (j + (i === 0 ? 0 : 1)) / steps))
		);
}
function assertNoCrossings(points: InstanceType<typeof Vec2>[]) {
	for (let i = 0; i + 1 < points.length; i++) {
		const a = points[i],
			u = points[i + 1].clone().sub(a);
		for (let j = i + 2; j + 1 < points.length; j++) {
			const b = points[j],
				v = points[j + 1].clone().sub(b),
				delta = b.clone().sub(a),
				det = u.cross(v);
			if (Math.abs(det) < 1e-12) continue;
			const t = delta.cross(v) / det,
				s = delta.cross(u) / det;
			assert.ok(
				!(t > 1e-6 && t < 1 - 1e-6 && s > 1e-6 && s < 1 - 1e-6),
				`offset crosses itself at segments ${i} (${a.x}, ${a.y}) and ${j} (${b.x}, ${b.y})`
			);
		}
	}
}
function assertOffsetDistance(
	points: InstanceType<typeof Vec2>[],
	source: InstanceType<typeof Vec2>[],
	distance: number,
	tolerance = 0.15
) {
	for (const p of points) {
		let nearest = Infinity;
		for (let i = 0; i + 1 < source.length; i++)
			nearest = Math.min(nearest, projectPointOntoSegment(p, source[i], source[i + 1]).dist);
		assert.ok(Math.abs(nearest - distance) < tolerance, `offset distance ${nearest} differs from ${distance}`);
	}
}
function denseOffsetSource(sketch: SketchDocument, chain: OffsetChain): InstanceType<typeof Vec2>[] {
	const points = chain.items.flatMap(item => {
		const c = sketch.toGeoCurve(item.id)!;
		if (c.type === 'segment') return [Vec2.from(sketch.points.get(item.startPointId!)!)];
		if (c.type === 'spline') {
			const points = c.bezierSegments!.flatMap(b => Array.from({ length: 512 }, (_, i) => evaluateBezier(b, i / 512)));
			return item.reversed ? points.reverse() : points;
		}
		if (c.type !== 'arc' && c.type !== 'elliptical_arc') throw new Error('Unsupported test source');
		const center = Vec2.from(c.center);
		if (c.type === 'arc') {
			const start = center.angleToPoint(c.start),
				end = center.angleToPoint(c.end);
			let span = c.clockwise ? start - end : end - start;
			while (span < 0) span += 2 * Math.PI;
			const points = Array.from({ length: 1024 }, (_, i) =>
				Vec2.fromPolar(c.radius, start + ((c.clockwise ? -1 : 1) * span * i) / 1024).add(center)
			);
			return item.reversed ? points.reverse() : points;
		}
		const major = Vec2.from(c.majorAxisPoint).sub(center),
			a = major.length(),
			b = Vec2.from(c.minorAxisPoint).distanceTo(center),
			u = major.normalizeOrUnitX(),
			v = u.clone().perpendicular();
		const parameter = (p: { x: number; y: number }) => {
			const q = Vec2.from(p).sub(center);
			return Math.atan2(q.dot(v) / b, q.dot(u) / a);
		};
		const start = parameter(c.start);
		let span = c.clockwise ? start - parameter(c.end) : parameter(c.end) - start;
		while (span < 0) span += 2 * Math.PI;
		const points = Array.from({ length: 1024 }, (_, i) => {
			const t = start + ((c.clockwise ? -1 : 1) * span * i) / 1024;
			return center
				.clone()
				.addScaledVector(u, a * Math.cos(t))
				.addScaledVector(v, b * Math.sin(t));
		});
		return item.reversed ? points.reverse() : points;
	});
	return [...points, points[0]];
}
for (const start of ['single', 'Spline-2', 'Line-12'])
	for (const flip of [false, true])
		for (const distance of [3, 10])
			test(`tight spline offset has no loops: ${start}, flip=${flip}, d=${distance}`, () => {
				const sketch = new SketchDocument();
				sketch.restoreSnapshot(splineIssue.snapshot);
				sketch.clearHistory();
				const before = sketch.takeSnapshot(),
					source = sampledSpline(sketch, 'Spline-2', 160);
				const chain = toggleOrExtendChain(
					sketch,
					null,
					start === 'single' ? 'Spline-2' : start,
					start === 'Line-12' ? 'line' : 'spline',
					start !== 'single'
				)!;
				assert.equal(chain.isClosed, start !== 'single');
				const result = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 5, flip);
				assert.ok(result.isValid);
				const preview = render(sketch, chain, result, 'one_side', flip).previews;
				const created = sketch.withDeferredSolve(() =>
					commitOffsetToSketch(sketch, chain, result, 'one_side', distance, 5, flip)
				)!;
				assert.deepEqual(
					created.createdIds.map(id => render(sketch).entity(id)),
					preview
				);
				const spline = created.createdIds.find(id => sketch.splines.has(id))!;
				const points = sampledSpline(sketch, spline);
				if (chain.isClosed) points.push(points[0]);
				assertNoCrossings(points);
				// Outer miters extend beyond the endpoint normal by sqrt(2); use the open source for the accuracy check.
				if (start === 'single' || flip) {
					if (chain.isClosed) source.push(source[0]);
					assertOffsetDistance(sampledSpline(sketch, spline), source, distance);
				}
				for (const p of before.points) assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-7);
				assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
				assert.equal(sketch.undo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
				assert.equal(sketch.redo(), true);
				assert.deepEqual(
					created.createdIds.map(id => render(sketch).entity(id)),
					preview
				);
			});
for (const flip of [false, true])
	test(`tight spline offset dimensions resample the trimmed curve: flip=${flip}`, () => {
		const sketch = new SketchDocument();
		sketch.restoreSnapshot(splineIssue.snapshot);
		const chain = toggleOrExtendChain(sketch, null, 'Spline-2', 'spline', true)!;
		const result = calculateOffsetGeometry(sketch, chain, 'two_sides', 3, 5, flip);
		const created = sketch.withDeferredSolve(() =>
			commitOffsetToSketch(sketch, chain, result, 'two_sides', 3, 5, flip)
		)!;
		const before = sketch.takeSnapshot();
		for (let side = 0; side < 2; side++) {
			const c = sketch.constraints.get(created.constraintIds[side]) as OffsetConstraint;
			const pair = c.pairs.find(p => p.kind === 'spline')!;
			assert.equal(pair.kind, 'spline');
			const ids = [...sketch.splines.get(pair.offSplineId)!.pointIds];
			for (const distance of [10, 0.5, 3]) {
				assert.equal(sketch.applyConstraintValueDirectly(c, distance), true);
				sketch.solve();
				const expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, !!c.flip);
				assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
				const currentIds = sketch.splines.get(pair.offSplineId)!.pointIds;
				assert.deepEqual(
					currentIds.filter(id => ids.includes(id)),
					ids,
					'existing fit-point IDs changed'
				);

				const points = sampledSpline(sketch, pair.offSplineId);
				points.push(points[0]);
				assertNoCrossings(points);
				assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
			}
		}
		for (const p of splineIssue.snapshot.points) assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-7);
		assert.ok(before.points.length > splineIssue.snapshot.points.length);
	});

test('spline offsets saved with 17 points keep their IDs when the distance changes', () => {
	const sketch = new SketchDocument();
	sketch.restoreSnapshot(splineIssue.snapshot);
	const chain = toggleOrExtendChain(sketch, null, 'Spline-2', 'spline', true)!;
	const initial = calculateOffsetGeometry(sketch, chain, 'one_side', 3, 0, true);
	const splinePrim = initial.sides[0].primitives.find(p => p.type === 'spline')!;
	resizeOffsetSpline(splinePrim, 17, initial.sides[0].side * initial.sides[0].distance);
	const created = sketch.withDeferredSolve(() => commitOffsetToSketch(sketch, chain, initial, 'one_side', 3, 0, true))!;
	const splineId = created.createdIds.find(id => sketch.splines.has(id))!;
	const ids = [...sketch.splines.get(splineId)!.pointIds];
	assert.equal(ids.length, 17);
	const c = sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint;
	const previous = getGeometryKernel(),
		resize = previous.offset?.resizeSpline;
	let resizeCalls = 0;
	if (resize)
		setGeometryKernel({
			...previous,
			offset: {
				...previous.offset!,
				resizeSpline(...args) {
					resizeCalls++;
					return resize(...args);
				},
			},
		});
	try {
		sketch.beginTransaction();
		assert.equal(sketch.applyConstraintValueDirectly(c, 10), true);
		sketch.solve();
		sketch.commitTransaction(false);
		assert.deepEqual(sketch.splines.get(splineId)!.pointIds, ids);
		const points = sampledSpline(sketch, splineId);
		points.push(points[0]);
		assertNoCrossings(points);
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
		if (resize) assert.ok(resizeCalls > 0, 'document update did not use the native spline resizer');
		assert.equal(sketch.undo(), true);
		assert.deepEqual(sketch.splines.get(splineId)!.pointIds, ids);
		assert.equal((sketch.constraints.get(c.id) as OffsetConstraint).targetDistance, 3);
		assert.equal(sketch.redo(), true);
		assert.deepEqual(sketch.splines.get(splineId)!.pointIds, ids);
		assert.equal((sketch.constraints.get(c.id) as OffsetConstraint).targetDistance, 10);
	} finally {
		setGeometryKernel(previous);
	}
});

test('collapsed spline handles yield finite offset geometry', () => {
	const sketch = new SketchDocument();
	const a = sketch.addPoint({ x: 2, y: 3 }),
		b = sketch.addPoint({ x: 2, y: 3 });
	const spline = sketch.addFitSpline([a.id, b.id], undefined, false, undefined, false);
	const chain: OffsetChain = { items: [{ id: spline.id, type: 'spline' }], isClosed: false };
	for (const flip of [false, true])
		for (const distance of [0, 3]) {
			const result = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, flip);
			assert.ok(result.isValid);
			const points = result.sides[0].primitives[0].fitPoints!;
			assert.equal(points.length, 2);
			for (const p of points) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
		}
});

const junctionIssue = JSON.parse(
	readFileSync(new URL('./fixtures/offset-test.svg', import.meta.url), 'utf8').match(/<!\[CDATA\[([\s\S]*?)\]\]>/)![1]
);
function sampledOffsetBoundary(result: OffsetGeometryResult) {
	const vertices: InstanceType<typeof Vec2>[] = [];
	for (const prim of result.sides[0].primitives) {
		let points: InstanceType<typeof Vec2>[];
		if (prim.type === 'line') points = [prim.p1!, prim.p2!];
		else if (prim.type === 'arc') {
			assert.ok(Math.abs(prim.start!.distanceTo(prim.center!) - prim.radius!) < 1e-7, 'arc start is off its circle');
			assert.ok(Math.abs(prim.end!.distanceTo(prim.center!) - prim.radius!) < 1e-7, 'arc end is off its circle');
			const a = prim.center!.angleToPoint(prim.start!),
				b = prim.center!.angleToPoint(prim.end!);
			let sweep = prim.clockwise ? a - b : b - a;
			while (sweep < 0) sweep += 2 * Math.PI;
			points = Array.from({ length: 65 }, (_, j) =>
				Vec2.fromPolar(prim.radius!, a + ((prim.clockwise ? -1 : 1) * sweep * j) / 64).add(prim.center!)
			);
		} else {
			assert.equal(prim.type, 'spline');
			points = prim
				.fitPoints!.slice(1)
				.flatMap((p, i) =>
					Array.from({ length: 21 }, (_, j) =>
						evaluateBezier([prim.fitPoints![i], prim.handles![i].h2, prim.handles![i + 1].h1, p], j / 20)
					)
				);
		}
		if (vertices.length) assert.ok(vertices.at(-1)!.distanceTo(points[0]) < 1e-7, 'offset boundary has a gap');
		for (const p of points) if (!vertices.length || vertices.at(-1)!.distanceTo(p) > 1e-8) vertices.push(p);
	}
	assert.ok(vertices[0].distanceTo(vertices.at(-1)!) < 1e-7, 'closed offset has an open seam');
	return vertices;
}
for (const selected of ['Spline-1', 'Line-10', 'Spline-3'])
	for (const flip of [false, true])
		for (const distance of [3, 10])
			test(`mixed offset junctions remain on curves: ${selected}, flip=${flip}, d=${distance}`, () => {
				const sketch = new SketchDocument();
				sketch.restoreSnapshot(junctionIssue.snapshot);
				sketch.clearHistory();
				const before = sketch.takeSnapshot(),
					chain = toggleOrExtendChain(sketch, null, selected, selected === 'Line-10' ? 'line' : 'spline', true)!;
				assert.equal(chain.items.length, 9);
				assert.equal(chain.isClosed, true);
				const result = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, flip);
				assert.ok(result.isValid);
				assertNoCrossings(sampledOffsetBoundary(result));
				const preview = render(sketch, chain, result, 'one_side', flip).previews;
				const created = sketch.withDeferredSolve(() =>
					commitOffsetToSketch(sketch, chain, result, 'one_side', distance, 0, flip)
				)!;
				assert.deepEqual(
					created.createdIds.map(id => render(sketch).entity(id)),
					preview,
					'committed joins differ from preview'
				);
				for (const p of before.points)
					assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-6, 'source geometry moved');
				assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
				assert.equal(sketch.undo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
				assert.equal(sketch.redo(), true);
				assert.deepEqual(
					created.createdIds.map(id => render(sketch).entity(id)),
					preview
				);
				const constraint = sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint;
				for (const value of [distance === 10 ? 3 : 10, distance]) {
					assert.equal(sketch.applyConstraintValueDirectly(constraint, value), true);
					sketch.solve();
					const updated = calculateOffsetGeometry(sketch, chain, 'one_side', value, 0, flip);
					assertNoCrossings(sampledOffsetBoundary(updated));
					assertAppliedOffset(sketch, created.createdIds, chain, updated);
					assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
				}
			});

function offsetPairChild(pair: OffsetConstraint['pairs'][number]) {
	return pair.kind === 'line' ? pair.offLineId : pair.kind === 'circle' ? pair.offId : pair.offSplineId;
}
for (const selected of ['Line-1', 'Arc-2', 'Spline-3'])
	for (const flip of [false, true])
		test(`collapsed offset fillet is removed and restored: ${selected}, flip=${flip}`, () => {
			const sketch = new SketchDocument();
			sketch.restoreSnapshot(junctionIssue.snapshot);
			sketch.clearHistory();
			const chain = toggleOrExtendChain(
				sketch,
				null,
				selected,
				selected.startsWith('Line') ? 'line' : selected.startsWith('Arc') ? 'arc' : 'spline',
				true
			)!;
			const before = sketch.takeSnapshot();
			const geometry = calculateOffsetGeometry(sketch, chain, 'two_sides', 6.5, 15.5, flip);
			assert.ok(geometry.isValid);
			for (const side of geometry.sides) {
				assertNoCrossings(sampledOffsetBoundary({ ...geometry, sides: [side] }));
				if (side.side < 0 && side.distance === 15.5) {
					assert.equal(side.primitives.length, 8);
					assert.ok(!side.primitives.some(p => p.sourceId === 'Arc-2'));
				}
			}
			const preview = render(sketch, chain, geometry, 'two_sides', flip).previews;
			const created = sketch.withDeferredSolve(() =>
				commitOffsetToSketch(sketch, chain, geometry, 'two_sides', 6.5, 15.5, flip)
			)!;
			assert.deepEqual(
				created.createdIds.map(id => render(sketch).entity(id)),
				preview
			);
			assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
			const innerId = created.constraintIds.find(id => (sketch.constraints.get(id) as OffsetConstraint).flip)!;
			const outerId = created.constraintIds.find(id => id !== innerId)!;
			const outer = sketch.constraints.get(outerId) as OffsetConstraint;
			const outerChildren = outer.pairs.map(offsetPairChild);
			const outerRender = outerChildren.map(id => render(sketch).entity(id));
			const stableIds = new Map(
				(sketch.constraints.get(innerId) as OffsetConstraint).pairs.map(pair => [
					pair.kind === 'line' ? pair.origLineId : pair.kind === 'circle' ? pair.origId : pair.origSplineId,
					offsetPairChild(pair),
				])
			);
			for (const distance of (sketch.constraints.get(innerId) as OffsetConstraint).targetDistance > 10
				? [6.5, 15.5, 6.5, 15.5]
				: [15.5, 6.5, 15.5, 6.5]) {
				const old = sketch.takeSnapshot();
				assert.equal(sketch.updateDimensionalConstraint(innerId, distance), true);
				let c = sketch.constraints.get(innerId) as OffsetConstraint;
				assert.ok(c);
				const expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true);
				assertNoCrossings(sampledOffsetBoundary(expected));
				assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
				assert.deepEqual(
					outerChildren.map(id => render(sketch).entity(id)),
					outerRender,
					'the opposite offset side moved'
				);
				for (const p of before.points)
					assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-6, 'source geometry moved');
				for (const pair of c.pairs) {
					const source =
						pair.kind === 'line' ? pair.origLineId : pair.kind === 'circle' ? pair.origId : pair.origSplineId;
					if (source !== 'Arc-2' && stableIds.has(source)) assert.equal(offsetPairChild(pair), stableIds.get(source));
				}
				assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
				const after = sketch.takeSnapshot();
				assert.equal(sketch.undo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(old));
				assert.equal(sketch.redo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(after));
				// Exercise plain-coordinate metadata and owned junction constraints after import.
				sketch.restoreSnapshot(JSON.parse(JSON.stringify(after)));
				c = sketch.constraints.get(innerId) as OffsetConstraint;
				assert.ok((c.junctionConstraintIds ?? []).every(id => sketch.constraints.has(id)));
			}
		});

const internalOffsetIssue = JSON.parse(
	readFileSync(new URL('./fixtures/spline-internal-offset.svg', import.meta.url), 'utf8').match(
		/<!\[CDATA\[([\s\S]*?)\]\]>/
	)![1]
);
for (const direction of ['one_side', 'two_sides', 'symmetric'] as const)
	for (const flip of [false, true])
		test(`separated spline offset loops preview and commit independently: ${direction}, flip=${flip}`, () => {
			const sketch = new SketchDocument();
			sketch.restoreSnapshot(internalOffsetIssue.snapshot);
			sketch.clearHistory();
			const before = sketch.takeSnapshot(),
				chain = toggleOrExtendChain(sketch, null, 'Spline-1', 'spline', true)!;
			const geometry = calculateOffsetGeometry(sketch, chain, direction, -10, -10, flip);
			assert.ok(geometry.isValid);
			for (const side of geometry.sides) {
				assert.equal(side.primitives.length, side.side < 0 ? 2 : 1);
				const boundaries = side.primitives.map(prim =>
					sampledOffsetBoundary({ ...geometry, sides: [{ ...side, primitives: [prim] }] })
				);
				for (const boundary of boundaries) assertNoCrossings(boundary);
				if (side.side < 0) {
					assert.ok(Math.max(...boundaries[0].map(p => p.x)) < -10, 'left component was lost');
					assert.ok(Math.min(...boundaries[1].map(p => p.x)) > 10, 'right component was lost');
					// Check the full fitted boundary, including the new seam, against dense source samples.
					const source = sampledSpline(sketch, 'Spline-1');
					for (const boundary of boundaries)
						for (const p of boundary) {
							const distance = Math.min(
								...source.slice(1).map((q, i) => projectPointOntoSegment(p, source[i], q).dist)
							);
							assert.ok(Math.abs(distance - 10) < 0.15, `offset boundary distance ${distance}`);
						}
				}
			}
			const previews = render(sketch, chain, geometry, direction, flip).previews;
			const created = sketch.withDeferredSolve(() =>
				commitOffsetToSketch(sketch, chain, geometry, direction, -10, -10, flip)
			)!;
			assert.deepEqual(
				created.createdIds.map(id => render(sketch).entity(id)),
				previews
			);
			assert.equal(created.constraintIds.length, direction === 'one_side' ? 1 : 2);
			for (const id of created.createdIds) {
				const spline = sketch.splines.get(id)!;
				assert.ok(spline.isClosed);
				assert.equal(spline.pointIds[0], spline.pointIds.at(-1));
			}
			if (created.createdIds.length > 1) {
				const pointSets = created.createdIds.map(id => new Set(sketch.splines.get(id)!.pointIds));
				for (let i = 0; i < pointSets.length; i++)
					for (let j = i + 1; j < pointSets.length; j++) assert.ok(![...pointSets[i]].some(id => pointSets[j].has(id)));
			}
			for (const p of before.points) assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-7);
			assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
			const after = sketch.takeSnapshot();
			assert.equal(sketch.undo(), true);
			assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
			assert.equal(sketch.redo(), true);
			assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(after));
		});

for (const initial of [5, 10])
	test(`offset distance splits and rejoins closed splines atomically from ${initial}`, () => {
		const sketch = new SketchDocument();
		sketch.restoreSnapshot(internalOffsetIssue.snapshot);
		sketch.clearHistory();
		const source = sketch.takeSnapshot(),
			chain = toggleOrExtendChain(sketch, null, 'Spline-1', 'spline', true)!;
		const geometry = calculateOffsetGeometry(sketch, chain, 'two_sides', 3, initial, false);
		const created = sketch.withDeferredSolve(() =>
			commitOffsetToSketch(sketch, chain, geometry, 'two_sides', 3, initial, false)
		)!;
		const innerId = created.constraintIds[1],
			outerId = created.constraintIds[0];
		const outerChildren = (sketch.constraints.get(outerId) as OffsetConstraint).pairs.map(offsetPairChild);
		const outerRender = outerChildren.map(id => render(sketch).entity(id));
		const stableId = offsetPairChild((sketch.constraints.get(innerId) as OffsetConstraint).pairs[0]);
		for (const distance of initial === 5 ? [10, 15, 5, 8, 0.5, 10] : [5, 10, 15, 5, 8, 10]) {
			const before = sketch.takeSnapshot();
			assert.equal(sketch.updateDimensionalConstraint(innerId, distance), true, `distance ${distance}`);
			const c = sketch.constraints.get(innerId) as OffsetConstraint;
			assert.equal(c.pairs.length, distance >= 8 ? 2 : 1);
			assert.equal(sketch.splines.size, 2 + c.pairs.length, 'a merged component was left in the scene');
			assert.equal(offsetPairChild(c.pairs[0]), stableId);
			assert.equal(c.junctionConstraintIds?.length ?? 0, 0, 'separate loops were joined together');
			const expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true);
			assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
			for (const id of c.pairs.map(offsetPairChild)) assertNoCrossings(sampledSpline(sketch, id));
			assert.deepEqual(
				outerChildren.map(id => render(sketch).entity(id)),
				outerRender
			);
			for (const p of source.points) assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-7);
			assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
			const after = sketch.takeSnapshot();
			assert.equal(sketch.undo(), true);
			assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
			assert.equal(sketch.redo(), true);
			assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(after));
			sketch.restoreSnapshot(JSON.parse(JSON.stringify(after)));
		}
	});

for (const kind of ['lines', 'arcs', 'mixed', 'arc-neck'] as const)
	for (const reversed of [false, true])
		test(`mixed offset components preview, commit, split and merge: ${kind}, reversed=${reversed}`, () => {
			const { sketch, chain } = mixedOffsetScene(kind, reversed, reversed ? 3 : 0);
			const source = sketch.takeSnapshot();
			const geometry = calculateOffsetGeometry(sketch, chain, 'two_sides', 0.1, 4, false);
			assert.ok(geometry.isValid);
			const groups = offsetContourGroups(geometry.sides[1].primitives);
			assert.equal(groups.length, 2);
			const boundaries = groups.map(primitives =>
				sampledOffsetBoundary({ ...geometry, sides: [{ ...geometry.sides[1], primitives }] })
			);
			for (const boundary of boundaries) assertNoCrossings(boundary);
			assert.ok(Math.max(...boundaries[0].map(p => p.x)) < -10);
			assert.ok(Math.min(...boundaries[1].map(p => p.x)) > 10);
			if (kind === 'mixed')
				assert.ok(
					groups.every(g => g.some(p => p.type === 'spline')),
					'a retained spline disappeared'
				);
			if (kind === 'arc-neck') {
				const shared = groups[0].filter(p => groups[1].some(q => q.sourceId === p.sourceId));
				assert.equal(shared.length, 2, 'both neck arcs must survive in both components');
			}
			const previews = render(sketch, chain, geometry, 'two_sides').previews;
			const created = sketch.withDeferredSolve(() =>
				commitOffsetToSketch(sketch, chain, geometry, 'two_sides', 0.1, 4, false)
			)!;
			assert.deepEqual(
				created.createdIds.map(id => render(sketch).entity(id)),
				previews
			);
			const initial = sketch.takeSnapshot();
			assert.equal(sketch.undo(), true);
			assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(source));
			assert.equal(sketch.redo(), true);
			assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(initial));
			const innerId = created.constraintIds[1],
				outerId = created.constraintIds[0];
			const outer = (sketch.constraints.get(outerId) as OffsetConstraint).pairs.map(offsetPairChild);
			const outerRender = outer.map(id => render(sketch).entity(id));
			for (const distance of [0.1, 4, 1, 4, 0.1, 4]) {
				const before = sketch.takeSnapshot(),
					oldPairs = [...(sketch.constraints.get(innerId) as OffsetConstraint).pairs];
				assert.equal(sketch.updateDimensionalConstraint(innerId, distance), true);
				const c = sketch.constraints.get(innerId) as OffsetConstraint;
				const expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true);
				const components = offsetContourGroups(expected.sides[0].primitives);
				assert.equal(components.length, distance === 4 || (kind === 'arc-neck' && distance === 1) ? 2 : 1);
				for (const primitives of components)
					assertNoCrossings(sampledOffsetBoundary({ ...expected, sides: [{ ...expected.sides[0], primitives }] }));
				assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
				assert.deepEqual(
					outer.map(id => render(sketch).entity(id)),
					outerRender
				);
				for (const p of source.points)
					assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-7, 'source geometry moved');
				// Unique surviving sources retain their curve IDs even when their component number changes.
				const pairSource = (p: OffsetConstraint['pairs'][number]) =>
					p.kind === 'line' ? p.origLineId : p.kind === 'circle' ? p.origId : p.origSplineId;
				for (const pair of c.pairs) {
					const previous = oldPairs.filter(p => pairSource(p) === pairSource(pair));
					if (previous.length === 1 && c.pairs.filter(p => pairSource(p) === pairSource(pair)).length === 1)
						assert.equal(offsetPairChild(pair), offsetPairChild(previous[0]));
				}
				for (const id of c.junctionConstraintIds ?? []) {
					const constraint = sketch.constraints.get(id)!;
					const owners = constraint.entityIds
						.map(pointId =>
							c.pairs
								.filter(p => {
									const ids =
										p.kind === 'line'
											? [p.offP1Id, p.offP2Id]
											: p.kind === 'spline'
												? sketch.splines.get(p.offSplineId)!.pointIds
												: (() => {
														const arc = sketch.arcs.get(p.offId)!;
														return [arc.startPointId, arc.endPointId];
													})();
									return ids.includes(pointId);
								})
								.map(p => p.contourIndex ?? 0)
						)
						.flat();
					assert.equal(new Set(owners).size, 1, 'independent components were joined');
				}
				assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
				const after = sketch.takeSnapshot();
				assert.equal(sketch.undo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
				assert.equal(sketch.redo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(after));
				sketch.restoreSnapshot(JSON.parse(JSON.stringify(after)));
			}
		});

test('a split mixed chain can create an independent closed child from an open source spline', () => {
	const { sketch, chain } = openSplineLoopScene();
	const before = sketch.takeSnapshot(),
		geometry = calculateOffsetGeometry(sketch, chain, 'one_side', -10, 0, false);
	assert.deepEqual(
		offsetContourGroups(geometry.sides[0].primitives).map(g => g.length),
		[2, 1]
	);
	const previews = render(sketch, chain, geometry).previews;
	const created = sketch.withDeferredSolve(() => commitOffsetToSketch(sketch, chain, geometry))!;
	assert.deepEqual(
		created.createdIds.map(id => render(sketch).entity(id)),
		previews
	);
	const constraintId = created.constraintIds[0];
	for (const distance of [5, 10, 15, 5, 10]) {
		const old = sketch.takeSnapshot();
		assert.equal(sketch.updateDimensionalConstraint(constraintId, distance), true);
		const c = sketch.constraints.get(constraintId) as OffsetConstraint;
		const expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true);
		assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
		if (distance > 5) {
			const pair = c.pairs.find(p => p.contourIndex === 1)!;
			assert.equal(pair.kind, 'spline');
			const child = sketch.splines.get(offsetPairChild(pair))!;
			assert.ok(child.isClosed);
			assert.equal(child.pointIds[0], child.pointIds.at(-1));
		}
		for (const p of before.points) assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-7);
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
		const after = sketch.takeSnapshot();
		assert.equal(sketch.undo(), true);
		assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(old));
		assert.equal(sketch.redo(), true);
		assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(after));
		sketch.restoreSnapshot(JSON.parse(JSON.stringify(after)));
	}
});

for (const kind of collapseKinds)
	for (const initiallyEmpty of [false, true])
		test(`empty offsets keep editable dimensions, restore geometry and history: ${kind}, empty=${initiallyEmpty}`, () => {
			const { sketch, chain, small, empty } = collapseOffsetScene(kind),
				source = sketch.takeSnapshot();
			const initial = initiallyEmpty ? empty * 1.1 : small,
				geometry = calculateOffsetGeometry(sketch, chain, 'two_sides', 0.5, initial, false);
			assert.ok(geometry.isValid);
			const preview = render(sketch, chain, geometry, 'two_sides').previews;
			const created = sketch.withDeferredSolve(() =>
				commitOffsetToSketch(sketch, chain, geometry, 'two_sides', 0.5, initial, false)
			)!;
			assert.deepEqual(
				created.createdIds.map(id => render(sketch).entity(id)),
				preview
			);
			assert.equal(created.constraintIds.length, 2);
			const innerId = created.constraintIds[1],
				outer = (sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint).pairs.map(offsetPairChild),
				outerRender = outer.map(id => render(sketch).entity(id));
			const committed = sketch.takeSnapshot();
			assert.equal(sketch.undo(), true);
			assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(source));
			assert.equal(sketch.redo(), true);
			assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(committed));
			for (const distance of initiallyEmpty
				? [small, empty, empty * 1.1, small, empty * 2, small]
				: [empty, empty * 1.1, small, empty * 2, small]) {
				const before = sketch.takeSnapshot(),
					old = (sketch.constraints.get(innerId) as OffsetConstraint).pairs.map(offsetPairChild);
				assert.equal(sketch.updateDimensionalConstraint(innerId, distance), true);
				const c = sketch.constraints.get(innerId) as OffsetConstraint,
					expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true),
					isEmpty = distance >= empty;
				assert.ok(c);
				assert.equal(c.targetDistance, distance);
				assert.equal(c.pairs.length === 0, isEmpty);
				const dimension = c.getDimensionWorldPoints(sketch)!;
				assert.ok(dimension);
				assert.ok(Math.abs(dimension.a.distanceTo(dimension.b) - distance) < 1e-6);
				if (isEmpty) {
					assert.ok(c.emptyDimension);
					assert.equal(c.getEquationsCount(), 0);
					assert.deepEqual(c.evaluate(new Map()), []);
					assert.deepEqual(c.jacobian(new Map(), 0, new Map()), []);
					for (const id of old)
						assert.ok(
							!sketch.lines.has(id) && !sketch.arcs.has(id) && !sketch.circles.has(id) && !sketch.splines.has(id),
							'collapsed child remains in the scene'
						);
				} else assert.equal(c.emptyDimension, undefined);
				assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
				assert.deepEqual(
					outer.map(id => render(sketch).entity(id)),
					outerRender,
					'the other side changed'
				);
				for (const p of source.points)
					assert.ok(sketch.points.get(p.id)!.distanceTo(p) < 1e-7, 'source geometry moved');
				assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
				const after = sketch.takeSnapshot();
				assert.equal(sketch.undo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
				assert.equal(sketch.redo(), true);
				assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(after));
				sketch.restoreSnapshot(JSON.parse(JSON.stringify(after)));
				assert.ok((sketch.constraints.get(innerId) as OffsetConstraint).getDimensionWorldPoints(sketch));
			}
		});

test('parameter edits collapse and restore offsets in one undo step', () => {
	const { sketch, chain, small, empty } = collapseOffsetScene('split-spline');
	assert.ok(sketch.addParameter('inset', String(small)).success);
	const geometry = calculateOffsetGeometry(sketch, chain, 'one_side', small, 0, true);
	const created = sketch.withDeferredSolve(() =>
		commitOffsetToSketch(sketch, chain, geometry, 'one_side', small, 0, true, { dist1: 'inset' })
	)!;
	const id = created.constraintIds[0];
	sketch.clearHistory();
	for (const distance of [empty, empty * 1.1, small, empty, small]) {
		const before = sketch.takeSnapshot();
		assert.ok(sketch.updateParameter('inset', 'inset', String(distance)).success);
		const c = sketch.constraints.get(id) as OffsetConstraint;
		assert.equal(c.expression, 'inset');
		assert.equal(c.targetDistance, distance);
		assert.equal(c.pairs.length === 0, distance >= empty);
		assertAppliedOffset(
			sketch,
			c.pairs.map(offsetPairChild),
			chain,
			calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true)
		);
		const after = sketch.takeSnapshot();
		assert.equal(sketch.undo(), true);
		assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
		assert.equal(sketch.redo(), true);
		assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(after));
		sketch.restoreSnapshot(JSON.parse(JSON.stringify(after)));
	}
});

test('invalid open-arc offsets leave the distance, expression and geometry unchanged', () => {
	const scene = fixture.scenes.find(s => s.name === 'arc')!,
		sketch = new SketchDocument();
	sketch.restoreSnapshot(scene.snapshot);
	const geometry = calculateOffsetGeometry(sketch, scene.chain, 'one_side', 1, 0, false);
	const created = sketch.withDeferredSolve(() =>
		commitOffsetToSketch(sketch, scene.chain, geometry, 'one_side', 1, 0, false, { dist1: '1 + 0' })
	)!;
	const c = sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint,
		before = sketch.takeSnapshot();
	assert.equal(sketch.updateDimensionalConstraint(c.id, 10000), false);
	assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
});

for (const edit of ['fit point', 'handle', 'control point'] as const)
	test(`offsets follow source spline edits and retain one undo step: ${edit}`, () => {
		const sketch = new SketchDocument();
		const source = sketch.withDeferredSolve(() => {
			const ids = [
				[0, 0],
				[10, 10],
				[20, 0],
				[30, 5],
			].map(([x, y]) => sketch.addPoint(new Vec2(x, y)).id);
			return edit === 'control point' ? sketch.addControlSpline(ids) : sketch.addFitSpline(ids);
		});
		const sourceBefore = sketch.takeSnapshot();
		const chain: OffsetChain = { items: [{ id: source.id, type: 'spline' }], isClosed: false };
		const geometry = calculateOffsetGeometry(sketch, chain, 'one_side', 3, 0, false);
		const created = sketch.withDeferredSolve(() =>
			commitOffsetToSketch(sketch, chain, geometry, 'one_side', 3, 0, false, { dist1: '1 + 2' })
		)!;
		const constraintId = created.constraintIds[0];
		sketch.clearHistory();
		const before = sketch.takeSnapshot();
		const pointId = edit === 'handle' ? sketch.lines.get(source.tangentLineIds![1])!.p2Id : source.pointIds[1];
		const point = sketch.points.get(pointId)!;
		sketch.beginTransaction();
		sketch.dragPoint(pointId, point.x + 2, point.y + 10);
		sketch.commitTransaction(false);
		const sourceOnly = new SketchDocument();
		sourceOnly.restoreSnapshot(sourceBefore);
		const sourcePoint = sourceOnly.points.get(pointId)!;
		sourceOnly.dragPoint(pointId, sourcePoint.x + 2, sourcePoint.y + 10);
		for (const point of sourceOnly.points.values())
			assert.ok(sketch.points.get(point.id)!.distanceTo(point) < 1e-8, 'offset recomputation distorted its source');
		const c = sketch.constraints.get(constraintId) as OffsetConstraint;
		assert.equal(c.expression, '1 + 2');
		assert.equal(c.targetDistance, 3);
		assert.deepEqual(c.pairs.map(offsetPairChild), created.createdIds, 'child IDs changed unnecessarily');
		assertAppliedOffset(
			sketch,
			created.createdIds,
			chain,
			calculateOffsetGeometry(sketch, chain, 'one_side', 3, 0, false)
		);
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
		const after = sketch.takeSnapshot();
		assert.equal(sketch.undo(), true);
		assert.deepEqual(canonical(sketch.takeSnapshot()), canonical(before));
		assert.equal(sketch.canUndo(), false, 'derived geometry added an extra history entry');
		assert.equal(sketch.redo(), true);
		assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(after));
		sketch.clearHistory();
		sketch.solve();
		assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(after));
		assert.equal(sketch.canUndo(), false);
	});

for (const kind of ['ellipse', 'split-spline'] as const)
	test(`source edits update offset topology, empty dimensions and history: ${kind}`, () => {
		const { sketch, chain, small } = collapseOffsetScene(kind);
		const source = sketch.takeSnapshot();
		const geometry = calculateOffsetGeometry(sketch, chain, 'one_side', small, 0, true);
		const created = sketch.withDeferredSolve(() => commitOffsetToSketch(sketch, chain, geometry))!;
		const constraintId = created.constraintIds[0];
		sketch.clearHistory();
		const initialCount = geometry.sides[0].primitives.length;
		let topologyChanged = false;
		for (const scale of [2, 0.1, 1]) {
			const before = sketch.takeSnapshot();
			sketch.beginTransaction();
			for (const point of source.points) sketch.points.get(point.id)!.copy(Vec2.from(point).multiplyScalar(scale));
			sketch.solve();
			sketch.commitTransaction(false);
			const expected = calculateOffsetGeometry(sketch, chain, 'one_side', small, 0, true);
			assert.ok(expected.isValid);
			const c = sketch.constraints.get(constraintId) as OffsetConstraint;
			assert.ok(c, 'source edit removed the offset dimension');
			assert.equal(c.pairs.length, expected.sides[0].primitives.length);
			if (c.pairs.length !== initialCount) topologyChanged = true;
			assert.equal(!!c.emptyDimension, c.pairs.length === 0);
			assert.ok(c.getDimensionWorldPoints(sketch));
			assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
			assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
			const after = sketch.takeSnapshot();
			assert.equal(sketch.undo(), true);
			assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(before));
			assert.equal(sketch.redo(), true);
			assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(after));
		}
		assert.ok(topologyChanged);
	});

test('source edits propagate through offsets of offsets in any constraint order', () => {
	const sketch = new SketchDocument();
	const source = sketch.withDeferredSolve(() =>
		sketch.addFitSpline(
			[
				[0, 0],
				[10, 10],
				[20, 0],
			].map(([x, y]) => sketch.addPoint(new Vec2(x, y)).id)
		)
	);
	const chains: OffsetChain[] = [{ items: [{ id: source.id, type: 'spline' }], isClosed: false }];
	const constraints: string[] = [];
	for (let i = 0; i < 3; i++) {
		const chain = chains.at(-1)!;
		const result = sketch.withDeferredSolve(() =>
			commitOffsetToSketch(sketch, chain, calculateOffsetGeometry(sketch, chain, 'one_side', 2, 0, false))
		)!;
		constraints.push(result.constraintIds[0]);
		chains.push({ items: [{ id: result.createdIds[0], type: 'spline' }], isClosed: false });
	}
	// Topology reconciliation and restored snapshots can reorder constraints.
	for (const id of [...constraints].reverse()) {
		const c = sketch.constraints.get(id)!;
		sketch.constraints.delete(id);
		sketch.constraints.set(id, c);
	}
	let notifications = 0;
	const unsubscribe = sketch.onChange(() => notifications++);
	try {
		sketch.dragPoint(source.pointIds[1], 10, 20);
	} finally {
		unsubscribe();
	}
	assert.equal(notifications, 1, 'listeners observed intermediate derived geometry');
	for (let i = 0; i < constraints.length; i++) {
		const c = sketch.constraints.get(constraints[i]) as OffsetConstraint;
		assertAppliedOffset(
			sketch,
			c.pairs.map(offsetPairChild),
			chains[i],
			calculateOffsetGeometry(sketch, chains[i], 'one_side', 2, 0, false)
		);
	}
	assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
});

for (const kind of ['rounded', 'skew', 'arc', 'mixed'] as const)
	test(`arc consumption preserves previews, source, expressions and history: ${kind}`, () => {
		const { sketch, chain } =
			kind === 'mixed'
				? mixedOffsetScene('mixed')
				: roundedOffsetScene(false, 0, kind === 'arc' ? 'arc' : kind === 'skew');
		const source = sketch.takeSnapshot(),
			initial = kind === 'mixed' ? 14 : 0.5;
		const denseSource = denseOffsetSource(sketch, chain);
		const geometry = calculateOffsetGeometry(sketch, chain, 'two_sides', 0.1, initial, false);
		const created = sketch.withDeferredSolve(() =>
			commitOffsetToSketch(sketch, chain, geometry, 'two_sides', 0.1, initial, false)
		)!;
		const id = created.constraintIds[1];
		const outerIds = (sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint).pairs.map(offsetPairChild);
		const outer = outerIds.map(id => render(sketch).entity(id));
		sketch.clearHistory();
		for (const distance of kind === 'mixed' ? [15, 15.2, 14] : [1, 1.001, 2, 0.5]) {
			const before = sketch.takeSnapshot();
			assert.ok(sketch.updateDimensionalConstraint(id, `${distance} + 0`));
			const c = sketch.constraints.get(id) as OffsetConstraint;
			assert.equal(c.expression, `${distance} + 0`);
			const expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true);
			assert.ok(expected.isValid);
			for (const group of offsetContourGroups(expected.sides[0].primitives)) {
				const boundary = sampledOffsetBoundary({ ...expected, sides: [{ ...expected.sides[0], primitives: group }] });
				assertNoCrossings(boundary);
				if (distance >= (kind === 'mixed' ? 15 : 1)) assertOffsetDistance(boundary, denseSource, distance, 0.06);
			}
			assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
			assert.deepEqual(
				outerIds.map(id => render(sketch).entity(id)),
				outer,
				'opposite offset side changed'
			);
			for (const point of source.points)
				assert.ok(sketch.points.get(point.id)!.distanceTo(point) < 1e-8, 'source moved');
			assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
			if (kind === 'skew' && distance >= 1)
				assert.ok(
					c.pairs.some(p => p.kind === 'spline' && sketch.lines.has(p.origSplineId)),
					'rounded join did not replace the line child'
				);
			const after = sketch.takeSnapshot();
			assert.ok(sketch.undo());
			// Restoring expressions runs another solver polish on the generated handles.
			assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(before), 'snapshot', 1e-7);
			assert.ok(sketch.redo());
			assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(after), 'snapshot', 1e-7);
		}
	});

test('small circle and arc offsets commit and remain editable at the solver radius bound', () => {
	const circle = collapseOffsetScene('circle'),
		rounded = roundedOffsetScene(),
		arcChain: OffsetChain = { isClosed: false, items: rounded.chain.items.filter(i => i.type === 'arc') };
	for (const [sketch, chain, sourceRadius, flip] of [
		[circle.sketch, circle.chain, 5, true],
		[rounded.sketch, arcChain, 1, false],
	] as const) {
		const geometry = calculateOffsetGeometry(sketch, chain, 'one_side', sourceRadius - 0.05, 0, flip);
		const created = sketch.withDeferredSolve(() => commitOffsetToSketch(sketch, chain, geometry))!;
		for (const radius of [0.01, 0.05]) {
			assert.ok(sketch.updateDimensionalConstraint(created.constraintIds[0], sourceRadius - radius));
			const child = sketch.getPrimitive(created.createdIds[0])!;
			assert.ok('radius' in child && Math.abs((child.radius as number) - radius) < 1e-12);
			assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
		}
	}
});

test('adjacent consumed arcs commit their contact and survive dimension edits', () => {
	const { sketch, chain } = roundedOffsetScene(false, 0, 'consumed-arc');
	const denseSource = denseOffsetSource(sketch, chain);
	const geometry = calculateOffsetGeometry(sketch, chain, 'one_side', 1, 0, true);
	const created = sketch.withDeferredSolve(() => commitOffsetToSketch(sketch, chain, geometry))!;
	for (const distance of [1, 1.1, 2, 1]) {
		assert.ok(sketch.updateDimensionalConstraint(created.constraintIds[0], distance));
		const c = sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint,
			expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true);
		assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
		const boundary = sampledOffsetBoundary(expected);
		assertNoCrossings(boundary);
		assertOffsetDistance(boundary, denseSource, distance, 0.06);
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
	}
});

test('six-lobed flower inward offset commits rolling-ball contours and survives dimension edits and history', () => {
	const sketch = new SketchDocument();
	const ringRadius = 50;
	const lobeRadius = 2 * ringRadius * Math.sin(Math.PI / 12);
	const arcIds: string[] = [];
	sketch.withDeferredSolve(() => {
		for (let i = 0; i < 6; i++) {
			const centerAngle = Math.PI / 2 - (i * Math.PI) / 3;
			const startAngle = centerAngle + Math.PI / 6;
			const endAngle = centerAngle - Math.PI / 6;
			const centerId = sketch.addPoint(
				new Vec2(ringRadius * Math.cos(centerAngle), ringRadius * Math.sin(centerAngle))
			).id;
			const startId = sketch.addPoint(
				new Vec2(ringRadius * Math.cos(startAngle), ringRadius * Math.sin(startAngle))
			).id;
			const endId = sketch.addPoint(new Vec2(ringRadius * Math.cos(endAngle), ringRadius * Math.sin(endAngle))).id;
			arcIds.push(sketch.addArc(centerId, startId, endId, lobeRadius, true).id);
		}
	});
	const chain = toggleOrExtendChain(sketch, null, arcIds[0], 'arc', true)!;
	assert.equal(chain.items.length, 6);
	assert.equal(chain.isClosed, true);

	const denseSource = denseOffsetSource(sketch, chain);
	const initial = calculateOffsetGeometry(sketch, chain, 'one_side', 10, 0, true);
	const created = sketch.withDeferredSolve(() => commitOffsetToSketch(sketch, chain, initial))!;
	assert.equal(created.constraintIds.length, 1);
	assert.ok(sketch.lastSolverResult!.finalError < 1e-8);

	sketch.clearHistory();
	for (const distance of [12, 15, 5, 10]) {
		const before = sketch.takeSnapshot();
		assert.ok(sketch.updateDimensionalConstraint(created.constraintIds[0], distance));
		const c = sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint;
		const expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true);
		assert.ok(expected.isValid);
		assert.equal(offsetContourGroups(expected.sides[0].primitives).length, 1);
		assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
		const boundary = sampledOffsetBoundary(expected);
		assertNoCrossings(boundary);
		assertOffsetDistance(boundary, denseSource, distance, 0.06);
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);

		const after = sketch.takeSnapshot();
		assert.ok(sketch.undo());
		assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(before), 'flower undo', 1e-7);
		assert.ok(sketch.redo());
		assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(after), 'flower redo', 1e-7);
	}
});

test('mixed spline and arc inward offset trims swallowtails, preserves two clean regions, and survives edits', () => {
	const sketch = new SketchDocument();
	const fitCoords = [
		new Vec2(75, 33.55),
		new Vec2(71.6, 29.88),
		new Vec2(67.25, 32.19),
		new Vec2(64.75, 22.86),
		new Vec2(66.63, 16.19),
		new Vec2(71.88, 17.31),
		new Vec2(75, 14.73),
	];
	let firstLineId = '';
	let openIds: string[] = [];
	sketch.withDeferredSolve(() => {
		const p0 = sketch.addPoint(new Vec2(0, 12.75)).id;
		const p1 = sketch.addPoint(new Vec2(0, 37.25)).id;
		const c4 = sketch.addPoint(new Vec2(12.75, 37.25)).id;
		const p2 = sketch.addPoint(new Vec2(12.75, 50)).id;
		const p3 = sketch.addPoint(new Vec2(62.25, 50)).id;
		const c1 = sketch.addPoint(new Vec2(62.25, 37.25)).id;
		const p4 = sketch.addPoint(new Vec2(75, 37.25)).id;
		const p5 = sketch.addPoint(new Vec2(75, 33.55)).id;
		const splinePts = [p5, ...fitCoords.slice(1, -1).map(v => sketch.addPoint(v).id)];
		const p6 = sketch.addPoint(new Vec2(75, 14.73)).id;
		splinePts.push(p6);
		const p7 = sketch.addPoint(new Vec2(75, 12.75)).id;
		const c2 = sketch.addPoint(new Vec2(62.25, 12.75)).id;
		const p8 = sketch.addPoint(new Vec2(62.25, 0)).id;
		const p9 = sketch.addPoint(new Vec2(12.75, 0)).id;
		const c3 = sketch.addPoint(new Vec2(12.75, 12.75)).id;

		const handles = computeNaturalFitHandles(fitCoords, false);
		handles[0] = { h1: new Vec2(75, 36.4), h2: new Vec2(75, 30.7) };
		handles[handles.length - 1] = { h1: new Vec2(75, 17.3), h2: new Vec2(75, 12.16) };

		firstLineId = sketch.addLine(p0, p1).id;
		sketch.addArc(c4, p1, p2, 12.75, true);
		sketch.addLine(p2, p3);
		const arc1 = sketch.addArc(c1, p3, p4, 12.75, true).id;
		const stubTop = sketch.addLine(p4, p5).id;
		const splineId = sketch.addFitSpline(splinePts, undefined, false, undefined, false, handles).id;
		const stubBot = sketch.addLine(p6, p7).id;
		const arc2 = sketch.addArc(c2, p7, p8, 12.75, true).id;
		sketch.addLine(p8, p9);
		sketch.addArc(c3, p9, p0, 12.75, true);
		openIds = [arc1, stubTop, splineId, stubBot, arc2];
	});

	const chain = toggleOrExtendChain(sketch, null, firstLineId, 'line', true)!;
	assert.equal(chain.items.length, 10);
	assert.equal(chain.isClosed, true);

	// Open sub-chain must also trim both spline swallowtails against the adjacent arcs.
	const openChain: OffsetChain = {
		isClosed: false,
		items: chain.items.filter(item => openIds.includes(item.id)),
	};
	const openGeom = calculateOffsetGeometry(sketch, openChain, 'one_side', 6, 0, true);
	assert.ok(openGeom.isValid);
	assert.deepEqual(
		openGeom.sides[0].primitives.map(p => p.type),
		['arc', 'spline', 'arc']
	);

	const denseSource = denseOffsetSource(sketch, chain);
	const initial = calculateOffsetGeometry(sketch, chain, 'one_side', 6, 0, true);
	assert.ok(initial.isValid);
	assert.equal(offsetContourGroups(initial.sides[0].primitives).length, 1);
	assert.equal(initial.sides[0].primitives.length, 8);
	const created = sketch.withDeferredSolve(() => commitOffsetToSketch(sketch, chain, initial))!;
	assert.equal(created.constraintIds.length, 1);
	assert.ok(sketch.lastSolverResult!.finalError < 1e-8);
	assert.equal(findCurveRegions(getAllGeoCurves(sketch)).length, 2);

	sketch.clearHistory();
	for (const distance of [2, 6, 10, 4, 6]) {
		const before = sketch.takeSnapshot();
		assert.ok(sketch.updateDimensionalConstraint(created.constraintIds[0], distance));
		const c = sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint;
		const expected = calculateOffsetGeometry(sketch, chain, 'one_side', distance, 0, true);
		assert.ok(expected.isValid);
		assert.equal(offsetContourGroups(expected.sides[0].primitives).length, 1);
		assertAppliedOffset(sketch, c.pairs.map(offsetPairChild), chain, expected);
		const boundary = sampledOffsetBoundary(expected);
		assertNoCrossings(boundary);
		assertOffsetDistance(boundary, denseSource, distance, 0.06);
		assert.equal(findCurveRegions(getAllGeoCurves(sketch)).length, 2);
		assert.ok(sketch.lastSolverResult!.finalError < 1e-8);

		const after = sketch.takeSnapshot();
		assert.ok(sketch.undo());
		assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(before), 'recess undo', 1e-7);
		assert.ok(sketch.redo());
		assertSnapshotNear(canonical(sketch.takeSnapshot()), canonical(after), 'recess redo', 1e-7);
	}
});
