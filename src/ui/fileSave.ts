interface SavePickerOptions {
	suggestedName: string;
	types: { accept: Record<string, string[]> }[];
}

type SavePickerWindow = Window & {
	showSaveFilePicker?: (options: SavePickerOptions) => Promise<FileSystemFileHandle>;
};

export interface SavedFile {
	name: string;
	/** Writes to the same file again. Missing for a download: where it went and under what name is not known. */
	handle?: FileSystemFileHandle;
}

let picking = false;

/**
 * Whether the browser can ask for a name and a folder, and tell the name. Safari and Firefox only download,
 * and so do some browsers on Chromium, such as Brave.
 */
export function canAskWhereToSave(): boolean {
	if (!(window as SavePickerWindow).showSaveFilePicker) return false;
	try {
		// A frame of another site is not allowed to ask. It cannot read the address of the page either.
		void window.top?.location.href;
		return true;
	} catch {
		return false;
	}
}

/** A field for the file name, for browsers that would not tell the name the user chose. */
export function fileNameField(): string {
	if (canAskWhereToSave()) return '';
	return `
		<label class="svg-export-row">
			File name
			<input type="text" name="fileName" autocomplete="off" spellcheck="false" pattern=".*\\S.*" required />
		</label>`;
}

/** The name of a document as a file name, without what file systems do not allow in it. */
export function toFileName(documentName: string, extension: string): string {
	let name = documentName.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').trim();
	if (name.toLowerCase().endsWith(`.${extension}`)) name = name.slice(0, -extension.length - 1).trim();
	return `${name || 'Untitled'}.${extension}`;
}

/** Asks where to save, or downloads the file in browsers that cannot ask. Returns nothing if the user cancels. */
export async function saveFile(content: string, name: string, type: string): Promise<SavedFile | undefined> {
	if (picking) return undefined;
	const picker = (window as SavePickerWindow).showSaveFilePicker;
	if (picker && canAskWhereToSave()) {
		let handle: FileSystemFileHandle | undefined;
		picking = true;
		try {
			const extension = name.slice(name.lastIndexOf('.'));
			handle = await picker.call(window, { suggestedName: name, types: [{ accept: { [type]: [extension] } }] });
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') return undefined;
			// The browser may still refuse to ask. It can download.
		} finally {
			picking = false;
		}
		if (handle) {
			await writeFile(handle, content);
			return { name: handle.name, handle };
		}
	}
	downloadFile(content, name, type);
	return { name };
}

/** Replaces the contents of a file the user chose before. The browser may ask the user for permission. */
export async function writeFile(handle: FileSystemFileHandle, content: string): Promise<void> {
	const stream = await handle.createWritable();
	await stream.write(content);
	await stream.close();
}

function downloadFile(content: string, name: string, type: string): void {
	const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
	const link = document.createElement('a');
	link.href = url;
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
