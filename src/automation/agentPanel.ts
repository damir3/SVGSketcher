import type { AgentConnection, AgentConnectionState } from './agentConnection';
import { connectionCode, linkMark, readConnectionCode } from './protocol';

const stateLabels: Record<Exclude<AgentConnectionState, 'off'>, string> = {
	connecting: 'Connecting to the agent…',
	connected: 'An agent is connected',
	waiting: 'Waiting for the agent',
};

const connectedNote = 'Undo takes back the changes of the agent like your own.';
const waitingNote = 'The agent does not answer. This tab connects by itself once the agent is there.';
/** Browsers guard this computer from sites on the web, each in its own way. */
const webNote =
	' If the browser asks whether this site may access other apps and services on this device, allow it. ' +
	'If it does not ask, use Chrome, or run SVG Sketcher on this computer.';

const shownEdits = 8;

function dialog(className: string, titleId: string, content: string): HTMLDialogElement {
	const element = document.createElement('dialog');
	element.className = className;
	element.setAttribute('aria-labelledby', titleId);
	element.innerHTML = content;
	document.body.appendChild(element);
	// Canvas shortcuts must not react to keys pressed in the dialog.
	element.addEventListener('keydown', e => e.stopPropagation());
	return element;
}

/** Asks before an agent may connect, and shows in the header that one is. */
export class AgentPanel {
	private readonly connection: Pick<AgentConnection, 'state' | 'connect' | 'disconnect'>;
	private readonly edits: () => readonly string[];
	private readonly menuItem: HTMLButtonElement;
	private readonly indicator: HTMLButtonElement;
	private readonly dialog: HTMLDialogElement;
	private readonly field: HTMLInputElement;
	private readonly error: HTMLElement;
	/** The user has just given a code and waits for the outcome. */
	private asked = false;

	constructor(
		connection: Pick<AgentConnection, 'state' | 'connect' | 'disconnect'>,
		/** What agents changed in the sketch, the latest first. */
		edits: () => readonly string[]
	) {
		this.connection = connection;
		this.edits = edits;
		this.menuItem = document.querySelector<HTMLButtonElement>('#btn-agent')!;
		this.indicator = document.querySelector<HTMLButtonElement>('#agent-status')!;
		this.dialog = dialog(
			'svg-export-dialog agent-dialog',
			'agent-title',
			`<form method="dialog">
				<h2 id="agent-title"></h2>
				<div class="agent-connect">
					<p>An agent on this computer can then read and change this sketch. Paste the connection code or the link that it gave you.</p>
					<label class="svg-export-row">
						Connection code
						<input type="text" name="code" autocomplete="off" spellcheck="false" aria-describedby="agent-error" />
					</label>
					<p class="agent-hint">An AI agent that controls this browser needs no code. Close this dialog and ask it to run <code>svgSketcher.help()</code> on this page.</p>
					<p id="agent-error" class="agent-error" role="alert" hidden></p>
				</div>
				<div class="agent-connected">
					<p></p>
					<ul></ul>
				</div>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" data-action="close"></button>
					<button type="button" class="btn-header danger" data-action="disconnect">Disconnect</button>
					<button type="submit" class="btn-header primary">Connect</button>
				</div>
			</form>`
		);
		this.field = this.dialog.querySelector('input')!;
		this.error = this.dialog.querySelector('#agent-error')!;
		this.field.addEventListener('input', () => this.showError(''));
		this.dialog.querySelector('form')!.addEventListener('submit', e => {
			e.preventDefault();
			const code = readConnectionCode(this.field.value);
			if (!code) {
				this.showError('This is not a connection code. Paste the code or the link that the agent gave you.');
				this.field.focus();
				return;
			}
			this.dialog.close();
			this.asked = true;
			this.connection.connect(code);
		});
		this.action('close').addEventListener('click', () => this.dialog.close());
		this.action('disconnect').addEventListener('click', () => {
			this.dialog.close();
			this.connection.disconnect();
		});
		this.dialog.addEventListener('close', () => {
			this.field.value = '';
		});
		this.menuItem.addEventListener('click', () => this.open());
		this.indicator.addEventListener('click', () => this.open());
		this.refresh();
	}

	/** Takes the code of a connection link off the address, and asks whether to use it. */
	readLink(): void {
		if (!location.hash.startsWith(linkMark)) return;
		const code = readConnectionCode(location.hash);
		history.replaceState(history.state, '', location.pathname + location.search);
		if (code) this.open(connectionCode(code));
	}

	refresh(): void {
		const { state } = this.connection;
		this.menuItem.lastChild!.textContent = state === 'off' ? 'Connect Agent…' : 'Agent…';
		this.indicator.hidden = state === 'off';
		if (state === 'off') return;
		this.indicator.dataset.state = state;
		this.indicator.title = stateLabels[state];
		this.indicator.setAttribute('aria-label', stateLabels[state]);
		if (state === 'connecting') return;
		const told = this.dialog.open && this.dialog.dataset.state === 'waiting';
		// An open dialog keeps the agent from changing the sketch.
		if (state === 'connected' && told) this.dialog.close();
		if (state === 'waiting' && this.asked && !this.dialog.open) this.open();
		this.asked = false;
	}

	/** Asks whether an agent may replace a sketch with unsaved changes. */
	confirmReplace(question: string): Promise<boolean> {
		const element = dialog(
			'confirm-delete-dialog',
			'agent-replace-title',
			`<div class="confirm-delete-content">
				<h2 id="agent-replace-title">Replace This Sketch?</h2>
				<p></p>
				<div class="confirm-delete-actions">
					<button type="button" class="btn-header" data-choice="keep" autofocus>Keep This Sketch</button>
					<button type="button" class="btn-header danger" data-choice="replace">Replace</button>
				</div>
			</div>`
		);
		element.querySelector('p')!.textContent = question;
		return new Promise(resolve => {
			element.querySelectorAll('button').forEach(button => {
				button.addEventListener('click', () => element.close(button.dataset.choice));
			});
			element.addEventListener('close', () => {
				element.remove();
				resolve(element.returnValue === 'replace');
			});
			element.showModal();
		});
	}

	private action(name: string): HTMLButtonElement {
		return this.dialog.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!;
	}

	/** With a code, it is for a new connection. Without one it shows the connection there is. */
	private open(code = ''): void {
		const { state } = this.connection;
		const connecting = state === 'off' || code !== '';
		this.dialog.dataset.state = connecting ? 'off' : state;
		this.dialog.querySelector('h2')!.textContent = connecting
			? 'Connect Agent'
			: stateLabels[state as keyof typeof stateLabels];
		this.dialog.querySelector<HTMLElement>('.agent-connect')!.hidden = !connecting;
		const connected = this.dialog.querySelector<HTMLElement>('.agent-connected')!;
		connected.hidden = connecting;
		connected.querySelector('p')!.textContent =
			state === 'waiting' ? waitingNote + (location.protocol === 'https:' ? webNote : '') : connectedNote;
		this.dialog.querySelector<HTMLElement>('[type="submit"]')!.hidden = !connecting;
		this.action('disconnect').hidden = connecting;
		this.action('close').textContent = connecting ? 'Cancel' : 'Close';
		this.field.value = code;
		this.showError('');
		this.dialog.querySelector('ul')!.replaceChildren(
			...this.edits()
				.slice(0, shownEdits)
				.map(label => {
					const item = document.createElement('li');
					item.textContent = label;
					return item;
				})
		);
		if (!this.dialog.open) this.dialog.showModal();
		if (!connecting) this.action('close').focus();
		else if (code) this.dialog.querySelector<HTMLElement>('[type="submit"]')!.focus();
		else this.field.focus();
	}

	private showError(message: string): void {
		this.error.textContent = message;
		this.error.hidden = !message;
		this.field.setAttribute('aria-invalid', String(Boolean(message)));
	}
}
