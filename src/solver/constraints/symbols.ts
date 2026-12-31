import type { DimensionFootprint } from '../../canvas/dimensionGeometry';
import {
	datumTriangle,
	distanceToNote,
	FINISH_HEIGHT,
	finishSymbol,
	FRAME_HEIGHT,
	joinShapes,
	letterBox,
	type NoteDrawing,
	placeShape,
	renderNote,
	toleranceFrame,
} from '../../canvas/drawingSymbols';
import { COLORS } from '../../canvas/styles';
import { createSvgElement } from '../../canvas/svg';
import type { Viewport } from '../../canvas/viewport';
import { Vec2, type XY } from '../../math/vector';
import {
	isDatumLetter,
	readDatums,
	SURFACE_FINISHES,
	type SurfaceFinish,
	surfaceFinishes,
	TOLERANCE_KINDS,
	TOLERANCE_MODIFIERS,
	type ToleranceKind,
	toleranceKinds,
	type ToleranceModifier,
	toleranceModifiers,
} from '../../model/drawingSymbols';
import type { SketchDocument } from '../../model/sketch';
import { ConstraintPanel } from '../../ui/panels/constraints/constraintPanel';
import { NoteConstraint } from './note';
import type { ConstraintRenderContext } from './renderContext';

/** A symbol put this close to the curve stands on it. */
const ON_SURFACE_PX = 10;

/** A note that is drawn as a symbol of an engineering drawing. */
export abstract class SymbolConstraint extends NoteConstraint {
	protected abstract draw(sketch: SketchDocument, viewport: Viewport): NoteDrawing | null;

	/** The place on the curve and the place of the symbol, on the screen. */
	protected getPlaces(sketch: SketchDocument, viewport: Viewport) {
		const world = this.getTip(sketch);
		if (!world) return null;
		const tip = viewport.worldToScreen(world);
		const anchor = viewport.worldToScreen(world.clone().add(this.offset));
		return { tip, anchor, side: anchor.x >= tip.x ? 1 : -1 };
	}

	getFootprint(sketch: SketchDocument, viewport: Viewport): DimensionFootprint | null {
		const places = this.getPlaces(sketch, viewport);
		const drawing = this.draw(sketch, viewport);
		if (!places || !drawing) return null;
		return {
			moves: 'around',
			anchor: places.anchor,
			center: places.tip,
			radius: 0,
			lines: drawing.lines,
			extensions: [],
			label: drawing.box,
		};
	}

	getLabelScreenPos(sketch: SketchDocument, viewport: Viewport): Vec2 | null {
		return this.draw(sketch, viewport)?.box.center ?? null;
	}

	override render({ sketch, viewport, targetGroup, isSelected }: ConstraintRenderContext): void {
		const drawing = this.draw(sketch, viewport);
		if (!drawing) return;
		const g = createSvgElement(
			'g',
			{ class: 'dimension-item', 'data-id': this.id, 'data-type': 'constraint' },
			targetGroup
		);
		renderNote(g, drawing, isSelected ? COLORS.selected : COLORS.primary, isSelected);
	}

	override distanceTo(screen: Vec2, sketch: SketchDocument, viewport: Viewport): number | null {
		const drawing = this.draw(sketch, viewport);
		return drawing && distanceToNote(screen, drawing);
	}
}

/** The roughness of a surface, on its line or at the end of an arrow. */
export class SurfaceFinishConstraint extends SymbolConstraint {
	finish: SurfaceFinish;
	/** Such as "Ra 3.2". */
	text: string;
	/** Which side of the curve it stands on, when it has no arrow. */
	declare standsOn?: 1 | -1;

	constructor(id: string, targetId: string, finish: SurfaceFinish, text: string, along: number, offset: XY) {
		super(id, 'surface_finish', 'Surface Finish', targetId, along, offset);
		this.finish = finish;
		this.text = text;
	}

	override get editId(): string {
		return `insp-surface-finish-text-${this.id}`;
	}

	/** How much the symbol is turned on the screen to stand on one side of the curve. Null if it would be hard to read. */
	private getTurn(sketch: SketchDocument, side: 1 | -1): number | null {
		const up = this.getNormal(sketch);
		if (!up) return null;
		const angle = Math.atan2(up.x * side, up.y * side);
		// Readable from below and from the right.
		return angle >= -Math.PI / 2 - 1e-3 && angle < Math.PI / 2 - 1e-3 ? angle : null;
	}

	/** Stands on the curve, on the side of a place, if it can be read there. */
	standOn(sketch: SketchDocument, place: XY): boolean {
		const [tip, normal] = [this.getTip(sketch), this.getNormal(sketch)];
		if (!tip || !normal) return false;
		const side = Vec2.from(place).sub(tip).dot(normal) < 0 ? -1 : 1;
		if (this.getTurn(sketch, side) === null) return false;
		this.standsOn = side;
		this.offset = { x: 0, y: 0 };
		return true;
	}

	override moveLabelTo(screen: Vec2, sketch: SketchDocument, viewport: Viewport): void {
		const tip = this.getTip(sketch);
		if (!tip) return;
		if (screen.distanceTo(viewport.worldToScreen(tip)) <= ON_SURFACE_PX) {
			if (this.standOn(sketch, viewport.screenToWorld(screen))) return;
		}
		delete this.standsOn;
		super.moveLabelTo(screen, sketch, viewport);
	}

	/** On a curve it stays where it is when dimensions are arranged. */
	override getFootprint(sketch: SketchDocument, viewport: Viewport): DimensionFootprint | null {
		const footprint = super.getFootprint(sketch, viewport);
		return footprint && this.standsOn ? { ...footprint, fixed: true } : footprint;
	}

	protected override draw(sketch: SketchDocument, viewport: Viewport): NoteDrawing | null {
		const places = this.getPlaces(sketch, viewport);
		if (!places) return null;
		const { tip, anchor, side } = places;
		const { left, right, ...symbol } = finishSymbol(this.finish, this.text);
		const size = new Vec2(right - left, FINISH_HEIGHT);
		const middle = new Vec2((left + right) / 2, -FINISH_HEIGHT / 2);
		if (this.standsOn) {
			const up = this.getNormal(sketch) ?? new Vec2(0, 1);
			const angle = Math.atan2(up.x * this.standsOn, up.y * this.standsOn);
			const center = middle.rotateAround(new Vec2(0, 0), angle).add(tip);
			return { shape: placeShape(symbol, tip, angle), lines: [], box: { center, angle, size } };
		}
		const foot = new Vec2(anchor.x + (side > 0 ? 4 - left : -4 - right), anchor.y);
		const end = new Vec2(anchor.x + side * (size.x + 8), anchor.y);
		return {
			shape: placeShape(symbol, foot),
			lines: [
				[anchor, tip],
				[anchor, end],
			],
			arrow: true,
			box: { center: middle.add(foot), angle: 0, size },
		};
	}

	protected override createSidebarPanel(): ConstraintPanel {
		return new ConstraintPanel({
			constraint: this,
			title: 'Surface Finish',
			fields: [
				this.textField(
					'Text',
					() => this.text,
					text => {
						this.text = text;
					},
					{ placeholder: 'Ra 3.2' }
				),
				this.textField(
					'Process',
					() => this.finish,
					value => {
						this.finish = value as SurfaceFinish;
					},
					{ type: 'select', options: surfaceFinishes.map(id => ({ value: id, label: SURFACE_FINISHES[id] })) }
				),
			],
		});
	}
}

/** The frame of a geometric tolerance. */
export class GeometricToleranceConstraint extends SymbolConstraint {
	kind: ToleranceKind;
	/** The width of the zone, such as "0.05". */
	tolerance: string;
	/** Whether the zone is a cylinder. */
	diameter: boolean;
	modifier: ToleranceModifier;
	datums: string[];

	constructor(
		id: string,
		targetId: string,
		{ kind, tolerance, diameter = false, modifier = 'none', datums = [] }: ToleranceContent,
		along: number,
		offset: XY
	) {
		super(id, 'geometric_tolerance', 'Geometric Tolerance', targetId, along, offset);
		this.kind = kind;
		this.tolerance = tolerance;
		this.diameter = diameter;
		this.modifier = modifier;
		this.datums = [...datums];
	}

	override get editId(): string {
		return `insp-geometric-tolerance-value-${this.id}`;
	}

	protected override draw(sketch: SketchDocument, viewport: Viewport): NoteDrawing | null {
		const places = this.getPlaces(sketch, viewport);
		if (!places) return null;
		const { tip, anchor, side } = places;
		const { width, ...frame } = toleranceFrame({
			kind: this.kind,
			value: `${this.diameter ? 'Ø' : ''}${this.tolerance}`,
			modifier: this.modifier === 'none' ? undefined : this.modifier,
			datums: this.datums,
		});
		return {
			shape: placeShape(frame, new Vec2(side > 0 ? anchor.x : anchor.x - width, anchor.y)),
			lines: [[anchor, tip]],
			arrow: true,
			box: {
				center: new Vec2(anchor.x + (side * width) / 2, anchor.y),
				angle: 0,
				size: new Vec2(width, FRAME_HEIGHT),
			},
		};
	}

	protected override createSidebarPanel(): ConstraintPanel {
		return new ConstraintPanel({
			constraint: this,
			title: 'Geometric Tolerance',
			fields: [
				this.textField(
					'Kind',
					() => this.kind,
					value => {
						this.kind = value as ToleranceKind;
					},
					{ type: 'select', options: toleranceKinds.map(id => ({ value: id, label: TOLERANCE_KINDS[id] })) }
				),
				this.textField(
					'Value',
					() => this.tolerance,
					text => {
						if (text) this.tolerance = text;
					},
					{ placeholder: '0.05' }
				),
				this.textField(
					'Datums',
					() => this.datums.join(' '),
					text => {
						this.datums = readDatums(text) ?? this.datums;
					},
					{ placeholder: 'A B' }
				),
				this.textField(
					'Modifier',
					() => this.modifier,
					value => {
						this.modifier = value as ToleranceModifier;
					},
					{ type: 'select', options: toleranceModifiers.map(id => ({ value: id, label: TOLERANCE_MODIFIERS[id] })) }
				),
			],
			checkboxes: [
				{
					id: `insp-tolerance-diameter-${this.id}`,
					label: 'Round zone (Ø)',
					isChecked: () => this.diameter,
					onChange: (checked, { sketch }) => {
						sketch.pushHistory();
						this.diameter = checked;
						sketch.notify();
					},
				},
			],
		});
	}
}

export interface ToleranceContent {
	kind: ToleranceKind;
	tolerance: string;
	diameter?: boolean;
	modifier?: ToleranceModifier;
	datums?: readonly string[];
}

/** A letter in a box with a triangle on the surface that tolerances are measured from. */
export class DatumFeatureConstraint extends SymbolConstraint {
	letter: string;

	constructor(id: string, targetId: string, letter: string, along: number, offset: XY) {
		super(id, 'datum_feature', 'Datum', targetId, along, offset);
		this.letter = letter;
	}

	override get editId(): string {
		return `insp-datum-feature-letter-${this.id}`;
	}

	protected override draw(sketch: SketchDocument, viewport: Viewport): NoteDrawing | null {
		const places = this.getPlaces(sketch, viewport);
		if (!places) return null;
		const { tip, anchor } = places;
		const away = anchor.clone().sub(tip);
		const normal = this.getNormal(sketch);
		// The screen has y down.
		const up = normal ? new Vec2(normal.x, -normal.y) : (away.clone().normalizeOrNull(1e-6) ?? new Vec2(0, -1));
		if (up.dot(away) < 0) up.multiplyScalar(-1);
		const { shape, top } = datumTriangle(tip, up);
		const box = letterBox(this.letter);
		const half = new Vec2(box.paths[0].points[2].x, FRAME_HEIGHT / 2);
		// From the triangle to the edge of the box, and not to its middle.
		const back = top.clone().sub(anchor);
		const reach = Math.max(Math.abs(back.x) / half.x, Math.abs(back.y) / half.y);
		return {
			shape: joinShapes(shape, placeShape(box, anchor)),
			lines: reach > 1 ? [[anchor.clone().addScaledVector(back, 1 / reach), top]] : [],
			box: { center: anchor, angle: 0, size: half.multiplyScalar(2) },
		};
	}

	protected override createSidebarPanel(): ConstraintPanel {
		return new ConstraintPanel({
			constraint: this,
			title: 'Datum',
			fields: [
				this.textField(
					'Letter',
					() => this.letter,
					text => {
						if (isDatumLetter(text.toUpperCase())) this.letter = text.toUpperCase();
					}
				),
			],
		});
	}
}
