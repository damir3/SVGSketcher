import type { ITool, ToolContext, ToolMouseEvent, ToolRenderContext } from './types';
import type { ToolType } from './types';
import type { HoverTarget, FindHoverTargetOptions } from './hoverTarget';
import type { Vec2 } from '../../math/vector';
import type { IToolPanel } from '../../ui/panels/tools/types';

/**
 * Abstract base class providing common default implementations for tools.
 */
export abstract class BaseTool implements ITool {
	abstract readonly id: ToolType;
	readonly defaultCursor: string = 'crosshair';
	sidebarPanel?: IToolPanel;

	protected ctx!: ToolContext;

	get context(): ToolContext | undefined {
		return this.ctx;
	}

	activate(ctx: ToolContext): void {
		this.ctx = ctx;
		ctx.setCursor(this.defaultCursor);
	}

	deactivate(): void {
		this.cancel();
	}

	onMouseDown(_e: ToolMouseEvent): boolean | void {}
	onMouseMove(_e: ToolMouseEvent): void {}
	onMouseUp(_e: ToolMouseEvent): void {}
	onDoubleClick(_e: ToolMouseEvent): void {}

	onKeyDown(_e: KeyboardEvent): boolean | void {}
	onKeyUp(_e: KeyboardEvent): void {}

	renderPreview(_ctx: ToolRenderContext): void {}

	getRenderOptions(): Record<string, unknown> {
		return {};
	}

	isHighlightEnabled(_screen?: Vec2): boolean {
		return false;
	}

	canHighlight(_target: HoverTarget): boolean {
		return true;
	}

	getHighlightClass(_target: HoverTarget): string {
		return 'select-hover';
	}

	getHighlightColor?(_target: HoverTarget): string | null {
		return null;
	}

	getHoverTargetOptions(): FindHoverTargetOptions {
		return {};
	}

	isBusy(): boolean {
		return false;
	}

	hasUnfinishedWork(): boolean {
		return this.isBusy();
	}

	shouldSnap(): boolean | 'no-grid' {
		return true;
	}

	cancel(): void {}
	commit(): void {}

	undoPoint(): boolean {
		return false;
	}

	redoPoint(): boolean {
		return false;
	}
}
