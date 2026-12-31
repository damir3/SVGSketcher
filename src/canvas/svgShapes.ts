import { ORIGIN, Vec2 } from '../math/vector';
import type { DrawnPath, DrawnShapes } from '../model/drawnShapes';
import { DIMENSION_FONT_SIZE } from './styles';
import { DIMENSION_CAPITAL_HEIGHT } from './sheetDrawing';
import type { Viewport } from './viewport';

/** What of an SVG element is needed to read it. */
export interface ShapeElement {
	readonly tagName: string;
	readonly children: ArrayLike<ShapeElement>;
	readonly textContent: string | null;
	getAttribute(name: string): string | null;
}

interface Placement {
	at: Vec2;
	/** Clockwise on the screen, in radians. */
	angle: number;
}

/** The arrow marker of dimensions, in pixels. */
const ARROW = { length: 12, halfWidth: 2.625 };
const HIDDEN = new Set(['none', 'transparent']);

const turned = (point: Vec2, angle: number) => point.clone().rotateAround(ORIGIN, angle);
const numberOf = (element: ShapeElement, name: string) => Number(element.getAttribute(name) ?? 0);

/** Only what labels use: a move, and then a turn. */
function readTransform(element: ShapeElement, { at, angle }: Placement): Placement {
	const text = element.getAttribute('transform');
	if (!text) return { at, angle };
	const [x = 0, y = 0] = (/translate\(([^)]*)\)/.exec(text)?.[1] ?? '')
		.split(/[\s,]+/)
		.filter(Boolean)
		.map(Number);
	const turn = Number(/rotate\(([^\s,)]*)/.exec(text)?.[1] ?? 0);
	return { at: turned(new Vec2(x, y), angle).add(at), angle: angle + (turn * Math.PI) / 180 };
}

/** The center of a circular arc given as in a path, and its angles on the screen. */
function readArc(from: Vec2, to: Vec2, radius: number, large: boolean, sweep: boolean) {
	const half = to.clone().sub(from).multiplyScalar(0.5);
	const length = half.length();
	const size = Math.max(radius, length);
	const away = Math.sqrt(Math.max(0, size * size - length * length)) * (large === sweep ? -1 : 1);
	const center = from.clone().add(half);
	if (length > 0) center.add({ x: (-half.y / length) * away, y: (half.x / length) * away });
	return { center, radius: size, start: center.angleToPoint(from), end: center.angleToPoint(to) };
}

/** Reads drawn dimensions back as lines, arcs and texts, for files that have no SVG in them. */
export function readShapes(root: ShapeElement, viewport: Viewport): DrawnShapes {
	const shapes: DrawnShapes = { paths: [], arcs: [], texts: [] };
	const { zoom } = viewport;

	const read = (element: ShapeElement, outer: Placement): void => {
		const placement = readTransform(element, outer);
		const toSketch = (point: Vec2) => viewport.screenToWorld(turned(point, placement.angle).add(placement.at));
		const addPath = (points: Vec2[], closed: boolean, filled = false) => {
			const path: DrawnPath = { points: points.map(toSketch), closed };
			if (filled) path.filled = true;
			if (points.length > 1) shapes.paths.push(path);
		};
		const addArrow = (tip: Vec2, direction: Vec2) => {
			const along = direction.clone().normalizeOrNull(1e-9);
			if (!along) return;
			const base = tip.clone().addScaledVector(along, -ARROW.length);
			const side = new Vec2(-along.y, along.x).multiplyScalar(ARROW.halfWidth);
			addPath([tip, base.clone().add(side), base.clone().sub(side)], true, true);
		};
		const addArrows = (start: Vec2, startDirection: Vec2, end: Vec2, endDirection: Vec2) => {
			if (element.getAttribute('marker-start')) addArrow(start, startDirection);
			if (element.getAttribute('marker-end')) addArrow(end, endDirection);
		};
		const fill = element.getAttribute('fill');
		const filled = !!fill && !HIDDEN.has(fill);
		const stroked = !HIDDEN.has(element.getAttribute('stroke') ?? 'none');

		switch (element.tagName) {
			case 'line': {
				const a = new Vec2(numberOf(element, 'x1'), numberOf(element, 'y1'));
				const b = new Vec2(numberOf(element, 'x2'), numberOf(element, 'y2'));
				if (stroked) addPath([a, b], false);
				addArrows(a, a.clone().sub(b), b, b.clone().sub(a));
				break;
			}
			case 'circle': {
				const center = toSketch(new Vec2(numberOf(element, 'cx'), numberOf(element, 'cy')));
				if (stroked) shapes.arcs.push({ center, radius: numberOf(element, 'r') / zoom, from: 0, to: 2 * Math.PI });
				break;
			}
			case 'path': {
				if (!stroked && !filled) break;
				readPath(element.getAttribute('d') ?? '', {
					line: (points, closed) => addPath(points, closed, filled),
					arc: ({ center, radius, start, end }, sweep) => {
						const middle = toSketch(center);
						// The screen has y down, so that a sweep there goes the other way in the sketch.
						const [from, to] = (sweep ? [end, start] : [start, end]).map(angle => -(angle + placement.angle));
						shapes.arcs.push({ center: middle, radius: radius / zoom, from, to });
					},
					ends: addArrows,
				});
				break;
			}
			case 'text': {
				const text = element.textContent ?? '';
				if (!text) break;
				const size = Number.parseFloat(element.getAttribute('font-size') ?? '') || DIMENSION_FONT_SIZE;
				shapes.texts.push({
					text,
					at: toSketch(new Vec2(numberOf(element, 'x'), numberOf(element, 'y'))),
					height: (size * DIMENSION_CAPITAL_HEIGHT) / zoom,
					angle: -placement.angle,
					centered: 'both',
					narrowing: 1,
				});
				break;
			}
			case 'defs':
				break;
			default:
				for (const child of Array.from(element.children)) read(child, placement);
		}
	};
	read(root, { at: new Vec2(0, 0), angle: 0 });
	return shapes;
}

interface PathReader {
	line(points: Vec2[], closed: boolean): void;
	arc(arc: ReturnType<typeof readArc>, sweep: boolean): void;
	/** Both ends, and where the path goes out of it there. */
	ends(start: Vec2, startDirection: Vec2, end: Vec2, endDirection: Vec2): void;
}

/** Absolute lines and circular arcs, which is all that dimensions are drawn with. */
function readPath(d: string, reader: PathReader): void {
	let run: Vec2[] = [];
	let first: [Vec2, Vec2] | undefined;
	let last: [Vec2, Vec2] | undefined;
	const flush = (closed: boolean) => {
		if (run.length > 1) reader.line(run, closed);
		run = run.slice(-1);
	};
	const pass = (from: Vec2, outward: Vec2, to: Vec2, onward: Vec2) => {
		first ??= [from, outward];
		last = [to, onward];
	};
	for (const [, command, list] of d.matchAll(/([MLAZ])([^MLAZ]*)/gi)) {
		const values = (list.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
		if (command === 'M') {
			flush(false);
			run = [];
		}
		if (command === 'M' || command === 'L') {
			for (let i = 0; i + 1 < values.length; i += 2) {
				const to = new Vec2(values[i], values[i + 1]);
				const from = run.at(-1);
				if (from) pass(from, from.clone().sub(to), to, to.clone().sub(from));
				run.push(to);
			}
		} else if (command === 'A') {
			for (let i = 0; i + 6 < values.length; i += 7) {
				const from = run.at(-1);
				if (!from) return;
				const [radius, , , large, sweep, x, y] = values.slice(i, i + 7);
				const to = new Vec2(x, y);
				if (from.distanceTo(to) < 1e-6) continue;
				flush(false);
				const arc = readArc(from, to, radius, large === 1, sweep === 1);
				reader.arc(arc, sweep === 1);
				const turn = sweep === 1 ? 1 : -1;
				const tangent = (at: Vec2) => new Vec2(-(at.y - arc.center.y), at.x - arc.center.x).multiplyScalar(turn);
				pass(from, tangent(from).multiplyScalar(-1), to, tangent(to));
				run = [to];
			}
		} else flush(true);
	}
	flush(false);
	if (first && last) reader.ends(...first, ...last);
}
