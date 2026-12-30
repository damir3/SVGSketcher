import {
	bindInlineValueControl,
	escapeHtml,
	renderInlineValueControl,
	type InlineValueControlOptions,
} from '../inspector/inlineValueControl';
import { isAnnotationEnabled } from '../../../settings/preferences';
import { captionParts, setDimensionCaption } from '../../../model/dimensionCaption';
import type { InspectorContext, ISidebarPanel } from '../inspector/types';
import type { BaseConstraint } from '../../../solver/constraints/base';
import type { ConstraintType } from '../../../solver/types';
import type {
	ConstraintPanelOptions,
	ConstraintSegmentedControl,
	ConstraintFieldConfig,
	ConstraintCheckboxConfig,
} from './types';

const CONSTRAINT_ICON_NAMES: Partial<Record<ConstraintType, string>> = {
	fixed: 'fixed',
	coincident: 'coincident',
	horizontal: 'horizontal',
	vertical: 'vertical',
	distance: 'distance',
	point_to_line_distance: 'distance',
	angle: 'angle',
	radius: 'circle',
	equal_length: 'equal',
	equal_radius: 'equal',
	parallel: 'parallel',
	collinear: 'collinear',
	perpendicular: 'perpendicular',
	tangent_line_circle: 'tangent',
	tangent_circle_circle: 'tangent',
	concentric: 'concentric',
	point_on_line: 'pointOnLine',
	point_on_circle: 'pointOnLine',
	point_on_ellipse: 'pointOnLine',
	point_on_spline: 'pointOnLine',
	midpoint: 'midpoint',
	symmetry: 'symmetry',
	circular_pattern: 'circular_pattern',
	rectangular_pattern: 'rectangular_pattern',
	offset: 'offsetOneSide',
	center_mark: 'centerline',
};

export class ConstraintPanel implements ISidebarPanel {
	private options: ConstraintPanelOptions;

	constructor(options: ConstraintPanelOptions | BaseConstraint) {
		if ('constraint' in options) {
			this.options = options;
		} else {
			this.options = { constraint: options };
		}
	}

	/** What a dimension says around its value. */
	private captionFields(): ConstraintFieldConfig[] {
		const { constraint, dimension } = this.options;
		// What is written can be changed even with dimension text off in Settings.
		if (!constraint.caption && !(dimension && isAnnotationEnabled('dimensionText'))) return [];
		const labels = { before: 'Before', after: 'After', below: 'Below' };
		const placeholders = { before: 'e.g. 2×', after: 'e.g. H7', below: 'Second line' };
		return captionParts.map(part => ({
			id: `insp-caption-${part}-${constraint.id}`,
			label: labels[part],
			type: 'text',
			wide: true,
			placeholder: placeholders[part],
			getValue: () => constraint.caption?.[part] ?? '',
			onChange: (value, { sketch }) => setDimensionCaption(sketch, constraint, { [part]: String(value) }),
		}));
	}

	private collectOptions<K extends 'segmentedControls' | 'fields' | 'checkboxes'>(
		key: K
	): NonNullable<ConstraintPanelOptions[K]> {
		return [...(this.options[key] ?? []), ...(this.options.sections?.flatMap(s => s[key] ?? []) ?? [])] as NonNullable<
			ConstraintPanelOptions[K]
		>;
	}

	private renderSegmentedControl(sc: ConstraintSegmentedControl, globalIdx: number, context: InspectorContext): string {
		if (sc.isVisible && !sc.isVisible(context)) return '';
		const current = sc.getCurrent(context);
		return `
			<div class="pattern-param-row">
				<label class="pattern-param-label">${sc.label}</label>
				<div class="pattern-segmented-control" role="group" aria-label="${sc.label}">
					${sc.options
						.map(
							opt => `
						<button type="button" class="seg-btn insp-cpanel-seg-btn ${opt.id === current ? 'active' : ''}" data-ctrl-idx="${globalIdx}" data-opt-id="${opt.id}" aria-pressed="${opt.id === current}">${opt.label}</button>
					`
						)
						.join('')}
				</div>
			</div>
		`;
	}

	private renderField(f: ConstraintFieldConfig, context: InspectorContext): string {
		if (f.isVisible && !f.isVisible(context)) return '';
		const val = f.getValue(context);
		const type = f.type ?? 'number';
		const minAttr = f.min !== undefined ? `min="${f.min}"` : '';
		const maxAttr = f.max !== undefined ? `max="${f.max}"` : '';
		const stepAttr = f.step !== undefined ? `step="${f.step}"` : '';
		return `
			<div class="pattern-param-row">
				<label class="pattern-param-label" for="${f.id}">${f.label}</label>
				<div class="pattern-input-suffix-wrapper">
					<input type="${type}" id="${f.id}" value="${escapeHtml(String(val))}" ${minAttr} ${maxAttr} ${stepAttr}${f.placeholder ? ` placeholder="${escapeHtml(f.placeholder)}"` : ''} class="pattern-num-input${f.wide ? ' pattern-text-input' : ''}" />
					${f.unit ? `<span class="pattern-input-suffix">${f.unit}</span>` : ''}
				</div>
			</div>
		`;
	}

	private renderCheckbox(cb: ConstraintCheckboxConfig, context: InspectorContext): string {
		if (cb.isVisible && !cb.isVisible(context)) return '';
		const isChecked = cb.isChecked(context);
		const hintStr = cb.hint ? cb.hint(context) : '';
		return `
			<div class="pattern-param-row pattern-suppress-row">
				<label class="pattern-checkbox-label">
					<input type="checkbox" id="${cb.id}" ${isChecked ? 'checked' : ''} />
					<span>${cb.label}</span>
				</label>
				${hintStr ? `<span class="pattern-suppress-count">${hintStr}</span>` : ''}
			</div>
		`;
	}

	render(context: InspectorContext): string {
		const c = this.options.constraint;
		const title =
			typeof this.options.title === 'function' ? this.options.title(context) : (this.options.title ?? c.name);

		const explicitIconName =
			typeof this.options.iconName === 'function' ? this.options.iconName(context) : this.options.iconName;
		const iconName = explicitIconName ?? CONSTRAINT_ICON_NAMES[c.type] ?? c.type;
		const iconHtml =
			iconName && context.getIcon
				? context.getIcon(iconName) || context.getIcon(iconName.replace(/_([a-z])/g, (_, g) => g.toUpperCase()))
				: '';

		// Delete button
		let deleteButtonHtml = '';
		if (this.options.deleteButton) {
			const isVisible = this.options.deleteButton.isVisible ? this.options.deleteButton.isVisible(context) : true;
			if (isVisible) {
				const deleteIcon = context.getIcon ? context.getIcon('delete') : '';
				const label = this.options.deleteButton.label ?? 'Delete Constraint';
				deleteButtonHtml = `
					<div style="margin-bottom: var(--inspector-divider-gap, 8px);">
						<button type="button" class="btn-sidebar-delete-constraint" data-delete-id="${c.id}" style="width: 100%; padding: 6px 10px; font-size: 12px; font-weight: 600; color: var(--cad-red); background: var(--cad-red-subtle); border: 1px solid var(--cad-red-border-soft); border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;">
							${deleteIcon} ${label}
						</button>
					</div>
				`;
			}
		}

		// Controls inside params card
		let paramsInnerHtml = '';
		let segCtrlCounter = 0;
		const renderSeg = (items?: ConstraintPanelOptions['segmentedControls']) =>
			(items ?? []).map(sc => this.renderSegmentedControl(sc, segCtrlCounter++, context)).join('');
		const renderFields = (items?: ConstraintPanelOptions['fields']) =>
			(items ?? []).map(f => this.renderField(f, context)).join('');
		const renderCheckboxes = (items?: ConstraintPanelOptions['checkboxes']) =>
			(items ?? []).map(cb => this.renderCheckbox(cb, context)).join('');

		// Top-level Segmented controls
		paramsInnerHtml += renderSeg(this.options.segmentedControls);

		// Dimension row
		if (this.options.dimension) {
			const dim = this.options.dimension;
			const isVisible = dim.isVisible ? dim.isVisible(context) : true;
			if (isVisible) {
				const isDisabled = dim.isDisabled ? dim.isDisabled(context) : false;
				if (isDisabled) {
					if (dim.disabledContent) {
						paramsInnerHtml += dim.disabledContent(context);
					}
				} else {
					paramsInnerHtml += renderInlineValueControl(this.createDimensionControlOptions(context, dim));
				}
			}
		}

		// Top-level Fields
		paramsInnerHtml += renderFields(this.options.fields);
		paramsInnerHtml += renderFields(this.captionFields());

		// Sections
		for (const section of this.options.sections ?? []) {
			if (section.title) {
				paramsInnerHtml += `
						<div style="font-size: 11px; font-weight: 600; color: var(--text-secondary); margin-top: 6px; margin-bottom: 2px;">${section.title}</div>
					`;
			}
			paramsInnerHtml += renderSeg(section.segmentedControls);
			paramsInnerHtml += renderFields(section.fields);
			paramsInnerHtml += renderCheckboxes(section.checkboxes);
		}

		// Top-level Checkboxes
		paramsInnerHtml += renderCheckboxes(this.options.checkboxes);

		// Extra content (if any)
		if (this.options.extraContent) {
			paramsInnerHtml += this.options.extraContent.render(context);
		}

		const paramsCardHtml =
			paramsInnerHtml.trim().length > 0 ? `<div class="panel-params-list in-inspector">${paramsInnerHtml}</div>` : '';

		// Read-only rows
		const rowsHtml = (this.options.rows ?? [])
			.filter(r => (r.isVisible ? r.isVisible(context) : true))
			.map(
				r => `
			<div class="inspector-row"><span>${r.label}</span> <strong>${r.getValue(context)}</strong></div>
		`
			)
			.join('');

		const relatedPrimitives = context.sketch.getEntitiesForConstraint(c, 'sources');
		const primitivesHtml = context.renderPrimitivesSublist(relatedPrimitives);

		return `
			<div class="inspector-card">
				<div class="inspector-card-title">
					${iconHtml ? `<span class="panel-card-icon">${iconHtml}</span>` : ''}
					<span>${title}</span>
				</div>
				${deleteButtonHtml}
				${paramsCardHtml}
				${rowsHtml}
				${primitivesHtml}
			</div>
		`;
	}

	bindEvents(container: HTMLElement, context: InspectorContext): void {
		const c = this.options.constraint;

		// Delete button event
		if (this.options.deleteButton) {
			container
				.querySelectorAll<HTMLButtonElement>(`.btn-sidebar-delete-constraint[data-delete-id="${c.id}"]`)
				.forEach(btn => {
					btn.addEventListener('click', e => {
						e.stopPropagation();
						this.options.deleteButton!.onDelete(context);
					});
				});
		}

		// Segmented controls events
		const allSegmentedControls = this.collectOptions('segmentedControls');
		if (allSegmentedControls.length > 0) {
			container.querySelectorAll<HTMLButtonElement>('.insp-cpanel-seg-btn').forEach(btn => {
				btn.addEventListener('click', () => {
					const ctrlIdxStr = btn.getAttribute('data-ctrl-idx');
					const optId = btn.getAttribute('data-opt-id');
					if (ctrlIdxStr !== null && optId !== null) {
						const ctrlIdx = parseInt(ctrlIdxStr, 10);
						const sc = allSegmentedControls[ctrlIdx];
						if (sc) {
							sc.onSelect(optId, context);
						}
					}
				});
			});
		}

		// Dimension inline edit events
		if (this.options.dimension) {
			const dim = this.options.dimension;
			const isVisible = dim.isVisible ? dim.isVisible(context) : true;
			const isDisabled = dim.isDisabled ? dim.isDisabled(context) : false;
			if (isVisible && !isDisabled) {
				bindInlineValueControl(container, context, this.createDimensionControlOptions(context, dim));
			}
		}

		// Fields events
		const allFields = [...this.collectOptions('fields'), ...this.captionFields()];
		for (const f of allFields) {
			const input = container.querySelector<HTMLInputElement>(`#${f.id}`);
			if (!input) continue;

			const bindFieldEvent = (eventName: 'input' | 'change', handler?: (val: any, ctx: InspectorContext) => void) => {
				if (!handler) return;
				input.addEventListener(eventName, () => {
					const val = f.type === 'number' || f.type === undefined ? parseFloat(input.value) : input.value;
					if (!f.wide || !context.withoutSidebarRender) {
						handler(val, context);
						return;
					}
					// Drawing the panel anew here would lose the next field that Tab or a click goes to.
					context.withoutSidebarRender(() => handler(val, context));
					input.value = String(f.getValue(context));
				});
			};
			bindFieldEvent('input', f.onInput);
			bindFieldEvent('change', f.onChange);
		}

		// Checkboxes events
		for (const cb of this.collectOptions('checkboxes')) {
			const input = container.querySelector<HTMLInputElement>(`#${cb.id}`);
			if (!input) continue;

			input.addEventListener('change', () => {
				cb.onChange(input.checked, context);
			});
		}

		// Extra content events
		if (this.options.extraContent?.bindEvents) {
			this.options.extraContent.bindEvents(container, context);
		}
	}

	private getDimensionEditInfo(context: InspectorContext): {
		unit: string;
		displayMode?: 'radius' | 'diameter';
		isAngle: boolean;
		initialValue: string;
	} {
		const c = this.options.constraint as any;
		const isDistance = 'targetDistance' in c;
		const isAngle = 'targetAngle' in c;
		let displayMode: 'radius' | 'diameter' | undefined;
		if (!isDistance && !isAngle) {
			const isCircle = context.sketch.circles.has(c.circleId);
			displayMode = c.displayMode ?? (isCircle ? 'diameter' : 'radius');
		}
		const curVal = isDistance
			? c.targetDistance
			: isAngle
				? c.targetAngle
				: displayMode === 'diameter'
					? c.targetRadius * 2
					: c.targetRadius;
		const unit = isAngle ? '°' : 'mm';
		const displayVal = Number(curVal.toFixed(2)).toString();
		return {
			unit,
			displayMode,
			isAngle,
			initialValue: c.expression ?? displayVal,
		};
	}

	private createDimensionControlOptions(
		context: InspectorContext,
		dim: NonNullable<ConstraintPanelOptions['dimension']>
	): InlineValueControlOptions {
		const c = this.options.constraint;
		const label = typeof dim.label === 'function' ? dim.label(context) : (dim.label ?? 'Distance');
		const info = this.getDimensionEditInfo(context);
		return {
			key: c.id,
			inputId: `insp-dim-input-${c.id}`,
			label,
			unit: info.unit,
			displayAttr: { name: 'data-constraint-id', value: c.id },
			getDisplayValue: () => dim.getValue(context),
			getInitialInputValue: () => this.getDimensionEditInfo(context).initialValue,
			getExpression: () => c.expression,
			validate: val => Number.isFinite(val) && val > 0,
			step: info.isAngle ? 0.5 : 0.1,
			max: info.isAngle ? (c.name.includes('Arc') ? 359.9 : 179.9) : Infinity,
			commit: text =>
				context.sketch.updateDimensionalConstraint(c.id, text, this.getDimensionEditInfo(context).displayMode),
		};
	}
}
