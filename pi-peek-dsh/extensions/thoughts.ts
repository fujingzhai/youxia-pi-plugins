import { AssistantMessageComponent, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import {
	MouseRegion,
	Text,
	replaceControlCharacters,
	stripTerminalSequences,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
	type Component,
} from "@earendil-works/pi-tui";
import { HANDOVER_MS, handsOver, nativeOf, patched } from "./handover.ts";

const thoughtIcon = "💭";
const thoughtPrefixWidth = visibleWidth(thoughtIcon + " ");
export const timerPrefix = "◷ ";

type Message = Parameters<AssistantMessageComponent["updateContent"]>[0];
type Times = Record<number, number>;
type OpenBlock = { index: number; start: number };
type Stream = {
	width: number;
	rawLen: number;
	tailRawStart: number;
	tailLineStart: number;
	tailPrefix: string;
	tailSnap: string;
	lines: string[];
	cursor: number;
	lastStepAt: number;
	lastSecond: number;
	settledMs: number;
	visible: boolean;
};
type Clock = {
	ms: Times;
	open?: OpenBlock;
	streams: Map<number, Stream>;
	expandedTick?: { settledMs: number; lastSecond: number };
};

const entryType = "pi-peek-thought-times";
const STEP_MS = 80;
const TICK_MS = 85;
const HEAD_LIMIT = 1600;
const WINDOW_LIMIT = 4000;
const REBUILD_TAIL = 1200;
const MAX_STREAM_LINES = 240;

export function shortTime(ms: number, whole = false): string {
	if (!whole && ms < 1000) return Math.round(ms) + "ms";
	if (ms < 60000) return (whole ? Math.floor(ms / 1000) : Number((ms / 1000).toFixed(1))) + "s";
	const seconds = Math.floor(ms / 1000);
	const minutes = Math.floor(seconds / 60);
	return (minutes >= 60 ? Math.floor(minutes / 60) + "h " : "") + minutes % 60 + "m " + seconds % 60 + "s";
}

function clip(text: string, width: number) {
	return stripTerminalSequences(truncateToWidth(text, width, "…"));
}

function cleanLine(text: string) {
	return replaceControlCharacters(stripTerminalSequences(text)).replace(/\s+/gu, " ").trim();
}

function rawThinking(message: Message, indexes: number[]): string {
	let out = "";
	for (const index of indexes) {
		const block = message.content[index];
		if (block.type !== "thinking" || block.redacted || !block.thinking) continue;
		out = out ? out + "\n" + block.thinking : block.thinking;
	}
	return out;
}

function headPreview(message: Message, indexes: number[]): string {
	let head = "";
	for (const index of indexes) {
		const block = message.content[index];
		if (block.type !== "thinking" || block.redacted || !block.thinking) continue;
		const rest = HEAD_LIMIT - head.length;
		if (rest <= 0) break;
		const chunk = block.thinking.slice(0, rest);
		head = head ? head + " " + chunk : chunk;
	}
	return cleanLine(head);
}

function splitVisualLines(chunk: string, width: number): string[] {
	if (!chunk || width <= 0) return [];
	const out: string[] = [];
	for (const part of chunk.split(/\r?\n/)) {
		const clean = cleanLine(part);
		if (!clean) continue;
		if (width < 2) {
			out.push(clean);
			continue;
		}
		for (const wrapped of wrapTextWithAnsi(clean, width)) {
			const line = wrapped.trim();
			if (line) out.push(line);
		}
	}
	return out;
}

function rebuildStream(raw: string, width: number, now: number, jumpToEnd: boolean, lastSecond = -1): Stream {
	const base = Math.max(0, raw.length - REBUILD_TAIL);
	const slice = raw.slice(base);
	const lastNl = slice.lastIndexOf("\n");
	const finished = lastNl >= 0 ? splitVisualLines(slice.slice(0, lastNl), width) : [];
	const tail = splitVisualLines(lastNl >= 0 ? slice.slice(lastNl + 1) : slice, width);
	const lines = [...finished, ...tail];
	const tailRawStart = lastNl >= 0 ? base + lastNl + 1 : base;
	return {
		width,
		rawLen: raw.length,
		tailRawStart,
		tailLineStart: finished.length,
		tailPrefix: raw.slice(Math.max(0, tailRawStart - 32), tailRawStart),
		tailSnap: raw.slice(Math.max(0, raw.length - 32)),
		lines,
		cursor: jumpToEnd ? Math.max(0, lines.length - 1) : 0,
		lastStepAt: now,
		lastSecond,
		settledMs: 0,
		visible: true,
	};
}

function syncStream(stream: Stream | undefined, raw: string, width: number, now: number): Stream {
	if (!stream) return rebuildStream(raw, width, now, false);
	if (stream.width !== width) return rebuildStream(raw, width, now, true, stream.lastSecond);
	const snap = raw.slice(Math.max(0, raw.length - 32));
	if (raw.length === stream.rawLen && snap === stream.tailSnap) return stream;
	const prefixOk = raw.length >= stream.tailRawStart &&
		raw.slice(Math.max(0, stream.tailRawStart - 32), stream.tailRawStart) === stream.tailPrefix;
	if (!prefixOk || raw.length - stream.tailRawStart > WINDOW_LIMIT) {
		return rebuildStream(raw, width, now, true, stream.lastSecond);
	}
	const slice = raw.slice(stream.tailRawStart);
	const lastNl = slice.lastIndexOf("\n");
	const finished = lastNl >= 0 ? splitVisualLines(slice.slice(0, lastNl), width) : [];
	const tail = splitVisualLines(lastNl >= 0 ? slice.slice(lastNl + 1) : slice, width);
	stream.lines.splice(stream.tailLineStart, stream.lines.length - stream.tailLineStart, ...finished, ...tail);
	if (lastNl >= 0) {
		stream.tailRawStart += lastNl + 1;
		stream.tailLineStart += finished.length;
		stream.tailPrefix = raw.slice(Math.max(0, stream.tailRawStart - 32), stream.tailRawStart);
	}
	stream.rawLen = raw.length;
	stream.tailSnap = snap;
	const drop = Math.min(stream.cursor, stream.tailLineStart) - 40;
	if (stream.lines.length > MAX_STREAM_LINES && drop > 0) {
		stream.lines.splice(0, drop);
		stream.cursor -= drop;
		stream.tailLineStart -= drop;
	}
	return stream;
}

function advanceStream(stream: Stream, now: number): string {
	if (!stream.lines.length) return "";
	const last = stream.lines.length - 1;
	if (stream.cursor > last) stream.cursor = last;
	if (stream.cursor < last && now - stream.lastStepAt >= STEP_MS) {
		const backlog = last - stream.cursor;
		const step = backlog > 8 ? Math.ceil(backlog / 4) : 1;
		stream.cursor = Math.min(last, stream.cursor + step);
		stream.lastStepAt = now;
	}
	return stream.lines[stream.cursor];
}

// Consecutive thinking blocks are one clickable run in Pi. Only swap the
// MouseRegion child while painting. The original MouseRegion and Markdown stay intact.
class ExpandedThought implements Component {
	private cache?: { md: string[]; footer: string[]; lines: string[] };
	constructor(private body: Component, private footer: Text) {}
	invalidate() {
		this.cache = undefined;
		this.body.invalidate?.();
		this.footer.invalidate();
	}
	render(width: number) {
		const md = this.body.render(width);
		const footer = this.footer.render(width);
		if (!footer.length) return md;
		if (this.cache && this.cache.md === md && this.cache.footer === footer) return this.cache.lines;
		const lines = [...md, ...footer];
		this.cache = { md, footer, lines };
		return lines;
	}
}

type Region = { child: Component };
type Slot = {
	region: Region;
	original: Component;
	text: Text;
	wrapper?: ExpandedThought;
	folded: boolean;
	indexes: number[];
	head?: string;
	cache?: { width: number; icon: string; body: string; time: string; plain1: string; plain2: string };
};
type View = {
	lastMessage?: Message;
	messageId?: string;
	contentContainer: { children: Component[] };
	hideThinkingBlock?: boolean;
	thinkingVisibilityOverrides?: Map<number, boolean>;
	hiddenThinkingLabel: string;
	outputPad: number;
};

function findSlots(view: View, message: Message): Slot[] {
	const regions = view.contentContainer.children.filter(child => child instanceof MouseRegion);
	if (!regions.length) return [];
	const slots: Slot[] = [];
	let runIndex = 0;
	let regionIndex = 0;
	for (let i = 0; i < message.content.length; i++) {
		if (message.content[i].type !== "thinking") continue;
		const indexes: number[] = [];
		for (; i < message.content.length; i++) {
			const block = message.content[i];
			if (block.type !== "thinking") break;
			if (block.thinking.trim()) indexes.push(i);
		}
		i--;
		if (!indexes.length) continue;
		const hidden = view.thinkingVisibilityOverrides?.get(runIndex) ?? Boolean(view.hideThinkingBlock);
		runIndex++;
		if (hidden && !view.hiddenThinkingLabel?.trim()) continue;
		const region = regions[regionIndex++] as unknown as Region | undefined;
		if (!region?.child) continue;
		const folded = region.child instanceof Text;
		const text = new Text("", view.outputPad, 0);
		slots.push({
			region,
			original: region.child,
			text,
			wrapper: folded ? undefined : new ExpandedThought(region.child, text),
			folded,
			indexes,
		});
	}
	return slots;
}

function closeBlock(clock: Clock, now: number) {
	if (!clock.open) return;
	const { index, start } = clock.open;
	clock.ms[index] = (clock.ms[index] ?? 0) + Math.max(0, Math.round(now - start));
	clock.open = undefined;
}

function settledTiming(indexes: number[], ms?: Times) {
	if (!ms || !indexes.every(i => Number.isFinite(ms[i]) && ms[i] >= 0)) return timerPrefix + "—";
	return timerPrefix + shortTime(indexes.reduce((sum, i) => sum + ms[i], 0));
}

export function installThoughts(pi: ExtensionAPI, enabled: () => boolean, requestRender: () => void = () => {}) {
	const byEntry = new Map<string, Times>();
	let messages = new WeakMap<Message, Clock>();
	// A message_end handler may return a copy (e.g. to correct the cost). Pi writes it back into the
	// object the TUI holds, so later handlers see a different object. The timestamp survives the copy.
	const byStamp = new Map<number, Clock>();
	function remember(message: Message, clock: Clock) {
		messages.set(message, clock);
		if (Number.isFinite(message.timestamp)) byStamp.set(message.timestamp, clock);
	}
	function clockOf(message: Message) {
		return messages.get(message) ?? (Number.isFinite(message.timestamp) ? byStamp.get(message.timestamp) : undefined);
	}
	let current: Clock | undefined;
	let unhook: (() => void) | undefined;
	let retiring = false;
	let tick: ReturnType<typeof setInterval> | undefined;

	function stopTick() {
		clearInterval(tick);
		tick = undefined;
	}

	function startTick() {
		tick ??= setInterval(() => {
			if (!current?.open) {
				stopTick();
				return;
			}
			if (!enabled()) return;
			const now = performance.now();
			let dirty = false;
			for (const stream of current.streams.values()) {
				if (!stream.visible) continue;
				if (stream.cursor < stream.lines.length - 1 && now - stream.lastStepAt >= STEP_MS) {
					dirty = true;
					break;
				}
				const seconds = Math.floor((stream.settledMs + Math.max(0, now - current.open.start)) / 1000);
				if (seconds !== stream.lastSecond) {
					dirty = true;
					break;
				}
			}
			if (!dirty && current.expandedTick) {
				const seconds = Math.floor((current.expandedTick.settledMs + Math.max(0, now - current.open.start)) / 1000);
				if (seconds !== current.expandedTick.lastSecond) dirty = true;
			}
			if (dirty) requestRender();
		}, TICK_MS).unref();
	}

	pi.on("message_start", ({ message }) => {
		if (!unhook || message.role !== "assistant") return;
		stopTick();
		current = { ms: {}, streams: new Map() };
		remember(message, current);
	});
	pi.on("message_update", ({ message, assistantMessageEvent: event }) => {
		if (!current || message.role !== "assistant" || !("contentIndex" in event)) return;
		remember(message, current);
		const now = performance.now();
		const index = event.contentIndex;
		if (event.type === "thinking_start" || event.type === "thinking_delta") {
			if (current.open?.index !== index) {
				closeBlock(current, now);
				current.open = { index, start: now };
			}
			startTick();
		} else if (event.type !== "thinking_end" || current.open?.index === index) {
			// Some providers omit thinking_end and go straight to text or a tool.
			closeBlock(current, now);
			stopTick();
		}
	});
	pi.on("message_end", ({ message }) => {
		if (!current || message.role !== "assistant") return;
		closeBlock(current, performance.now());
		current.streams.clear();
		stopTick();
		remember(message, current);
	});
	pi.on("turn_end", (event) => {
		if (!current || event.message.role !== "assistant") return;
		const clock = clockOf(event.message) ?? current;
		closeBlock(clock, performance.now());
		clock.streams.clear();
		current = undefined;
		stopTick();
		if (!Object.keys(clock.ms).length) return;
		const messageId = event.messageEntryId;
		byEntry.set(messageId, clock.ms);
		const data = { messageId, ms: clock.ms };
		return { entries: [...event.entries, { type: "custom", customType: entryType, data }] };
	});
	pi.on("agent_end", () => {
		if (current) {
			closeBlock(current, performance.now());
			current.streams.clear();
		}
		stopTick();
	});
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui" || unhook) return;
		retiring = false;
		for (const entry of ctx.sessionManager.getEntries()) {
			if (entry.type !== "custom" || entry.customType !== entryType) continue;
			const record = entry.data as { messageId?: string; ms?: Times } | undefined;
			if (typeof record?.messageId === "string" && record.ms && typeof record.ms === "object")
				byEntry.set(record.messageId, record.ms);
		}
		const proto = AssistantMessageComponent.prototype;
		const native = nativeOf(proto.render);
		let theme: Theme = ctx.ui.theme;
		const layouts = new WeakMap<Component[], Slot[]>();
		let active = true;
		function paint(this: AssistantMessageComponent, width: number) {
			const view = this as unknown as View;
			const message = view.lastMessage;
			if (!active || !enabled() || !message || !view.contentContainer?.children) return native.call(this, width);
			const children = view.contentContainer.children;
			let slots = layouts.get(children);
			if (!slots) {
				slots = findSlots(view, message);
				layouts.set(children, slots);
			}
			const clock = clockOf(message);
			if (clock) {
				clock.expandedTick = undefined;
				for (const stream of clock.streams.values()) stream.visible = false;
			}
			if (!slots.length) return native.call(this, width);
			const ms = clock?.ms ?? (view.messageId ? byEntry.get(view.messageId) : undefined);
			if (!retiring) theme = ctx.ui.theme;
			const pad = Math.min(view.outputPad, Math.max(0, Math.floor((width - 1) / 2)));
			const available = Math.max(0, width - 2 * pad);
			const now = clock?.open ? performance.now() : 0;
			try {
				for (const slot of slots) {
					const isOpen = clock?.open !== undefined && slot.indexes.includes(clock.open.index);
					if (!slot.folded && slot.wrapper) {
						let time: string;
						if (isOpen) {
							const settledMs = ms ? slot.indexes.reduce((sum, i) => sum + (ms[i] ?? 0), 0) : 0;
							const seconds = Math.floor((settledMs + Math.max(0, now - clock.open!.start)) / 1000);
							clock.expandedTick = { settledMs, lastSecond: seconds };
							time = timerPrefix + shortTime(seconds * 1000, true);
						} else {
							time = settledTiming(slot.indexes, ms);
						}
						if (!slot.cache || slot.cache.width !== available || slot.cache.time !== time) {
							slot.cache = { width: available, icon: "", body: "", time, plain1: "", plain2: clip(time, available) };
						}
						slot.text.setText(slot.cache.plain2 ? theme.fg("dim", slot.cache.plain2) : "");
						slot.region.child = slot.wrapper;
						continue;
					}
					let body: string;
					let time: string;
					if (isOpen) {
						const runKey = slot.indexes[0];
						const settledMs = ms ? slot.indexes.reduce((sum, i) => sum + (ms[i] ?? 0), 0) : 0;
						const raw = rawThinking(message, slot.indexes);
						const stream = syncStream(clock.streams.get(runKey), raw, Math.max(0, available - thoughtPrefixWidth), now);
						stream.settledMs = settledMs;
						stream.visible = true;
						clock.streams.set(runKey, stream);
						body = advanceStream(stream, now);
						const seconds = Math.floor((settledMs + Math.max(0, now - clock.open!.start)) / 1000);
						stream.lastSecond = seconds;
						time = timerPrefix + shortTime(seconds * 1000, true);
					} else {
						slot.head ??= headPreview(message, slot.indexes);
						body = slot.head;
						time = settledTiming(slot.indexes, ms);
					}
					if (!slot.cache || slot.cache.width !== available || slot.cache.icon !== thoughtIcon ||
						slot.cache.body !== body || slot.cache.time !== time) {
						const plain1 = clip(body ? thoughtIcon + " " + body : thoughtIcon, available);
						const plain2 = clip(time, available);
						slot.cache = { width: available, icon: thoughtIcon, body, time, plain1, plain2 };
					}
					const line1 = slot.cache.plain1 ? theme.fg("thinkingText", slot.cache.plain1) : "";
					const line2 = slot.cache.plain2 ? theme.fg("dim", slot.cache.plain2) : "";
					slot.text.setText(line1 || line2 ? line1 + "\n" + line2 : "");
					slot.region.child = slot.text;
				}
				return native.call(this, width);
			} finally {
				for (const slot of slots) slot.region.child = slot.original;
			}
		}
		proto.render = patched(paint, native);
		unhook = () => {
			active = false;
			if (proto.render === paint) proto.render = native;
		};
	});
	pi.on("session_shutdown", (event) => {
		const undo = unhook;
		unhook = undefined;
		current = undefined;
		stopTick();
		if (undo && handsOver(event)) {
			// Keep the timings: the old chat still paints through this patch until the next runtime takes over.
			retiring = true;
			setTimeout(undo, HANDOVER_MS).unref();
			return;
		}
		undo?.();
		byEntry.clear();
		byStamp.clear();
		messages = new WeakMap();
	});
}
