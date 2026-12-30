import { Vec2 } from '../../../math/vector';
import { addLeader, createLeader } from '../../../model/leaders';
import type { SketchDocument } from '../../../model/sketch';
import type { LeaderConstraint } from '../../../solver/constraints';
import { ToolPopup } from '../../../ui/tool-popup';
import { BaseTool } from '../base';
import { findHoverTarget, type FindHoverTargetOptions, type HoverTarget } from '../hoverTarget';
import type { ToolMouseEvent, ToolRenderContext } from '../types';

/** From the shelf to the popup, clear of the second line of the note. */
const POPUP_GAP_PX = 28;

/** A note with an arrow: pick a curve or a point, then a place for the text, and write it. */
export class LeaderTool extends BaseTool {
	readonly id = 'leader' as const;
	/** The preview stays while the pointer is over the popup. */
	readonly keepPreviewOutsideCanvas = true;
	readonly popup = new ToolPopup<'text' | 'below'>({
		className: 'leader-popup',
		draggable: true,
		defaultOffset: { x: 0, y: 0 },
		fields: [
			{ id: 'text', label: 'Text', type: 'text', placeholder: '5×45°' },
			{ id: 'below', label: 'Below', type: 'text', placeholder: 'Optional' },
		],
	});
	/** The leader being placed. It gets into the sketch with its text. */
	private draft: { leader: LeaderConstraint; touch: Vec2 } | null = null;

	constructor() {
		super();
		// Enter also ends the input of a composed character.
		this.popup.onKeyDown = e => e.isComposing;
		this.popup.onChange = () => {
			this.popup.setError(false);
			this.ctx.requestRender();
		};
		this.popup.onCommit = () => this.commit();
		this.popup.onCancel = () => {
			this.cancel();
			this.ctx.requestRender();
		};
	}

	override activate(ctx: Parameters<BaseTool['activate']>[0]): void {
		super.activate(ctx);
		ctx.sketch.clearSelection();
	}

	override isBusy(): boolean {
		return this.draft !== null;
	}

	shouldExitOnUndo(sketch: SketchDocument): boolean {
		return this.draft !== null && !sketch.hasOwnPrimitive(this.draft.leader.targetId);
	}

	override shouldSnap(): boolean {
		return false;
	}

	override isHighlightEnabled(): boolean {
		return !this.draft;
	}

	override canHighlight(target: HoverTarget): boolean {
		return this.ctx.sketch.hasOwnPrimitive(target.id);
	}

	override getHoverTargetOptions(): FindHoverTargetOptions {
		return { allowAxes: false, allowOrigin: false, allowConstraints: false };
	}

	override onMouseDown(e: ToolMouseEvent): void {
		if (!this.draft) {
			const target = findHoverTarget(this.ctx, e.screen, undefined, this.getHoverTargetOptions());
			if (!target || !this.canHighlight(target)) return;
			const leader = createLeader(this.ctx.sketch, target.id, '', { touch: e.world });
			if (!leader) return;
			this.draft = { leader, touch: e.world.clone() };
			this.ctx.highlightManager?.clear();
			this.ctx.showToast('Click to place the text');
			this.ctx.requestRender();
			return;
		}
		if (this.popup.isOpen()) {
			// The field keeps the focus.
			e.raw.preventDefault?.();
			if (this.popup.getStringValue('text').trim()) {
				this.commit();
				return;
			}
		}
		// Without a text yet, another click moves its place.
		this.draft.leader.moveLabelTo(e.screen, this.ctx.sketch, this.ctx.viewport);
		if (!this.popup.isOpen()) {
			this.popup.updateValues({ text: '', below: '' });
			this.popup.show();
		}
		this.updatePopupPosition();
		this.ctx.requestRender();
	}

	override renderPreview({ sketch, viewport, targetGroup, cursorScreen }: ToolRenderContext): void {
		if (!this.draft) return;
		const { leader } = this.draft;
		if (!this.popup.isOpen()) leader.moveLabelTo(cursorScreen, sketch, viewport);
		leader.text = this.popup.isOpen() ? this.popup.getStringValue('text').trim() || 'Text' : 'Text';
		leader.below = this.popup.isOpen() ? this.popup.getStringValue('below').trim() : '';
		leader.render({ sketch, viewport, targetGroup, isSelected: false } as Parameters<LeaderConstraint['render']>[0]);
	}

	updatePopupPosition(): void {
		const { svg, sketch, viewport } = this.ctx;
		const tip = this.draft?.leader.getTip(sketch);
		if (!tip || !this.popup.container || typeof window === 'undefined') return;
		const { left, top } = svg.getBoundingClientRect();
		const anchor = viewport.worldToScreen(tip.clone().add(this.draft!.leader.offset));
		const { offsetWidth: width, offsetHeight: height } = this.popup.container;
		const x = left + anchor.x - (anchor.x >= viewport.worldToScreen(tip).x ? 0 : width);
		const y = top + anchor.y + POPUP_GAP_PX;
		// Above the text, when there is no room under it.
		const above = y + height > window.innerHeight - 16;
		this.popup.updatePosition(new Vec2(x, above ? y - 2 * POPUP_GAP_PX - height : y));
	}

	override commit(): void {
		if (!this.draft || !this.popup.isOpen()) return;
		const text = this.popup.getStringValue('text').trim();
		if (!text) {
			this.popup.setError(true, 'Write the text', 'text');
			return;
		}
		const { sketch } = this.ctx;
		const { leader, touch } = this.draft;
		const tip = leader.getTip(sketch);
		if (tip) {
			const below = this.popup.getStringValue('below').trim();
			// A step of its own: moving the new leader and taking that back leaves it in place.
			sketch.beginTransaction();
			addLeader(sketch, leader.targetId, text, { touch, at: tip.clone().add(leader.offset), below });
			sketch.commitTransaction(false);
		}
		this.cancel();
		this.ctx.requestRender();
	}

	override cancel(): void {
		this.draft = null;
		this.popup.hide();
		this.ctx?.renderer?.clearPreviews?.();
	}
}
