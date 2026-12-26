import type { Vec2 } from '../math/vector';
import type { ITool, ToolContext } from './tools/types';
import { findHoverTarget, type HoverTarget } from './tools/hoverTarget';

export interface IHighlightManager {
	update(tool: ITool | null, screen: Vec2, rawTarget?: SVGElement): HoverTarget | null;
	setExternalTarget(target: HoverTarget | null): void;
	clearCanvasHover(): void;
	refresh(tool: ITool | null): void;
	clear(): void;
	getHoveredTarget(): HoverTarget | null;
	getHoveredId(): string | null;
}

export class HighlightManager implements IHighlightManager {
	private svg: SVGSVGElement;
	private getToolContext: () => ToolContext;
	private currentTarget: HoverTarget | null = null;
	private externalTarget: HoverTarget | null = null;
	private currentClass: string | null = null;
	private currentColor: string | null = null;
	private linkedIds: Set<string> | null = null;
	private linkedElements: Element[] = [];

	constructor(svg: SVGSVGElement, getToolContext: () => ToolContext) {
		this.svg = svg;
		this.getToolContext = getToolContext;
	}

	update(tool: ITool | null, screen: Vec2, rawTarget?: SVGElement): HoverTarget | null {
		this.externalTarget = null;
		if (!tool || !tool.isHighlightEnabled || !tool.isHighlightEnabled(screen)) {
			this.clearHighlightElements();
			return null;
		}

		const ctx = this.getToolContext();
		const options = tool.getHoverTargetOptions ? tool.getHoverTargetOptions() : {};
		let target = findHoverTarget(ctx, screen, rawTarget, options);

		if (target && tool.canHighlight && !tool.canHighlight(target)) {
			target = null;
		}

		if (!target) {
			this.clearHighlightElements();
			return null;
		}

		const highlightClass = tool.getHighlightClass ? tool.getHighlightClass(target) : 'select-hover';
		const highlightColor = tool.getHighlightColor ? tool.getHighlightColor(target) : null;

		this.applyHighlight(target, highlightClass, highlightColor);
		return target;
	}

	setExternalTarget(target: HoverTarget | null): void {
		this.externalTarget = target;
		if (!target) {
			this.clearHighlightElements();
			return;
		}
		this.applyHighlight(target, 'select-hover', null);
	}

	clearCanvasHover(): void {
		if (this.externalTarget) return;
		this.clearHighlightElements();
	}

	private applyHighlight(target: HoverTarget, highlightClass: string, highlightColor: string | null): void {
		if (
			this.currentTarget?.id === target.id &&
			this.currentClass === highlightClass &&
			this.currentColor === highlightColor
		) {
			return;
		}

		this.clearHighlightElements();

		this.currentTarget = target;
		this.currentClass = highlightClass;
		this.currentColor = highlightColor;

		this.showCurrentHighlight();
	}

	private showCurrentHighlight(): void {
		if (!this.currentTarget) return;
		const { id, type } = this.currentTarget;
		const elements = this.applyHighlightToElements(id, this.currentClass, this.currentColor, true);
		this.clearLinkedElements();
		if (type === 'text' || !this.svg?.querySelectorAll) return;

		const { sketch } = this.getToolContext();
		if (type === 'constraint') {
			const isVisibleMark = (el: SVGElement) =>
				el.style.display !== 'none' &&
				['constraint-badge', 'dimension-item', 'center-line-item'].some(name => el.classList.contains(name));
			if (!elements.some(isVisibleMark)) return;
			// Resolve the full set of pattern copies only once per hover.
			if (!this.linkedIds) {
				const constraint = sketch.constraints.get(id);
				if (!constraint) return;
				this.linkedIds = new Set(sketch.getEntitiesForConstraint(constraint).map(entity => entity.id));
			}
		} else {
			this.linkedIds = new Set(sketch.getConstraintsForEntity(type, id).map(constraint => constraint.id));
		}
		if (!this.linkedIds.size) return;

		// Highlight only the direct links. A related badge is never a new hover target.
		// Only the value of a related measurement lights up, not its lines.
		const selector = type === 'constraint' ? '[data-id]' : '.constraint-badge, .dimension-item';
		for (const el of Array.from(this.svg.querySelectorAll<SVGElement>(selector))) {
			if (el.style.display === 'none' || !this.linkedIds.has(el.getAttribute('data-id')!)) continue;
			const isMeasurement = type !== 'constraint' && el.classList.contains('dimension-item');
			el.classList.add(isMeasurement ? 'linked-hover' : 'select-hover');
			this.linkedElements.push(el);
		}
	}

	private clearLinkedElements(): void {
		for (const el of this.linkedElements) el.classList.remove('select-hover', 'linked-hover');
		this.linkedElements = [];
	}

	private applyHighlightToElements(
		targetId: string,
		classStr: string | null,
		color: string | null,
		add: boolean
	): SVGElement[] {
		if (!this.svg || typeof this.svg.querySelectorAll !== 'function') return [];
		const escapedId = targetId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
		const elements = Array.from(this.svg.querySelectorAll<SVGElement>(`[data-id="${escapedId}"]`));
		const classes = classStr ? classStr.split(/\s+/).filter(Boolean) : [];
		for (const el of elements) {
			for (const cls of classes) {
				add ? el.classList?.add?.(cls) : el.classList?.remove?.(cls);
			}
			if (color) {
				const style = el.style;
				add ? style?.setProperty?.('--custom-hover-color', color) : style?.removeProperty?.('--custom-hover-color');
			}
		}
		return elements;
	}

	private clearHighlightElements(): void {
		if (!this.currentTarget) return;

		this.applyHighlightToElements(this.currentTarget.id, this.currentClass, this.currentColor, false);

		this.clearLinkedElements();
		this.linkedIds = null;
		this.currentTarget = null;
		this.currentClass = null;
		this.currentColor = null;
	}

	clear(): void {
		this.externalTarget = null;
		this.clearHighlightElements();
	}

	refresh(tool: ITool | null): void {
		if (!this.currentTarget || !this.currentClass) return;

		const ctx = this.getToolContext();
		const exists =
			this.currentTarget.id === 'origin' ||
			this.currentTarget.id === 'axis_x' ||
			this.currentTarget.id === 'axis_y' ||
			ctx.sketch.isFixedReference(this.currentTarget.id) ||
			ctx.sketch.points.has(this.currentTarget.id) ||
			ctx.sketch.lines.has(this.currentTarget.id) ||
			ctx.sketch.circles.has(this.currentTarget.id) ||
			ctx.sketch.arcs.has(this.currentTarget.id) ||
			ctx.sketch.ellipses?.has(this.currentTarget.id) ||
			ctx.sketch.ellipticalArcs?.has(this.currentTarget.id) ||
			ctx.sketch.splines.has(this.currentTarget.id) ||
			ctx.sketch.texts?.has(this.currentTarget.id) ||
			ctx.sketch.constraints.has(this.currentTarget.id);

		if (!exists) {
			this.clear();
			return;
		}

		const isExternal = this.externalTarget?.id === this.currentTarget.id;
		if (!isExternal) {
			if (!tool || !tool.isHighlightEnabled || !tool.isHighlightEnabled()) {
				this.clearHighlightElements();
				return;
			}

			if (tool.canHighlight && !tool.canHighlight(this.currentTarget)) {
				this.clearHighlightElements();
				return;
			}
		}

		this.showCurrentHighlight();
	}

	getHoveredTarget(): HoverTarget | null {
		return this.currentTarget;
	}

	getHoveredId(): string | null {
		return this.currentTarget?.id ?? null;
	}
}
