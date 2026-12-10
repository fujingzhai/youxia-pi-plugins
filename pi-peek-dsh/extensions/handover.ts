// Pi tears extensions down before it clears the old chat on /new, /resume, /fork and /reload, then loads them again.
// Restoring the native render at shutdown makes Pi lay out the whole old chat with native cards first: a visible
// flash of expanded cards, slow in long sessions. The outgoing patch stays until the next runtime of this
// extension takes over, with a timer as fallback when none comes (for example after removing the package).

const NATIVE = Symbol.for("pi-peek-dsh.native");
export const HANDOVER_MS = 5000;

type Fn = (...args: any[]) => any;

/** The method under any patch left by an earlier runtime of this extension. */
export function nativeOf<T extends Fn>(method: T): T {
	let current: Fn = method;
	while (typeof (current as { [NATIVE]?: Fn })[NATIVE] === "function") current = (current as { [NATIVE]: Fn })[NATIVE];
	return current as T;
}

/** Mark a patch so the next runtime can find the native method under it. */
export function patched<T extends Fn>(patch: T, native: T): T {
	Object.defineProperty(patch, NATIVE, { value: native });
	return patch;
}

/** Shutdown reasons after which Pi loads this extension again in the same process. */
export function handsOver(event: { reason?: string } | undefined): boolean {
	return event?.reason !== undefined && event.reason !== "quit";
}
