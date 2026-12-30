import { isAnnotationEnabled } from '../../../settings/preferences';
import {
	bindInlineValueControl,
	formatInlineUnitValue,
	renderInlineValueControl,
	type InlineValueControlOptions,
} from '../inspector/inlineValueControl';
import type { InspectorContext } from '../inspector/types';
import type {
	IPrimitivePanel,
	PrimitiveCheckboxConfig,
	PrimitiveFieldConfig,
	PrimitivePanelOptions,
	PrimitivePointLinkConfig,
} from './types';

/** Shows or hides the center lines of a round curve or a point. */
export function createCenterMarkCheckbox(
	targetId: () => string,
	isOffered: (sketch: InspectorContext['sketch']) => boolean = () => true
): PrimitiveCheckboxConfig {
	return {
		id: 'insp-center-mark',
		label: 'Center Mark',
		title: 'Draw center lines through the center',
		// A mark that is there can be taken away even with center marks off in Settings.
		isShown: ({ sketch }) =>
			sketch.hasCenterMark(targetId()) || (isAnnotationEnabled('centerLines') && isOffered(sketch)),
		isChecked: ({ sketch }) => sketch.hasCenterMark(targetId()),
		onChange: (checked, { sketch }) => sketch.setCenterMark(targetId(), checked),
	};
}

export class PrimitivePanel implements IPrimitivePanel {
	private options: PrimitivePanelOptions;

	constructor(options: PrimitivePanelOptions) {
		this.options = options;
	}

	private createFieldControlOptions(f: PrimitiveFieldConfig, context: InspectorContext): InlineValueControlOptions {
		return {
			key: f.id,
			inputId: f.id,
			label: f.label,
			unit: f.unit,
			displayAttr: { name: 'data-field-id', value: f.id },
			getDisplayValue: () => formatInlineUnitValue(f.getValue(context), f.unit),
			getInitialInputValue: () => String(f.getValue(context)),
			validate: f.validate,
			step: f.unit === '°' ? 0.5 : 0.1,
			commit: (_text, val) => {
				const snapshot = context.sketch.takeSnapshot();
				const result = f.onCommit?.(val, context);
				if (result === false) return false;
				context.sketch.pushSnapshot(snapshot);
				return true;
			},
		};
	}

	private renderPointLink(link: PrimitivePointLinkConfig, context: InspectorContext): string {
		const id = link.getPointId();
		if (!context.sketch.points.get(id)) return '';
		// The origin has no inspector to switch to. Sidebar binds the chip click.
		const value =
			id === 'origin'
				? '<strong>Origin</strong>'
				: `<button type="button" class="constraint-entity-chip" data-entity-id="${id}" data-entity-type="point" title="Switch to ${id}">
						<span class="chip-icon">${context.getIcon?.('point') ?? ''}</span>
						<span>${context.sketch.displayName(id)}</span>
					</button>`;
		return `
			<div class="inspector-param-row">
				<span class="inspector-param-label">${link.label}:</span>
				${value}
			</div>
		`;
	}

	private renderCheckbox(checkbox: PrimitiveCheckboxConfig, context: InspectorContext): string {
		if (checkbox.isShown && !checkbox.isShown(context)) return '';
		return `
			<label class="inspector-param-row inspector-checkbox-row"${checkbox.title ? ` title="${checkbox.title}"` : ''}>
				<span class="inspector-param-label">${checkbox.label}:</span>
				<input type="checkbox" id="${checkbox.id}"${checkbox.isChecked(context) ? ' checked' : ''} />
			</label>
		`;
	}

	render(context: InspectorContext): string {
		const title = typeof this.options.title === 'function' ? this.options.title(context) : this.options.title;
		const iconName =
			typeof this.options.iconName === 'function' ? this.options.iconName(context) : this.options.iconName;
		const iconHtml =
			iconName && context.getIcon
				? context.getIcon(iconName) || context.getIcon(iconName.replace(/_([a-z])/g, (_, g) => g.toUpperCase()))
				: '';
		const fields = this.options.fields ?? [];
		const rows = this.options.rows ?? [];
		const constraints = this.options.getConstraints ? this.options.getConstraints(context) : [];
		const constraintsLabel =
			typeof this.options.constraintsLabel === 'function'
				? this.options.constraintsLabel(context)
				: (this.options.constraintsLabel ?? 'this entity');
		const entityIds =
			typeof this.options.entityIds === 'function' ? this.options.entityIds(context) : (this.options.entityIds ?? []);

		const pointLinksHtml = (this.options.pointLinks ?? []).map(link => this.renderPointLink(link, context)).join('');
		const checkboxesHtml = (this.options.checkboxes ?? []).map(box => this.renderCheckbox(box, context)).join('');

		const fieldsHtml =
			fields.length > 0 || pointLinksHtml || checkboxesHtml
				? `
			<div class="panel-params-list in-inspector">
				${fields
					.map(f =>
						f.onCommit
							? renderInlineValueControl(this.createFieldControlOptions(f, context))
							: `<div class="inspector-row"><span>${f.label}:</span> <strong>${formatInlineUnitValue(f.getValue(context), f.unit)}</strong></div>`
					)
					.join('')}
				${pointLinksHtml}
				${checkboxesHtml}
			</div>
		`
				: '';

		const rowsHtml = rows
			.map(
				r => `
			<div class="inspector-row"><span>${r.label}</span> <strong>${r.getValue(context)}</strong></div>
		`
			)
			.join('');

		const constraintsHtml = context.renderConstraintsSublist(constraints, constraintsLabel, entityIds);

		return `
			<div class="inspector-card">
				<div class="inspector-card-title">
					${iconHtml ? `<span class="panel-card-icon">${iconHtml}</span>` : ''}
					${context.nameTitle?.render() ?? `<span>${title}</span>`}
				</div>
				${fieldsHtml}
				${rowsHtml}
				${constraintsHtml}
			</div>
		`;
	}

	bindEvents(container: HTMLElement, context: InspectorContext): void {
		context.nameTitle?.bind(container);
		const fields = this.options.fields ?? [];
		for (const f of fields) {
			if (f.onCommit) {
				bindInlineValueControl(container, context, this.createFieldControlOptions(f, context));
			}
		}
		for (const checkbox of this.options.checkboxes ?? []) {
			const input = container.querySelector<HTMLInputElement>(`#${checkbox.id}`);
			input?.addEventListener('change', () => {
				// The sidebar is not drawn anew while one of its inputs has the focus.
				input.blur();
				checkbox.onChange(input.checked, context);
				context.requestRender?.();
			});
		}
	}
}
