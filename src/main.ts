import { startSketcher } from './app';
import { startAgent } from './automation/startAgent';

/** Set by vite.config.ts from the git history. */
declare const __APP_VERSION__: string;

const started = startSketcher({ svgAction: 'save', version: __APP_VERSION__, agent: startAgent });
// The tools for agents come once the kernel is loaded.
document.modelContext?.waitForToolsUntil?.(started);
