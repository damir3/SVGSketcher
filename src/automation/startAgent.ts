import type { Viewport } from '../canvas/viewport';
import { AgentConnection } from './agentConnection';
import { AgentPanel } from './agentPanel';
import { createCommands } from './commands';
import type { AutomationHost } from './host';
import { decodeImage } from './images';
import { takeScreenshot } from './screenshot';

/** What the application gives to be driven by an agent. */
export interface AgentTarget
	extends Omit<AutomationHost, 'tabVisible' | 'confirmReplace' | 'viewportState' | 'screenshot' | 'loadImage'> {
	readonly viewport: Viewport;
	showToast(message: string, durationMs?: number): void;
}

const refusalMs = 10_000;

function tabStorage(): Storage | undefined {
	try {
		return sessionStorage;
	} catch {
		return undefined;
	}
}

/** Lets an agent on this computer work in the tab, once the user gives its connection code. */
export function startAgent(target: AgentTarget): void {
	const { sketch, viewport } = target;
	const host: AutomationHost = {
		...target,
		tabVisible: () => document.visibilityState === 'visible',
		confirmReplace: question => panel.confirmReplace(question),
		viewportState: () => viewport.getState(),
		screenshot: (options, draft) => takeScreenshot(sketch, viewport, options, draft),
		loadImage: decodeImage,
	};
	const connection = new AgentConnection({
		execute: createCommands(host),
		changed: () => panel.refresh(),
		refused: message => target.showToast(message, refusalMs),
		storage: tabStorage(),
	});
	const panel = new AgentPanel(connection, () => sketch.historyLabels());

	window.addEventListener('focus', () => connection.focus());
	window.addEventListener('hashchange', () => panel.readLink());
	connection.resume();
	panel.readLink();
}
