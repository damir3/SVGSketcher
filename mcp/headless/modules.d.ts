/** The geometry kernel, which `npm run build:kernel` makes. This declaration lets the types be checked without it. */
declare module 'sketcher:kernel' {
	const start: (options: { module_or_path: Uint8Array }) => Promise<unknown>;
	export default start;
}
