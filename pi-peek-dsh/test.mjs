// 对本机全局安装的 Pi 运行：node test.mjs（可用 PI_AGENT_ROOT 指定 Pi 包目录）
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.PI_AGENT_ROOT ||
	join(execFileSync("npm", ["root", "-g"], { encoding: "utf8", shell: process.platform === "win32" }).trim(), "@earendil-works/pi-coding-agent");
const load = path => import(pathToFileURL(join(root, path)));
const { ToolExecutionComponent, AssistantMessageComponent } = await load("dist/index.js");
const { loadExtensions } = await load("dist/core/extensions/loader.js");
const { theme, initTheme } = await load("dist/modes/interactive/theme/theme.js");
const { createAllToolRenderers } = await load("dist/core/tools/renderers/index.js");
const { codemodeRenderers } = await load("dist/extensions/codemode/renderer.js");
const { visibleWidth, stripTerminalSequences: plain, setCapabilityOverrides } = await load("node_modules/@earendil-works/pi-tui/dist/index.js");
const { extensions: [peek], errors } = await loadExtensions([join(here, "extensions", "index.ts")], here);
assert.deepEqual(errors, []);
let refreshes = 0;
const ui = { theme, requestRender() { refreshes++; }, notify() {} };
const savedEntries = [];
const ctx = { mode: "tui", ui, sessionManager: { getEntries: () => savedEntries } };
async function fire(type, payload = {}, context = ctx) {
	for (const handler of peek.handlers.get(type) ?? []) {
		const result = await handler({ type, entries: [], ...payload }, context);
		if (result?.entries) savedEntries.push(...result.entries);
	}
}
const native = ToolExecutionComponent.prototype.render;
initTheme("dark");
const renderers = { ...createAllToolRenderers(), codemode: codemodeRenderers };
function card(name, args = {}) {
	return new ToolExecutionComponent(name, name + "-id", args, {}, renderers[name], ui, here);
}
const result = (output, durationMs = 800, isError = false) => ({
	content: [{ type: "text", text: output }], durationMs, isError,
});
function click(card, y, width = 80, type = "click", button = "left") {
	const height = card.render(width).length;
	return card.handleMouse({ type, button, x: 4, y, width, height, screenX: 4, screenY: y });
}
function two(card, width = 80, bg = "toolSuccessBg") {
	const [gap, ...lines] = card.render(width);
	assert.equal(gap, "");
	assert.equal(lines.length, 2);
	for (const line of lines) {
		assert.equal(visibleWidth(line), width);
		assert.ok(line.startsWith(theme.bg(bg, "").slice(0, -5)));
		assert.ok(!line.includes("\x1b[0m"));
		assert.equal(line.indexOf("\x1b[49m"), line.length - 5);
	}
	return lines.map(line => plain(line).trim());
}

const thoughtMsg = { role: "assistant", content: [{ type: "thinking", thinking: "a thought" }],
	stopReason: "stop", durationMs: 599000, timestamp: Date.now() };
async function testThoughts() {
	const box = new AssistantMessageComponent(undefined, true);
	const linesOf = (component = box, width = 80) => component.render(width).map(plain).map(line => line.trim()).filter(Boolean);
	const paint = (width = 80) => box.render(width).map(plain).join("\n");
	const event = async (type, contentIndex) => {
		await fire("message_update", { message: thoughtMsg, assistantMessageEvent: { type, contentIndex } });
		box.updateContent(thoughtMsg, true);
	};
	await fire("message_start", { message: thoughtMsg });
	await event("thinking_start", 0);
	assert.deepEqual(linesOf(box, 44), ["💭 a thought", "◷ 0s"]);
	thoughtMsg.content[0].thinking += " in progress";
	await event("thinking_delta", 0);
	assert.deepEqual(linesOf(box, 44), ["💭 a thought in progress", "◷ 0s"]);

	// Multi-line + long paragraph soft-wrap scrolling while staying strictly 2 rows.
	thoughtMsg.content[0].thinking += "\n第二行检查源码结构\n第三行确认两行点击区域都能正常展开和折叠并且超长中文段落也能自动软折行继续往后滚\n第四行最新思路";
	await event("thinking_delta", 0);
	const seen = new Set();
	for (let step = 0; step < 12; step++) {
		const rows = linesOf(box, 44);
		assert.equal(rows.length, 2);
		assert.ok(rows[0].startsWith("💭 "));
		assert.match(rows[1], /^◷ \d+s$/);
		seen.add(rows[0]);
		if (rows[0].includes("第四行最新思路")) break;
		await wait(95);
	}
	assert.ok(seen.size >= 4, `expected scrolled lines, got ${[...seen].join(" | ")}`);
	assert.match(linesOf(box, 44)[0], /第四行最新思路/);
	// Width change during streaming re-wraps safely without resetting to line 0.
	assert.deepEqual(linesOf(box, 80), ["💭 第四行最新思路", "◷ 0s"]);
	assert.deepEqual(linesOf(box, 44), ["💭 第四行最新思路", "◷ 0s"]);

	// Live second ticker while thinking pauses.
	const tickBefore = refreshes;
	await wait(1050);
	assert.ok(refreshes > tickBefore);
	assert.match(linesOf(box, 44)[1], /^◷ [1-9]\d*s$/);

	// Expanding during thinking keeps live timer below Markdown without 80ms scroll churn.
	const liveRow = box.render(44).map(plain).findIndex(line => line.includes("◷"));
	assert.ok(click(box, liveRow, 44)?.handled);
	const liveExpanded = linesOf(box, 44);
	assert.ok(liveExpanded.length > 2);
	assert.match(liveExpanded.at(-1), /^◷ [1-9]\d*s$/);
	const expandedTicks = refreshes;
	await wait(220);
	assert.ok(refreshes - expandedTicks <= 1);
	const expandedTimerRow = box.render(44).map(plain).findIndex(line => line.includes("◷"));
	assert.ok(click(box, expandedTimerRow, 44)?.handled);
	assert.equal(linesOf(box, 44).length, 2);

	await event("thinking_end", 0);
	const settledRows = linesOf(box, 80);
	assert.equal(settledRows.length, 2);
	assert.match(settledRows[0], /^💭 a thought in progress/);
	assert.match(settledRows[1], /^◷ (?!0ms)[\d.]+(?:ms|s)$/);
	const settled = paint();
	const afterEndTicks = refreshes;
	await wait(200);
	assert.equal(refreshes, afterEndTicks);
	await event("text_start", 1);
	assert.equal(paint(), settled);

	thoughtMsg.content.push({ type: "text", text: "Thinking..." }, { type: "thinking", thinking: "next thought" });
	await event("thinking_delta", 2); // provider without a start or end event
	assert.match(paint(), /💭 a thought in progress[\s\S]+◷ [\d.]+(?:ms|s)[\s\S]+Thinking\.\.\.[\s\S]+💭 next thought[\s\S]+◷ 0s/);
	await wait(20);
	await event("toolcall_start", 3);
	await fire("message_end", { message: thoughtMsg });
	box.updateContent(thoughtMsg, false);
	assert.equal((paint().match(/💭/g) ?? []).length, 2);
	assert.equal((paint().match(/◷/g) ?? []).length, 2);
	assert.match(paint(), /Thinking\.\.\./); // ordinary assistant text is untouched

	// Both line 1 (preview) and line 2 (timer) of a folded thought toggle expand/collapse on click;
	// expanded thoughts keep their "◷" duration row at the bottom and remain clickable to fold.
	const rendered = box.render(80).map(plain);
	const y1 = rendered.findIndex(line => line.includes("💭"));
	const y2 = rendered.findIndex((line, i) => i > y1 && line.includes("◷"));
	assert.equal(y2, y1 + 1);
	for (const y of [y1, y2]) {
		assert.ok(click(box, y)?.handled);
		assert.match(paint(), /第四行最新思路[\s\S]+◷ (?!0ms)[\d.]+(?:ms|s)/);
		const expandedEnd = box.render(80).map(plain).findIndex(line => line.includes("◷"));
		assert.ok(click(box, expandedEnd)?.handled);
		assert.equal((paint().match(/💭/g) ?? []).length, 2);
	}

	await fire("turn_end", { message: thoughtMsg, messageEntryId: "entry-1" });
	assert.equal(savedEntries.at(-1)?.data.messageId, "entry-1");

	// Another extension's message_end handler returns a copy (e.g. a cost correction). Pi writes the copy
	// back into the object the TUI holds, so this extension sees a different object than the TUI paints.
	// Like agent-core, every event carries a fresh shallow copy and message_end carries the final object.
	const partial = { role: "assistant", content: [{ type: "thinking", thinking: "priced thought" }], stopReason: "stop", timestamp: Date.now() + 1 };
	const live = new AssistantMessageComponent(undefined, true);
	await fire("message_start", { message: { ...partial } });
	live.updateContent({ ...partial }, true);
	await fire("message_update", { message: { ...partial }, assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } });
	await wait(15);
	await fire("message_update", { message: { ...partial }, assistantMessageEvent: { type: "thinking_end", contentIndex: 0 } });
	const held = { ...partial };
	await fire("message_end", { message: { ...held, usage: { cost: { total: 2 } } } });
	live.updateContent(held, false);
	assert.match(linesOf(live, 80)[1], /^◷ (?!0ms)[\d.]+(?:ms|s)$/);
	await fire("turn_end", { message: held, messageEntryId: "entry-priced" });
	assert.match(linesOf(live, 80)[1], /^◷ (?!0ms)[\d.]+(?:ms|s)$/);

	// Deserialized legacy message without per-block timing still shows two lines with "◷ —".
	const legacy = { role: "assistant", content: [{ type: "thinking", thinking: "legacy thought" }], stopReason: "stop", timestamp: Date.now() };
	const old = new AssistantMessageComponent(legacy, true, undefined, undefined, 1, [], "old");
	old.updateContent(structuredClone(legacy));
	assert.deepEqual(linesOf(old, 80), ["💭 legacy thought", "◷ —"]);

	const sample = new AssistantMessageComponent({ ...thoughtMsg, content: [
		{ type: "thinking", thinking: "\n先读\t摘要。\n" },
		{ type: "thinking", thinking: "\x1b[31m再核对🧩原文。\x1b[0m" },
	] }, true);
	const fullLine = "💭 先读 摘要。 再核对🧩原文。";
	const fit = visibleWidth(fullLine) + 2;
	for (const width of [fit, fit - 1, 10, 3, 2, 1, fit + 5]) {
		const lines = linesOf(sample, width);
		assert.equal(lines.length, 2);
		for (const line of lines) assert.ok(visibleWidth(line) <= width);
		if (width >= fit) assert.equal(lines[0], fullLine);
		else assert.ok(lines[0].endsWith("…"));
		assert.ok(!sample.render(width).join("").includes("\x1b[31m"));
	}
	assert.doesNotThrow(() => sample.render(0));

	// Theme switch re-styles both rows.
	const darkThought = sample.render(80);
	initTheme("light");
	assert.notDeepEqual(sample.render(80), darkThought);
	initTheme("dark");

	const narrow = () => sample.render(10).map(plain);
	const previewRow = narrow().findIndex(line => line.includes("💭"));
	assert.ok(click(sample, previewRow + 1, 10)?.handled);
	assert.ok(narrow().filter(line => line.trim()).length > 2);
	assert.ok(click(sample, previewRow, 10)?.handled);
	assert.ok(narrow()[previewRow].trim().endsWith("…"));

	await peek.commands.get("peek").handler("", ctx);
	assert.ok(!paint().includes("💭"));
	assert.ok(!paint().includes("◷"));
	await peek.commands.get("peek").handler("", ctx);
	assert.match(paint(), /💭[\s\S]+◷/);
}

await fire("session_start", {}, { ...ctx, mode: "rpc" });
assert.equal(ToolExecutionComponent.prototype.render, native);
await fire("session_start");
try {
	const read = card("read", { path: "/很长的目录/资料/文件😀.md" });
	read.updateResult(result("完整的读取结果"));
	assert.match(two(read)[0], /^📖/);
	assert.ok(!two(read)[0].endsWith("…"));
	assert.equal(click(read, 0), undefined);
	for (const width of [0, 1, 2, 13, 24, 38, 80, 150]) two(read, width);
	assert.match(two(read, 27)[0], /…\/文件😀\.md/);
	// Windows 风格的反斜杠路径也只留文件名，不依赖本机 path.sep。
	const winRead = card("read", { path: "C:\\很长的目录\\资料\\文件😀.md" });
	winRead.updateResult(result("完整的读取结果"));
	assert.match(two(winRead, 27)[0], /…\\文件😀\.md/);
	const winReadTitle = two(winRead, 27)[0];
	winRead.updateResult(result("文件读取失败", 800, true));
	assert.deepEqual(two(winRead, 27, "toolErrorBg"), [winReadTitle, "◷ 800ms"]);
	assert.equal(click(read, 0, 80, "drag"), undefined);
	assert.equal(click(read, 0, 80, "click", "right"), undefined);
	for (const y of [1, 2]) {
		assert.ok(click(read, y)?.handled);
		const expanded = read.render(80);
		assert.equal(expanded.length, native.call(read, 80).length + 2);
		for (const line of expanded.slice(1)) assert.equal(visibleWidth(line), 80);
		assert.match(expanded.map(plain).join("\n"), /完整的读取结果[\s\S]+◷ 800ms/);
		const timerY = expanded.map(plain).findIndex(line => line.includes("◷ 800ms"));
		assert.ok(click(read, timerY)?.handled);
		two(read);
	}
	read.setOutputPad(0);
	assert.ok(plain(read.render(80)[1]).startsWith("📖"));
	const dark = read.render(80);
	initTheme("light");
	assert.notDeepEqual(read.render(80), dark);
	two(read);
	initTheme("dark");

	const long = card("bash", { command: "python3 " + "x".repeat(350) });
	long.updateResult(result("done"));
	for (const width of [12, 35, 150]) {
		const [title, time] = two(long, width);
		assert.ok(title.endsWith("…"));
		assert.ok(time.startsWith("◷"));
	}
	const bash = card("bash", { command: "echo first\necho next" });
	assert.equal(two(bash, 80, "toolPendingBg")[1], "◷ ···");
	bash.updateArgs({ command: "echo newest" });
	assert.match(two(bash, 80, "toolPendingBg")[0], /newest/);
	await fire("tool_execution_start", { toolCallId: "bash-id" });
	bash.markExecutionStarted();
	bash.updateResult(result("progress"), true);
	assert.match(two(bash, 80, "toolPendingBg")[1], /◷ \d+s/);
	const before = refreshes;
	await wait(1100);
	assert.ok(refreshes > before);
	assert.match(two(bash, 80, "toolPendingBg")[1], /◷ \d+s/);
	await fire("tool_execution_end", { toolCallId: "bash-id" });
	bash.updateResult(result("first line of output\npermission denied", 67100, true));
	assert.deepEqual(two(bash, 42, "toolErrorBg"), ["💻 echo newest", "◷ 1m 7s"]);
	bash.setExpanded(true);
	const bashExpanded = bash.render(42);
	const bashExpandedText = bashExpanded.map(plain).join("\n");
	assert.equal(bashExpanded.length, native.call(bash, 42).length);
	assert.match(bashExpandedText, /first line of output[\s\S]+permission denied[\s\S]+◷ 1m 7s/);
	assert.ok(!bashExpandedText.includes("Took"));
	bash.setExpanded(false);

	const code = card("codemode", { code: "text(42);\n".repeat(50) });
	const calls = [{ name: "read", args: '{"path":"notes.md"}', status: "error" }];
	code.updateResult({ ...result("end-of-output", 207), details: { calls } });
	assert.match(two(code)[0], /×1 · ✗1 · 📖 notes.md/);
	code.setExpanded(true);
	const codeExpanded = code.render(80);
	const codeExpandedText = codeExpanded.map(plain).join("\n");
	assert.equal(codeExpanded.length, native.call(code, 80).length);
	assert.match(codeExpandedText, /end-of-output[\s\S]+◷ 207ms/);
	assert.ok(!codeExpandedText.includes("Took"));
	assert.equal((codeExpandedText.match(/◷/g) ?? []).length, 1);
	code.setExpanded(false);
	const codeTitle = two(code)[0];
	code.updateResult({ ...result("script output before failure", 207, true), details: { calls } });
	assert.deepEqual(two(code, 80, "toolErrorBg"), [codeTitle, "◷ 207ms"]);
	const earlyFailure = card("codemode", { code: "\n// @options: {}\r\n\r\nconst test = ;\ntext(test);" });
	earlyFailure.updateResult(result("SyntaxError: Unexpected token", 10, true));
	assert.deepEqual(two(earlyFailure, 80, "toolErrorBg"), ["🧩 const test = ;", "◷ 10ms"]);
	const commented = card("codemode", { code: "// 查看两份文件\ntext(42);" });
	assert.equal(two(commented, 80, "toolPendingBg")[0], "🧩 查看两份文件");
	code.updateResult({ content: [{ type: "text", text: "Script completed\nWall time 0.21 seconds\nOutput:\n" }], isError: false });
	assert.equal(two(code)[1], "◷ 0.21s");
	code.setExpanded(true);
	assert.match(code.render(80).map(plain).join("\n"), /◷ 0\.21s/);
	assert.equal((code.render(80).map(plain).join("\n").match(/◷/g) ?? []).length, 1);
	code.setExpanded(false);
	code.updateResult({ ...result("nested background output"), details: {
		calls: [{ name: "bgtail", args: '{"id":"job-1"}', status: "ok" }],
	} });
	assert.equal(two(code)[0], "🧩 ×1 · 📗 bgtail job-1");
	code.updateResult({ ...result("nested pi-background output"), details: {
		calls: [{ name: "bg_run", args: '{"command":"pytest -q","name":"unit tests"}', status: "ok" }],
	} });
	assert.equal(two(code)[0], "🧩 ×1 · 📗 bg_run unit tests");

	const nativeTimed = new Set(["bash", "powershell", "codemode"]);
	for (const [name, renderer] of Object.entries(renderers)) {
		assert.ok(renderer);
		const item = card(name, { path: "sample.txt", content: "long line ".repeat(3000), pattern: "needle" });
		item.updateResult(result("large output\n".repeat(100)));
		two(item, 32);
		item.setExpanded(true);
		const out = item.render(32);
		const raw = native.call(item, 32);
		const text = out.map(plain).join("\n");
		for (const line of out.slice(1)) assert.equal(visibleWidth(line), 32);
		assert.match(text, /◷ 800ms/);
		assert.equal((text.match(/◷/g) ?? []).length, 1);
		if (nativeTimed.has(name)) {
			assert.equal(out.length, raw.length);
			assert.ok(!text.includes("Took"));
		} else {
			assert.equal(out.length, raw.length + 2);
		}
	}
	for (const [name, icon] of Object.entries({
		write: "✏️", edit: "📝", ls: "📁", find: "🔦", grep: "🔎",
		powershell: "💻", tool_search: "🧰", ask_user_question: "❓",
	})) {
		const item = card(name, { path: "sample.txt", query: "example" });
		item.updateResult(result("done"));
		assert.ok(two(item)[0].startsWith(icon + " "));
		two(item, 13);
	}
	const search = card("web_search", { query: "example search" });
	search.updateResult(result("search output"));
	assert.deepEqual(two(search), ["🌐 example search", "◷ 800ms"]);
	const fetch = card("web_fetch", { url: "https://example.com/page" });
	fetch.updateResult(result("fetch error", 800, true));
	assert.deepEqual(two(fetch, 80, "toolErrorBg"), ["📥 https://example.com/page", "◷ 800ms"]);
	for (const [name, args, summary] of [
		["bgrun", { command: "npm test" }, " npm test"],
		["bgtail", { id: "job-1" }, " job-1"],
		["bggrep", { id: "job-1", pattern: "done" }, " job-1"],
		["bgstatus", { id: "job-1" }, " job-1"],
		["bgkill", { id: "job-1" }, " job-1"],
		["bgclean", {}, ""],
		["bg_run", { command: "pytest -q", name: "unit tests" }, " unit tests"],
		["bg_run", { command: "npm test" }, " npm test"],
		["bg_status", { id: "bg1" }, " bg1"],
		["bg_status", {}, ""],
		["bg_kill", { id: "bg1" }, " bg1"],
	]) {
		const item = card(name, args);
		const failed = name === "bgkill" || name === "bg_kill";
		item.updateResult(result("job output", 800, failed));
		const bg = failed ? "toolErrorBg" : "toolSuccessBg";
		const book = name === "bgkill" || name === "bgclean" || name === "bg_kill" ? "📕" : "📗";
		assert.deepEqual(two(item, 80, bg), [`${book} ${name}${summary}`, "◷ 800ms"]);
		two(item, 8, bg);
	}
	const other = card("mcp__demo__lookup", { query: "an example query" });
	other.updateResult({ content: [], isError: false });
	assert.deepEqual(two(other), ["⚙️ mcp__demo__lookup an example query", "◷ —"]);
	other.setExpanded(true);
	assert.match(other.render(80).map(plain).join("\n"), /an example query[\s\S]+◷ —/);

	setCapabilityOverrides({ images: "kitty" });
	const picture = card("read", { path: "pixel.png" });
	picture.updateResult({ isError: false, durationMs: 0, content: [{ type: "image", mimeType: "image/png",
		data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNt8AAAAASUVORK5CYII=" }] });
	assert.equal(two(picture)[1], "◷ 0ms");
	assert.ok(!picture.render(80).join("").includes("\x1b_G"));
	picture.setExpanded(true);
	const picLines = picture.render(80);
	const picTimerIdx = picLines.map(plain).findIndex(line => line.includes("◷ 0ms"));
	const picImgIdx = picLines.findIndex(line => line.includes("\x1b_G"));
	assert.ok(picTimerIdx > 0 && picImgIdx > picTimerIdx);

	await testThoughts();
	await peek.commands.get("peek").handler("", ctx);
	assert.deepEqual(read.render(80), native.call(read, 80));
	await peek.commands.get("peek").handler("", ctx);
	two(read);
} finally {
	await fire("session_shutdown");
}
assert.equal(ToolExecutionComponent.prototype.render, native);
let probedRenders = 0;
const widgets = new Map();
const tuiProxy = { requestRender() { probedRenders++; } };
const widgetCtx = {
	...ctx,
	ui: {
		theme,
		notify() {},
		setWidget(key, value) {
			if (value === undefined) widgets.delete(key);
			else widgets.set(key, typeof value === "function" ? value(tuiProxy, theme) : value);
		},
	},
};
await fire("session_start", {}, widgetCtx);
assert.equal(widgets.size, 0);
await peek.commands.get("peek").handler("", widgetCtx);
assert.equal(probedRenders, 1);
await peek.commands.get("peek").handler("", widgetCtx);
assert.equal(probedRenders, 2);
const replay = new AssistantMessageComponent(thoughtMsg, true, undefined, undefined, 1, [], "entry-1");
assert.match(replay.render(80).map(plain).join("\n"), /💭 a thought in progress[\s\S]+◷ [\d.]+(?:ms|s)/);
await fire("session_shutdown");
assert.equal(ToolExecutionComponent.prototype.render, native);

// /new, /resume, /fork, /reload: Pi unloads extensions before it clears the old chat and loads them again.
// The old chat keeps the folded cards (no native relayout, no flash) until the next runtime takes over.
const nativeThought = AssistantMessageComponent.prototype.render;
let stale = false;
const oldCtx = { mode: "tui", sessionManager: ctx.sessionManager,
	get ui() { if (stale) throw new Error("This extension ctx is stale"); return ui; } };
await fire("session_start", {}, oldCtx);
const kept = card("bash", { command: "echo 交接" });
kept.updateResult(result("交接中"));
two(kept);
const oldPatch = ToolExecutionComponent.prototype.render;
await fire("session_shutdown", { reason: "new" });
stale = true;
assert.equal(ToolExecutionComponent.prototype.render, oldPatch);
assert.notEqual(AssistantMessageComponent.prototype.render, nativeThought);
two(kept);
new AssistantMessageComponent(thoughtMsg, true).render(80);
const { extensions: [next] } = await loadExtensions([join(here, "extensions", "index.ts")], here);
for (const handler of next.handlers.get("session_start") ?? []) await handler({ type: "session_start", reason: "new" }, ctx);
assert.notEqual(ToolExecutionComponent.prototype.render, oldPatch);
two(kept);
assert.match(new AssistantMessageComponent(thoughtMsg, true).render(80).map(plain).join("\n"), /💭/);
for (const handler of next.handlers.get("session_shutdown") ?? []) await handler({ type: "session_shutdown", reason: "quit" }, ctx);
assert.equal(ToolExecutionComponent.prototype.render, native);
assert.equal(AssistantMessageComponent.prototype.render, nativeThought);
// No next runtime (the package was removed before /reload): the old patch steps down by itself.
stale = false;
await fire("session_start", {}, oldCtx);
await fire("session_shutdown", { reason: "reload" });
assert.notEqual(ToolExecutionComponent.prototype.render, native);
await wait(5100);
assert.equal(ToolExecutionComponent.prototype.render, native);
assert.equal(AssistantMessageComponent.prototype.render, nativeThought);
console.log("Pi Peek · 渲染、交互、计时、滚动、主题、图片及会话生命周期检查通过");
