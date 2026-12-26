import { mirrorObjects } from '../../../model/createCopies';
import { findTransformObjectId, formatLineLengthLabel } from './utils';
import { BaseTool } from '../base';
import type { ToolContext, ToolMouseEvent } from '../types';
import type { HoverTarget, FindHoverTargetOptions } from '../hoverTarget';
import { ModifyToolPanel } from '../../../ui/panels/tools';

export interface MirrorState {
	phase: 'objects' | 'mirror_line';
	selectedObjectIds: Set<string>;
	mirrorLineId: string | null;
}

export class MirrorTool extends BaseTool {
	readonly id = 'mirror' as const;
	readonly sidebarPanel: ModifyToolPanel = new ModifyToolPanel({
		iconName: 'mirror',
		title: 'Mirror Tool',
		description: 'Create symmetric copies of primitives across a centerline.',
		steps: [
			{
				id: 'objects',
				num: 1,
				title: 'Objects to Mirror',
				getValue: () => {
					const count = this.state?.selectedObjectIds.size ?? 0;
					return count === 0 ? 'Click or box-select...' : `${count} object${count === 1 ? '' : 's'} selected`;
				},
				isActive: () => this.state?.phase === 'objects',
				showClear: () => (this.state?.selectedObjectIds.size ?? 0) > 0,
				clearTitle: 'Clear selection',
				onSelect: () => this.setPhase('objects'),
				onClear: () => {
					if (this.state) {
						this.state.selectedObjectIds.clear();
						this.onStateChange?.();
						this.ctx?.requestRender();
					}
				},
			},
			{
				id: 'mirror_line',
				num: 2,
				title: 'Mirror Line',
				getValue: () => {
					const mirrorLineId = this.state?.mirrorLineId;
					if (mirrorLineId === 'axis_x') return 'X-Axis';
					if (mirrorLineId === 'axis_y') return 'Y-Axis';
					return formatLineLengthLabel(this.ctx?.sketch, mirrorLineId, 'Click a line or axis in canvas');
				},
				isSelected: () => Boolean(this.state?.mirrorLineId),
				isActive: () => this.state?.phase === 'mirror_line',
				showClear: () => Boolean(this.state?.mirrorLineId),
				clearTitle: 'Clear mirror line',
				onSelect: () => this.setPhase('mirror_line'),
				onClear: () => {
					if (this.state) {
						this.state.mirrorLineId = null;
						this.onStateChange?.();
						this.ctx?.requestRender();
					}
				},
			},
		],
		canApply: () => Boolean((this.state?.selectedObjectIds.size ?? 0) > 0 && this.state?.mirrorLineId),
		applyLabel: 'Apply Mirror',
		onApply: () => this.executeMirror(),
		onCancel: () => {
			this.cancel();
			this.ctx?.setTool('select');
		},
		getHint: () => {
			const mirrorLineId = this.state?.mirrorLineId;
			const objCount = this.state?.selectedObjectIds.size ?? 0;
			if (!mirrorLineId && objCount === 0) return 'Select objects first, then pick a mirror line.';
			if (!mirrorLineId) return 'Click a centerline or axis in the canvas to reflect across.';
			if (objCount === 0) return 'Pick geometry in the canvas to mirror.';
			return 'Ready to apply! Press Enter or click Apply Mirror.';
		},
		bindStateChange: cb => {
			this.onStateChange = cb;
		},
	});

	state: MirrorState | null = null;
	onStateChange?: () => void;

	override activate(ctx: ToolContext): void {
		super.activate(ctx);

		const initialObjects = new Set(ctx.sketch.getSelectedPrimitives().map(primitive => primitive.id));
		const hasAxisX = ctx.sketch.selection.lineIds.has('axis_x');
		const hasAxisY = ctx.sketch.selection.lineIds.has('axis_y');
		const initialMirrorLineId = hasAxisX !== hasAxisY ? (hasAxisX ? 'axis_x' : 'axis_y') : null;

		this.state = {
			phase: initialObjects.size > 0 ? 'mirror_line' : 'objects',
			selectedObjectIds: initialObjects,
			mirrorLineId: initialMirrorLineId,
		};
		this.onStateChange?.();
	}

	override deactivate(): void {
		this.state = null;
		this.onStateChange?.();
	}

	override isBusy(): boolean {
		return Boolean(this.state && (this.state.selectedObjectIds.size > 0 || this.state.mirrorLineId));
	}

	setPhase(phase: 'objects' | 'mirror_line'): void {
		if (this.state) {
			this.state.phase = phase;
			this.onStateChange?.();
			this.ctx?.highlightManager?.refresh(this);
			this.ctx.requestRender();
		}
	}

	override cancel(): void {
		this.state = null;
		this.onStateChange?.();
		this.ctx.requestRender();
	}

	override isHighlightEnabled(): boolean {
		return true;
	}

	override canHighlight(target: HoverTarget): boolean {
		if (target.type === 'constraint') return false;
		if (this.state?.phase === 'mirror_line') {
			return target.type === 'line';
		}
		return target.id !== 'origin' && target.id !== 'axis_x' && target.id !== 'axis_y';
	}

	override getHoverTargetOptions(): FindHoverTargetOptions {
		return {
			allowSplineHandles: false,
			allowAxes: this.state?.phase === 'mirror_line',
			allowOrigin: false,
		};
	}

	override commit(): void {
		this.executeMirror();
	}

	override onMouseDown(e: ToolMouseEvent): boolean | void {
		if (!this.state) {
			this.state = {
				phase: 'objects',
				selectedObjectIds: new Set(),
				mirrorLineId: null,
			};
		}

		let hitId: string | null = null;
		let hitType: string | null = null;

		if (this.state.phase === 'mirror_line') {
			const hitLine = this.ctx.findLineNear(e.screen, undefined, true);
			if (hitLine && !hitLine.isSplineHandle) {
				hitId = hitLine.id;
				hitType = 'line';
			}
		} else {
			hitId = findTransformObjectId(this.ctx, e.screen);
		}

		if (hitId) {
			if (this.state.phase === 'mirror_line') {
				if (hitType === 'line') {
					this.state.mirrorLineId = hitId;
					this.state.selectedObjectIds.delete(hitId);
					this.onStateChange?.();
					this.ctx.requestRender();
				}
			} else {
				if (this.state.selectedObjectIds.has(hitId)) {
					this.state.selectedObjectIds.delete(hitId);
				} else {
					if (this.state.mirrorLineId === hitId) {
						this.state.mirrorLineId = null;
					}
					this.state.selectedObjectIds.add(hitId);
				}
				this.onStateChange?.();
				this.ctx.requestRender();
			}
			return true;
		}

		// Empty click in objects phase triggers box selection
		return false;
	}

	handleBoxSelect(itemsToSelect: Array<{ id: string }>): void {
		if (this.state && this.state.phase === 'objects') {
			for (const item of itemsToSelect) {
				if (item.id !== this.state.mirrorLineId) {
					this.state.selectedObjectIds.add(item.id);
				}
			}
			this.onStateChange?.();
			this.ctx.requestRender();
		}
	}

	executeMirror(): boolean {
		if (!this.state) return false;
		const { selectedObjectIds, mirrorLineId } = this.state;
		if (selectedObjectIds.size === 0 || !mirrorLineId) {
			this.ctx.showToast('Select objects and a mirror line');
			return false;
		}

		const mirrorLine = this.ctx.sketch.getLine(mirrorLineId);
		if (!mirrorLine) {
			this.ctx.showToast('Mirror line not found');
			return false;
		}

		const newCreatedItems = mirrorObjects(this.ctx.sketch, selectedObjectIds, mirrorLineId);
		if (!newCreatedItems) {
			this.ctx.showToast('Mirror line length is zero');
			return false;
		}

		this.state = null;
		this.onStateChange?.();
		this.ctx.setTool('select');

		if (newCreatedItems.length > 0) {
			this.ctx.sketch.selectEntities(newCreatedItems, false);
		}

		this.ctx.showToast(`Mirrored ${newCreatedItems.length} object${newCreatedItems.length !== 1 ? 's' : ''}`);
		this.ctx.requestRender();
		return true;
	}

	override getRenderOptions(): Record<string, unknown> {
		if (!this.state) return {};
		return {
			mirrorHighlight: {
				selectedObjectIds: this.state.selectedObjectIds,
				mirrorLineId: this.state.mirrorLineId,
			},
		};
	}
}
