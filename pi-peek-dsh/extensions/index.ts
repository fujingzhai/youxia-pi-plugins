import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";
import { ToolExecutionComponent, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { Text, replaceControlCharacters, stripTerminalSequences, truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";

import { HANDOVER_MS, handsOver, nativeOf, patched } from "./handover.ts";
import { installThoughts, shortTime, timerPrefix } from "./thoughts.ts";

type Args = Record<string, unknown>;
type Result = Parameters<ToolExecutionComponent["updateResult"]>[0];

// Pi 1.8 draws inline images and vertical padding outside the tool renderer slots.
// Adapt the outer card only while folded. Pi still owns the result, diff, images and expanded view.
type Card = {
	toolName: string;
	toolCallId: string;
	args?: Args;
	cwd: string;
	result?: Result;
	expanded: boolean;
	isPartial: boolean;
	executionStarted: boolean;
	outputPad: number;
	argsPending?: boolean;
	toolDefinition?: { renderShell?: string };
	rendererState?: { startedAt?: number };
	resultRendererComponent?: { children?: Component[] };
	childLines?: {
		width: number;
		parts?: string[][];
		entries?: ({ kind: "lines"; lines: string[] } | { kind: "nested"; childLines: { height: number } })[];
	};
	ui: { requestRender(): void };
};

const nativeTimerTools = new Set(["bash", "powershell", "codemode"]);
const nativeTimerLine = /^(?:(?:Took|Elapsed)\s+(?:\d+(?:\.\d+)?(?:ms|s)|\d+h\s+\d+m\s+\d+s|\d+m\s+\d+s)|◷(?:\s|$))/;

function swapNativeTimer(row: Card, width: number, theme: Theme, time: string, pool: WeakMap<Card, Text>) {
	if (!nativeTimerTools.has(row.toolName) || !row.result) return undefined;
	const children = row.resultRendererComponent?.children;
	if (!Array.isArray(children) || !children.length) return undefined;
	const index = children.length - 1;
	const original = children[index];
	if (!(original instanceof Text)) return undefined;
	const raw = (original as unknown as { text?: string }).text;
	if (typeof raw !== "string" || !nativeTimerLine.test(stripTerminalSequences(raw).trim())) return undefined;
	let replacement = pool.get(row);
	if (!replacement) {
		replacement = new Text("", 0, 0);
		pool.set(row, replacement);
	}
	const contentWidth = Math.max(1, width - 2 * row.outputPad);
	const prefix = raw.startsWith("\n") ? "\n" : "";
	replacement.setText(prefix + theme.fg("muted", clip(time, contentWidth)));
	children[index] = replacement;
	return () => { children[index] = original; };
}

function asCard(component: ToolExecutionComponent): Card | undefined {
	const row = component as unknown as Card;
	return typeof row.expanded === "boolean" && typeof row.isPartial === "boolean" &&
		typeof row.toolName === "string" && typeof row.cwd === "string" && typeof row.ui?.requestRender === "function" ? row : undefined;
}

const icons: Record<string, string> = {
	read: "📖", write: "✏️", edit: "📝", ls: "📁", find: "🔦", grep: "🔎",
	bash: "💻", powershell: "💻", codemode: "🧩", tool_search: "🧰",
	web_search: "🌐", web_fetch: "📥",
	ask_user_question: "❓",
};
// Background jobs: green notebook to start or inspect, red notebook to stop or clean up.
const backgroundTools: Record<string, string> = {
	bgrun: "📗", bgstatus: "📗", bgtail: "📗", bggrep: "📗", bgkill: "📕", bgclean: "📕",
	bg_run: "📗", bg_status: "📗", bg_kill: "📕",
};

function backgroundDetail(args: Args | undefined): string {
	return oneLine(args?.name) || oneLine(args?.command) || oneLine(args?.id);
}

function clip(text: string, width: number, pad = false) {
	// Pi inserts SGR 0 around the ellipsis. Clip plain text first, then paint the entire row.
	return stripTerminalSequences(truncateToWidth(text, width, "…", pad));
}

function oneLine(value: unknown): string {
	if (typeof value !== "string") return "";
	const head = value.slice(0, 1600);
	return replaceControlCharacters(stripTerminalSequences(head)).replace(/\s+/gu, " ").trim();
}

function toolLabel(name: string): string {
	if (Object.hasOwn(backgroundTools, name)) return backgroundTools[name] + " " + name;
	return Object.hasOwn(icons, name) ? icons[name] : "⚙️ " + oneLine(name);
}

function pathLabel(value: unknown, cwd: string) {
	const path = oneLine(value);
	if (!path || !isAbsolute(path)) return path;
	const rel = relative(cwd, path);
	if (!rel) return ".";
	if (rel !== ".." && !rel.startsWith(".." + sep)) return rel;
	return path.startsWith(homedir() + sep) ? "~" + path.slice(homedir().length) : path;
}

function scriptSummary(row: Card): string {
	const calls = row.result?.details?.calls;
	if (!Array.isArray(calls) || !calls.length) {
		const code = typeof row.args?.code === "string" ? row.args.code.slice(0, 600).trimStart() : "";
		const script = code.replace(/^\/\/[^\S\r\n]*@options\b[^\r\n]*/i, "").trimStart();
		const [firstLine] = script.split(/[\r\n]/, 1);
		return oneLine(firstLine.replace(/^\/\/\s*/, ""));
	}
	const last = calls[calls.length - 1];
	const name = oneLine(last?.name);
	const action = name ? toolLabel(name) : "";
	// The native call log stores an abbreviated JSON string; a truncated one is still a valid log entry.
	let target = "";
	if (typeof last?.args === "string" && last.args.length <= 1000) {
		try {
			const args = JSON.parse(last.args);
			target = Object.hasOwn(backgroundTools, name)
				? backgroundDetail(args)
				: pathLabel(args?.path ?? args?.file_path, row.cwd) || oneLine(args?.query);
		} catch { /* Only the action name is available. */ }
	}
	const failed = calls.filter(call => call?.status === "error").length;
	const count = "×" + calls.length + (failed ? " · ✗" + failed : "");
	return [count, [action, target].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
}

function describe(row: Card): [string, string] {
	const args = row.args ?? {};
	const name = row.toolName;
	const label = toolLabel(name);
	if (name === "codemode") return [label, scriptSummary(row)];
	if (Object.hasOwn(backgroundTools, name)) return [label, backgroundDetail(args)];
	const path = pathLabel(args.path ?? args.file_path, row.cwd);
	if (name === "grep" || name === "find") return [label, [oneLine(args.pattern), path].filter(Boolean).join(" · ")];
	const detail = oneLine(args.description) || path || oneLine(args.query) || oneLine(args.url) ||
		oneLine(args.command) || oneLine(args.title) || oneLine(args.name) || oneLine(args.id);
	return [label, detail];
}

function timing(row: Card, starts: Map<string, number>) {
	if (!row.isPartial) {
		const ms = row.result?.durationMs;
		if (typeof ms === "number" && Number.isFinite(ms) && ms >= 0) return timerPrefix + shortTime(ms);
		const first = row.result?.content[0];
		const oldTime = row.toolName === "codemode" && first?.type === "text" &&
			first.text?.match(/^Script (?:completed|failed)\nWall time (\d+(?:\.\d+)?) seconds\nOutput:\n$/);
		return timerPrefix + (oldTime ? oldTime[1] + "s" : "—");
	}
	const start = starts.get(row.toolCallId);
	if (start !== undefined) {
		// The TUI also repaints for its spinner. Keep a quiet, once-per-second running clock.
		const seconds = Math.floor((performance.now() - start) / 1000);
		return timerPrefix + shortTime(seconds * 1000, true);
	}
	if (typeof row.rendererState?.startedAt === "number") {
		const seconds = Math.max(0, Math.floor((Date.now() - row.rendererState.startedAt) / 1000));
		return timerPrefix + shortTime(seconds * 1000, true);
	}
	return timerPrefix + (row.executionStarted ? "…" : "···");
}

function cardBg(row: Card) {
	return row.isPartial ? "toolPendingBg" : row.result?.isError ? "toolErrorBg" : "toolSuccessBg";
}

function compactLines(row: Card, width: number, theme: Theme, starts: Map<string, number>) {
	const [label, detail] = describe(row);
	const pad = " ".repeat(Math.min(row.outputPad, Math.floor(width / 2)));
	const available = width - 2 * pad.length;
	const title = clip(label, available);
	const remaining = Math.max(0, available - visibleWidth(title));
	let subject = detail;
	if (["read", "write", "edit", "ls"].includes(row.toolName) &&
		visibleWidth(detail) + 1 > remaining) {
		// Tool arguments may use either separator on Windows, so do not rely on path.sep here.
		const trimmed = detail.replace(/[\\/]+$/, "");
		const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
		if (cut >= 0) subject = "…" + trimmed.slice(cut);
	}
	const tail = clip(subject ? " " + subject : "", remaining, true);
	const bg = cardBg(row);
	const line1 = theme.fg("toolTitle", theme.bold(title)) + theme.fg("toolTitle", tail);
	const line2 = theme.fg("muted", clip(timing(row, starts), available, true));
	return ["", theme.bg(bg, pad + line1 + pad), theme.bg(bg, pad + line2 + pad)];
}

// Pi 1.11 keeps nested containers unflattened. Read their height without rendering again.
function childHeight(layout: NonNullable<Card["childLines"]>, index: number) {
	const entry = layout.entries?.[index];
	if (entry?.kind === "nested") return entry.childLines.height;
	if (entry?.kind === "lines") return entry.lines.length;
	return layout.parts?.[index]?.length;
}

function withExpandedTiming(row: Card, lines: string[], width: number, theme: Theme, timeText: string) {
	if (!lines.length || width <= 0 || row.toolDefinition?.renderShell === "self") return lines;
	const layout = row.childLines;
	if (!layout || layout.width !== width) return lines;
	const cardStart = childHeight(layout, 0);
	const cardHeight = childHeight(layout, 1);
	if (cardStart === undefined || cardHeight === undefined || cardHeight < 2) return lines;
	const cardEnd = cardStart + cardHeight - 1;
	if (cardEnd >= lines.length) return lines;
	for (let i = cardEnd; i >= cardStart; i--) {
		const trimmed = stripTerminalSequences(lines[i]).trim();
		if (!trimmed) continue;
		if (nativeTimerLine.test(trimmed)) return lines;
		break;
	}
	const pad = " ".repeat(Math.min(row.outputPad, Math.floor(width / 2)));
	const available = width - 2 * pad.length;
	const bg = cardBg(row);
	const blank = theme.bg(bg, " ".repeat(width));
	const footer = theme.bg(bg, pad + theme.fg("muted", clip(timeText, available, true)) + pad);
	const insertAt = stripTerminalSequences(lines[cardEnd]).trim() === "" ? cardEnd : cardEnd + 1;
	return [...lines.slice(0, insertAt), blank, footer, ...lines.slice(insertAt)];
}

function captureUi(ui: unknown): Card["ui"] | undefined {
	const direct = ui as { requestRender?: () => void; setWidget?: (key: string, value: unknown) => void };
	if (typeof direct?.requestRender === "function") return direct as Card["ui"];
	let captured: Card["ui"] | undefined;
	if (typeof direct?.setWidget === "function") {
		const probeKey = "pi-peek-ui-probe";
		direct.setWidget(probeKey, (tui: { requestRender?: () => void }) => {
			if (typeof tui?.requestRender === "function") captured = tui as Card["ui"];
			return { render: () => [], invalidate() {} };
		});
		direct.setWidget(probeKey, undefined);
	}
	return captured;
}

export default function piPeek(pi: ExtensionAPI) {
	let enabled = true;
	let restore: (() => void) | undefined;
	let retiring = false;
	let display: Card["ui"] | undefined;
	installThoughts(pi, () => enabled, () => display?.requestRender());
	const starts = new Map<string, number>();
	let tick: ReturnType<typeof setInterval> | undefined;

	function stopClock() {
		clearInterval(tick);
		tick = undefined;
	}

	pi.on("tool_execution_start", (event) => {
		if (!restore || event.parentToolCallId) return;
		starts.set(event.toolCallId, performance.now());
		tick ??= setInterval(() => { if (enabled) display?.requestRender(); }, 1000).unref();
	});
	pi.on("tool_execution_end", (event) => {
		if (event.parentToolCallId) return;
		starts.delete(event.toolCallId);
		if (!starts.size) stopClock();
	});
	pi.on("agent_end", () => { starts.clear(); stopClock(); });

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui" || restore) return;
		retiring = false;
		display ??= captureUi(ctx.ui);
		const proto = ToolExecutionComponent.prototype;
		const render = nativeOf(proto.render);
		const mouse = nativeOf(proto.handleMouse);
		let theme = ctx.ui.theme;
		let active = true;
		const cache = new WeakMap<Card, {
			width: number; pad: number; colors: Theme["colors"]; result: Result; lines: string[];
		}>();
		const expandedCache = new WeakMap<Card, {
			source: string[]; width: number; pad: number; colors: Theme["colors"]; time: string; lines: string[];
		}>();
		const timerPool = new WeakMap<Card, Text>();
		function foldedRender(this: ToolExecutionComponent, width: number) {
			const row = active && enabled ? asCard(this) : undefined;
			if (!row) return render.call(this, width);
			display = row.ui;
			// The old ctx throws once its session is replaced: keep the last theme during the handover.
			if (!retiring) theme = ctx.ui.theme;
			const colors = theme.colors;
			if (row.expanded) {
				if (row.argsPending) (this as unknown as { updateDisplay?: () => void }).updateDisplay?.();
				const time = timing(row, starts);
				const restoreTimer = swapNativeTimer(row, width, theme, time, timerPool);
				let nativeLines: string[];
				try {
					nativeLines = render.call(this, width);
				} finally {
					restoreTimer?.();
				}
				if (restoreTimer) return nativeLines;
				const saved = expandedCache.get(row);
				if (saved && saved.source === nativeLines && saved.width === width && saved.pad === row.outputPad &&
					saved.colors === colors && saved.time === time) return saved.lines;
				const lines = withExpandedTiming(row, nativeLines, width, theme, time);
				expandedCache.set(row, { source: nativeLines, width, pad: row.outputPad, colors, time, lines });
				return lines;
			}
			const saved = cache.get(row);
			if (!row.isPartial && saved && saved.width === width && saved.pad === row.outputPad &&
				saved.result === row.result && saved.colors === colors) return saved.lines;
			const lines = compactLines(row, width, theme, starts);
			if (!row.isPartial && row.result) cache.set(row, { width, pad: row.outputPad, colors, result: row.result, lines });
			return lines;
		}
		const foldedMouse: typeof mouse = function (this: ToolExecutionComponent, event) {
			const row = active && enabled ? asCard(this) : undefined;
			if (!row) return mouse.call(this, event);
			if (row.expanded) {
				const native = mouse.call(this, event);
				if (native) return native;
			}
			if (event.type !== "click" || event.button !== "left" || event.y < 1 ||
				event.y >= (row.expanded ? event.height : 3)) return undefined;
			this.setExpanded(!row.expanded);
			row.ui.requestRender();
			return { handled: true, target: { component: this, originX: event.screenX - event.x,
				originY: event.screenY - event.y, width: event.width, height: event.height } };
		};
		proto.render = patched(foldedRender, render);
		proto.handleMouse = patched(foldedMouse, mouse);
		restore = () => {
			active = false;
			if (proto.render === foldedRender) proto.render = render;
			if (proto.handleMouse === foldedMouse) proto.handleMouse = mouse;
		};
	});
	pi.on("session_shutdown", (event) => {
		const undo = restore;
		restore = undefined;
		starts.clear();
		stopClock();
		if (undo && handsOver(event)) {
			retiring = true;
			setTimeout(undo, HANDOVER_MS).unref();
			return;
		}
		undo?.();
		display = undefined;
		enabled = true;
	});
	pi.registerCommand("peek", {
		description: "切换 Pi Peek 两行工具卡与原生预览（当前会话）",
		handler: async (_args, ctx) => {
			if (!restore) return;
			enabled = !enabled;
			display?.requestRender();
			ctx.ui.notify(enabled ? "Pi Peek · 两行预览" : "Pi Peek · 原生预览", "info");
		},
	});
}
