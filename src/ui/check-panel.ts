import type { GapRange } from '../automation/sketchCheck';
import type { SketchDocument } from '../model/sketch';
import type { SketchRevision } from '../model/sketchRevision';
import { ICONS } from './icons';
import { escapeHtml } from './panels/inspector/inlineValueControl';
import { listProblems, type Problem } from './problemList';

/** After a change, wait for this long without another one. */
const RECHECK_DELAY_MS = 300;
/** A check that takes longer than this waits for the user to ask for it. */
const MAX_AUTO_CHECK_MS = 150;
/** The usual smallest gap, in millimeters. Points at one place are not worth telling unless the user asks for it. */
const SMALLEST_GAP = 1e-3;
/** Of each kind. The rest shows up as these get fixed. */
const MAX_ROWS = 40;

export interface CheckPanelHost {
	sketch: SketchDocument;
	revision: SketchRevision;
	/** Whether the user is in the middle of drawing or dragging something. */
	isBusy(): boolean;
	/** Selects a problem and brings it into view. */
	show(problem: Problem): void;
}

/** What is wrong with the sketch, as a list above the inspector. It follows the sketch while it is open. */
export class CheckPanel {
	private readonly container: HTMLElement;
	private readonly host: CheckPanelHost;
	private problems: Problem[] = [];
	/** Without an end, it goes by the sketch. */
	private gaps: GapRange = {};
	private shown = { from: '', to: '' };
	private current = '';
	private version = '';
	private duration = 0;
	private timer: ReturnType<typeof setTimeout> | undefined;

	constructor(container: HTMLElement, host: CheckPanelHost) {
		this.container = container;
		this.host = host;
		container.addEventListener('click', event => {
			const button = (event.target as Element).closest<HTMLElement>('button');
			if (!button) return;
			if (button.dataset.action === 'close') this.close();
			else if (button.dataset.action === 'check') this.check();
			else if (button.dataset.problem) this.showProblem(button);
		});
		container.addEventListener('change', event => {
			if ((event.target as Element).closest('.check-gaps')) this.readGaps();
		});
		container.addEventListener('focusin', event => {
			const field = event.target as HTMLInputElement;
			if (!field.closest('.check-gaps')) return;
			// Only now: the click that gave it the focus puts the caret somewhere after this.
			setTimeout(() => {
				if (field === document.activeElement) field.select();
			}, 0);
		});
		host.sketch.onChange(() => this.scheduleCheck());
	}

	get isOpen(): boolean {
		return !this.container.hidden;
	}

	open(): void {
		if (!this.isOpen) this.renderFrame();
		this.container.hidden = false;
		this.current = '';
		this.check();
	}

	close(): void {
		clearTimeout(this.timer);
		this.container.hidden = true;
		this.container.innerHTML = '';
	}

	private scheduleCheck(): void {
		if (!this.isOpen) return;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			if (this.host.isBusy()) this.scheduleCheck();
			else if (this.host.revision.version === this.version) return;
			else if (this.duration <= MAX_AUTO_CHECK_MS) this.check();
			else this.container.querySelector<HTMLElement>('.check-stale')!.hidden = false;
		}, RECHECK_DELAY_MS);
	}

	/** What stays while the list changes, so that a click on it is not lost and a field keeps the focus. */
	private renderFrame(): void {
		const field = (name: string, label: string) =>
			`<input class="pattern-num-input" type="text" inputmode="decimal" name="${name}" aria-label="${label}" autocomplete="off" />`;
		this.container.innerHTML = `
			<div class="check-header">
				<span class="panel-card-icon" aria-hidden="true">${ICONS.check}</span>
				<h2 id="check-title">Check Sketch</h2>
				<span class="val-badge check-count" hidden></span>
				<button type="button" class="btn-modal-close" data-action="close" title="Close" aria-label="Close">
					<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
				</button>
			</div>
			<div class="check-gaps" title="Smaller gaps count as joined, larger ones as intended. Clear a field for its usual value.">
				Gaps from ${field('from', 'Smallest gap, mm')} to ${field('to', 'Largest gap, mm')} mm
			</div>
			<p class="check-stale" hidden>The sketch has changed. <button type="button" class="btn-insp-clear-selection" data-action="check">Check Again</button></p>
			<div class="check-list"></div>`;
	}

	private gapField(name: 'from' | 'to'): HTMLInputElement {
		return this.container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
	}

	/** Puts the gaps in use into the fields, but not over what is being typed. */
	private showGaps(near: number): void {
		const values = { from: this.gaps.from ?? SMALLEST_GAP, to: this.gaps.to ?? Number(near.toPrecision(2)) };
		for (const name of ['from', 'to'] as const) {
			const field = this.gapField(name);
			if (field === document.activeElement && field.value !== this.shown[name]) continue;
			this.shown[name] = field.value = String(values[name]);
			field.setAttribute('aria-invalid', 'false');
		}
	}

	private readGaps(): void {
		const read = (name: 'from' | 'to') => {
			const text = this.gapField(name).value.trim();
			// The usual value goes on following the sketch until the user changes it.
			if (!text || text === this.shown[name]) return text ? this.gaps[name] : undefined;
			return Number(text.replace(',', '.'));
		};
		const [from, to] = [read('from'), read('to')];
		const wrongFrom = from !== undefined && !(from >= 0 && from < Infinity);
		const wrongTo = to !== undefined && !(to > 0 && to < Infinity && to >= (wrongFrom ? 0 : (from ?? SMALLEST_GAP)));
		this.gapField('from').setAttribute('aria-invalid', String(wrongFrom));
		this.gapField('to').setAttribute('aria-invalid', String(wrongTo));
		if (wrongFrom || wrongTo) return;
		this.gaps = { from, to };
		this.shown = { from: this.gapField('from').value, to: this.gapField('to').value };
		this.check();
	}

	private showProblem(button: HTMLElement): void {
		const problem = this.problems[Number(button.dataset.problem)];
		this.current = keyOf(problem);
		this.container.querySelectorAll('.check-row').forEach(row => {
			row.setAttribute('aria-current', String(row === button));
		});
		this.host.show(problem);
	}

	private check(): void {
		clearTimeout(this.timer);
		const { sketch, revision } = this.host;
		this.version = revision.version;
		const start = performance.now();
		const { groups, notes, near } = listProblems(sketch, { ...this.gaps, from: this.gaps.from ?? SMALLEST_GAP });
		this.duration = performance.now() - start;

		const list = this.container.querySelector<HTMLElement>('.check-list')!;
		const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
		const focusedRow = focused?.dataset.problem;
		const scroll = list.scrollTop;
		const count = groups.reduce((sum, { problems }) => sum + problems.length, 0);
		this.problems = [];
		const row = (problem: Problem) => {
			const index = this.problems.push(problem) - 1;
			return `
				<button type="button" class="check-row" data-problem="${index}" aria-current="${keyOf(problem) === this.current}">
					${escapeHtml(problem.text)}${problem.detail ? `<small>${escapeHtml(problem.detail)}</small>` : ''}
				</button>`;
		};
		const badge = this.container.querySelector<HTMLElement>('.check-count')!;
		badge.hidden = !count;
		badge.textContent = String(count);
		this.container.querySelector<HTMLElement>('.check-stale')!.hidden = true;
		this.showGaps(near);
		list.innerHTML = `
				${count || notes.length ? '' : '<p>No problems found.</p>'}
				${groups
					.map(
						({ title, hint, problems }) => `
				<section>
					<h3>${title} (${problems.length})</h3>
					<p>${hint}</p>
					${problems.slice(0, MAX_ROWS).map(row).join('')}
					${problems.length > MAX_ROWS ? `<p>…and ${problems.length - MAX_ROWS} more</p>` : ''}
				</section>`
					)
					.join('')}
				${notes.map(note => `<p>${note}</p>`).join('')}`;
		list.scrollTop = scroll;
		if (focused) {
			const rows = this.container.querySelectorAll<HTMLElement>('.check-row');
			const next = focusedRow === undefined ? undefined : rows[Math.min(Number(focusedRow), rows.length - 1)];
			(next ?? this.container.querySelector<HTMLElement>('[data-action="close"]'))?.focus();
		}
	}
}

const keyOf = ({ text, entities }: Problem) => `${text} ${entities.map(({ id }) => id).join(' ')}`;
