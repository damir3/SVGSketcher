import { escapeHtml } from './inlineValueControl';

export interface SegmentedOption<T extends string = string> {
	id: T;
	label: string;
	iconName?: string;
}

export function renderSegmentedControl(
	{ label, options }: { label: string; options: readonly SegmentedOption[] },
	current: string,
	index: number,
	panel: 'tool' | 'constraint',
	getIcon?: (name: string) => string
): string {
	const buttons = options
		.map(option => {
			const active = option.id === current;
			const caption = escapeHtml(option.label);
			const icon = option.iconName && getIcon?.(option.iconName);
			const id = escapeHtml(option.id);
			const attrs =
				panel === 'constraint'
					? `data-ctrl-idx="${index}" data-opt-id="${id}"`
					: `data-param-idx="${index}" data-seg-id="${id}"`;
			const classes = [
				'seg-btn',
				panel === 'constraint' && 'insp-cpanel-seg-btn',
				icon && 'seg-btn-icon',
				active && 'active',
			]
				.filter(Boolean)
				.join(' ');
			return `<button type="button" class="${classes}" ${attrs} aria-pressed="${active}" title="${caption}" aria-label="${caption}">${icon || caption}</button>`;
		})
		.join('');
	return `
		<div class="pattern-param-row">
			<span class="pattern-param-label">${escapeHtml(label)}</span>
			<div class="pattern-segmented-control" role="group" aria-label="${escapeHtml(label)}">${buttons}</div>
		</div>
	`;
}
