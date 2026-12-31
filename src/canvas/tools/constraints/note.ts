import { Vec2 } from '../../../math/vector';
import { addNote } from '../../../model/notes';
import type { SketchDocument } from '../../../model/sketch';
import type { NoteConstraint } from '../../../solver/constraints';
import { ToolPopup, type ToolPopupFieldConfig } from '../../../ui/tool-popup';
import { BaseTool } from '../base';
import { findHoverTarget, type FindHoverTargetOptions, type HoverTarget } from '../hoverTarget';
import type { ToolMouseEvent, ToolRenderContext, ToolType } from '../types';

/** From the note to the popup, clear of its second line. */
const POPUP_GAP_PX = 28;

/** A note at a curve or a point: pick it, then a place for the note, and fill in what it says. */
export abstract class NoteTool<Note extends NoteConstraint, Field extends string> extends BaseTool {
	abstract readonly id: ToolType;
	/** The preview stays while the pointer is over the popup. */
	readonly keepPreviewOutsideCanvas = true;
	readonly popup: ToolPopup<Field>;
	/** The note being placed. It gets into the sketch when it is filled in. */
	private draft: { note: Note; touch: Vec2 } | null = null;

	constructor(fields: ToolPopupFieldConfig<Field>[]) {
		super();
		this.popup = new ToolPopup<Field>({
			className: 'leader-popup',
			draggable: true,
			defaultOffset: { x: 0, y: 0 },
			fields,
		});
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

	/** What to do after the curve is picked. */
	protected abstract readonly hint: string;
	/** Makes a note that is not in the sketch yet. With an id, one to add to it. */
	protected abstract create(sketch: SketchDocument, targetId: string, touch: Vec2, id?: string): Note | null;
	/** What the fields start with. */
	protected abstract getDefaults(sketch: SketchDocument): Partial<Record<Field, string | boolean>>;
	/** Writes the fields into the note, or an example where they are empty in the preview. */
	protected abstract fill(note: Note, preview: boolean): void;
	/** What is wrong with the fields. */
	protected abstract check(): { field: Field; message: string } | null;

	override activate(ctx: Parameters<BaseTool['activate']>[0]): void {
		super.activate(ctx);
		ctx.sketch.clearSelection();
	}

	override isBusy(): boolean {
		return this.draft !== null;
	}

	shouldExitOnUndo(sketch: SketchDocument): boolean {
		return this.draft !== null && !sketch.hasOwnPrimitive(this.draft.note.targetId);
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
			const note = this.create(this.ctx.sketch, target.id, e.world);
			if (!note) return;
			this.draft = { note, touch: e.world.clone() };
			this.ctx.highlightManager?.clear();
			this.ctx.showToast(this.hint);
			this.ctx.requestRender();
			return;
		}
		if (this.popup.isOpen()) {
			// The field keeps the focus.
			e.raw.preventDefault?.();
			if (!this.check()) {
				this.commit();
				return;
			}
		}
		// Until it is filled in, another click moves its place.
		this.draft.note.moveLabelTo(e.screen, this.ctx.sketch, this.ctx.viewport);
		if (!this.popup.isOpen()) {
			this.popup.updateValues(this.getDefaults(this.ctx.sketch) as Partial<Record<Field, string>>);
			this.popup.show();
		}
		this.updatePopupPosition();
		this.ctx.requestRender();
	}

	override renderPreview({ sketch, viewport, targetGroup, cursorScreen }: ToolRenderContext): void {
		if (!this.draft) return;
		const { note } = this.draft;
		if (!this.popup.isOpen()) note.moveLabelTo(cursorScreen, sketch, viewport);
		else this.fill(note, true);
		note.render({ sketch, viewport, targetGroup, isSelected: false } as Parameters<NoteConstraint['render']>[0]);
	}

	updatePopupPosition(): void {
		const { svg, sketch, viewport } = this.ctx;
		const tip = this.draft?.note.getTip(sketch);
		if (!tip || !this.popup.container || typeof window === 'undefined') return;
		const { left, top } = svg.getBoundingClientRect();
		const anchor = viewport.worldToScreen(tip.clone().add(this.draft!.note.offset));
		const { offsetWidth: width, offsetHeight: height } = this.popup.container;
		const x = left + anchor.x - (anchor.x >= viewport.worldToScreen(tip).x ? 0 : width);
		const y = top + anchor.y + POPUP_GAP_PX;
		// Above the note, when there is no room under it.
		const above = y + height > window.innerHeight - 16;
		this.popup.updatePosition(new Vec2(x, above ? y - 2 * POPUP_GAP_PX - height : y));
	}

	override commit(): void {
		if (!this.draft || !this.popup.isOpen()) return;
		const wrong = this.check();
		if (wrong) {
			this.popup.setError(true, wrong.message, wrong.field);
			return;
		}
		const { sketch } = this.ctx;
		const { note, touch } = this.draft;
		// A step of its own: moving the new note and taking that back leaves it in place.
		sketch.beginTransaction();
		const added = this.create(sketch, note.targetId, touch, sketch.nextId(`c_${note.type}`));
		if (added) {
			this.fill(added, false);
			this.place(added, note);
			addNote(sketch, added);
		}
		sketch.commitTransaction(false);
		this.cancel();
		this.ctx.requestRender();
	}

	/** Puts the note where the preview was. */
	protected place(note: Note, preview: Note): void {
		note.along = preview.along;
		note.offset = { ...preview.offset };
	}

	override cancel(): void {
		this.draft = null;
		this.popup.hide();
		this.ctx?.renderer?.clearPreviews?.();
	}
}
