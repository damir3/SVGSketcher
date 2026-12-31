import { type DimensionFootprint, labelFootprint, labelWidth } from '../../canvas/dimensionGeometry';
import { COLORS, DIM_ARROWS, STROKE_WIDTH } from '../../canvas/styles';
import { createSvgElement, createSvgLine, renderDimensionLabel } from '../../canvas/svg';
import type { Viewport } from '../../canvas/viewport';
import { distanceToSegment } from '../../math/hitTest';
import { Vec2, type XY } from '../../math/vector';
import type { SketchDocument } from '../../model/sketch';
import { ConstraintPanel } from '../../ui/panels/constraints/constraintPanel';
import { NoteConstraint } from './note';
import type { ConstraintRenderContext } from './renderContext';

const LABEL_LINE_OFFSET = 8.5;
const SHELF_EXTRA = 10;

/** A note with an arrow to a point or a curve. It goes along with them and holds nothing. */
export class LeaderConstraint extends NoteConstraint {
	text: string;
	/** A second line, under the shelf. */
	declare below?: string;

	constructor(id: string, targetId: string, text: string, along: number, offset: XY) {
		super(id, 'leader', 'Leader', targetId, along, offset);
		this.text = text;
	}

	override get editId(): string {
		return `insp-leader-text-${this.id}`;
	}

	private getLayout(sketch: SketchDocument, viewport: Viewport) {
		const world = this.getTip(sketch);
		if (!world) return null;
		const tip = viewport.worldToScreen(world);
		const anchor = viewport.worldToScreen(world.clone().add(this.offset));
		const width = labelWidth(this.text, this.below) + SHELF_EXTRA;
		const side = anchor.x >= tip.x ? 1 : -1;
		return {
			tip,
			anchor,
			shelfEnd: new Vec2(anchor.x + side * width, anchor.y),
			labelCenter: new Vec2(anchor.x + (side * width) / 2, anchor.y - LABEL_LINE_OFFSET),
		};
	}

	getFootprint(sketch: SketchDocument, viewport: Viewport): DimensionFootprint | null {
		const layout = this.getLayout(sketch, viewport);
		if (!layout) return null;
		const { tip, anchor, shelfEnd, labelCenter } = layout;
		return {
			moves: 'around',
			anchor,
			center: tip,
			radius: 0,
			lines: [
				[tip, anchor],
				[anchor, shelfEnd],
			],
			extensions: [],
			label: labelFootprint(labelCenter, 0, this.text, this.below),
		};
	}

	getLabelScreenPos(sketch: SketchDocument, viewport: Viewport): Vec2 | null {
		return this.getLayout(sketch, viewport)?.labelCenter ?? null;
	}

	override render({ sketch, viewport, targetGroup, isSelected }: ConstraintRenderContext): void {
		const layout = this.getLayout(sketch, viewport);
		if (!layout) return;
		const { tip, anchor, shelfEnd, labelCenter } = layout;
		const g = createSvgElement(
			'g',
			{ class: 'dimension-item', 'data-id': this.id, 'data-type': 'constraint' },
			targetGroup
		);
		const color = isSelected ? COLORS.selected : COLORS.primary;
		const line = { stroke: color, 'stroke-width': STROKE_WIDTH.dimension };
		createSvgLine(anchor, tip, { ...line, 'marker-end': isSelected ? DIM_ARROWS.selected : DIM_ARROWS.default }, g);
		createSvgLine(anchor, shelfEnd, line, g);
		renderDimensionLabel(g, labelCenter, this.text, color, 'linear', { below: this.below });
	}

	override distanceTo(screen: Vec2, sketch: SketchDocument, viewport: Viewport): number | null {
		const layout = this.getLayout(sketch, viewport);
		if (!layout) return null;
		const { tip, anchor, shelfEnd, labelCenter } = layout;
		const { center, size } = labelFootprint(labelCenter, 0, this.text, this.below);
		return Math.min(
			distanceToSegment(screen, tip, anchor),
			distanceToSegment(screen, anchor, shelfEnd),
			Math.hypot(
				Math.max(0, Math.abs(screen.x - center.x) - size.x / 2),
				Math.max(0, Math.abs(screen.y - center.y) - size.y / 2)
			)
		);
	}

	protected override createSidebarPanel(): ConstraintPanel {
		return new ConstraintPanel({
			constraint: this,
			title: 'Leader',
			fields: [
				{
					id: `insp-leader-text-${this.id}`,
					label: 'Text',
					type: 'text',
					wide: true,
					getValue: () => this.text,
					onChange: (value, { sketch }) => {
						const text = String(value).trim();
						if (!text || text === this.text) return;
						sketch.pushHistory();
						this.text = text;
						sketch.notify();
					},
				},
				{
					id: `insp-leader-below-${this.id}`,
					label: 'Below',
					type: 'text',
					wide: true,
					getValue: () => this.below ?? '',
					onChange: (value, { sketch }) => {
						sketch.pushHistory();
						const text = String(value).trim();
						if (text) this.below = text;
						else delete this.below;
						sketch.notify();
					},
				},
			],
		});
	}
}
