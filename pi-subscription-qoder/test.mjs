// 在已安装的 Pi 中回放读图、413、摘要、续跑。仅替换网络，保留插件的请求编码和 Pi 的恢复逻辑。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.env.PI_AGENT_ROOT ||
  join(execFileSync("npm", ["root", "-g"], { encoding: "utf8", shell: process.platform === "win32" }).trim(),
    "@earendil-works/pi-coding-agent");
const agent = pathToFileURL(join(root, "dist/index.js")).href;
const entry = new URL("./dist/index.js", import.meta.url).href;
const cwd = mkdtempSync(join(tmpdir(), "pi-qoder-replay-"));
const full = process.env.QODER_REPLAY_FULL === "1";
for (const key of Object.keys(process.env)) if (/^QODER/.test(key)) delete process.env[key];
Object.assign(process.env, { HOME: cwd, USERPROFILE: cwd, PI_CODING_AGENT_DIR: cwd, QODER_DISABLE_TELEMETRY: "1", PI_OFFLINE: "1" });
const provider = "qoder-cn";
const id = "DeepSeek-Flash";
const api = "qoder-api";
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const model = { type: "chat", api, provider, id, name: id, input: ["text", "image"], reasoning: false,
  cost, contextWindow: 400000, maxTokens: 16384 };
const hooks = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL === entry && name.startsWith("@earendil-works/")) {
      return next(name, { ...context, parentURL: agent });
    }
    return next(name, context);
  },
});

function reply(text) {
  const delta = text === "tool" ? { tool_calls: [
    { index: 0, id: "scan-last", type: "function", function: { name: "scan", arguments: "{}" } },
  ] } : { content: text };
  const frames = [
    { choices: [{ delta }] },
    { choices: [{ delta: {}, finish_reason: text === "tool" ? "tool_calls" : "stop" }] },
    { choices: [], usage: { prompt_tokens: 4000, completion_tokens: 10, total_tokens: 4010 } },
  ];
  return new Response(frames.map(body =>
    "data: " + JSON.stringify({ statusCodeValue: 200, body: JSON.stringify(body) }) + "\n\n"
  ).join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

async function replay(config, mode, count, mib) {
  const { ModelRuntime, createAgentSession, DefaultResourceLoader, SettingsManager, SessionManager } = await import(agent);
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: true, reserveTokens: 40000 }, cacheWarming: "off" });
  const modelRuntime = await ModelRuntime.create({ authPath: join(cwd, "test-auth.json"), modelsPath: null,
    allowModelNetwork: false, refreshOnCreate: false });
  const requests = [], errors = [], compactions = [];
  let summary = false, turns = 0, scans = 0;
  const monitor = pi => {
    pi.on("session_before_compact", () => { summary = true; });
    pi.on("session_compact", () => { summary = false; });
  };
  const resourceLoader = new DefaultResourceLoader({ cwd, agentDir: cwd, settingsManager, noExtensions: true,
    noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true,
    systemPrompt: "Offline test", extensionFactories: [monitor] });
  await resourceLoader.reload();
  modelRuntime.registerProvider(provider, { baseUrl: config.baseUrl, api, apiKey: "offline-test",
    models: config.models, streamSimple: config.streamSimple });
  await modelRuntime.setRuntimeApiKey(provider, "offline-test");
  const sessionManager = SessionManager.inMemory(cwd);
  const time = Date.now() - 120000;
  let tick = 0;
  const append = (role, content, extra = {}) =>
    sessionManager.appendMessage({ role, content, timestamp: time + tick++, ...extra });
  const usage = { input: 73000, output: 50, cacheWrite: 0, cacheRead: 0, totalTokens: 73050, cost: { ...cost, total: 0 } };
  const assistant = { provider, model: id, api, stopReason: "toolUse", usage };
  const image = { type: "image", mimeType: "image/png", data: "A".repeat(4 * Math.floor(mib * 2 ** 20 / count / 4)) };
  append("user", "Translate one page at a time.");
  for (let i = 0; i < count - 1; i++) {
    const call = "scan-" + i;
    append("assistant", [{ type: "toolCall", id: call, name: "scan", arguments: {} }], assistant);
    append("toolResult", [image], { toolCallId: call, toolName: "scan", isError: false });
  }
  append("assistant", [{ type: "text", text: "saved" }], { ...assistant, stopReason: "stop" });
  globalThis.fetch = async (_url, opts) => {
    assert.ok(opts.headers["X-Model-Key"]);
    requests.push(opts.body.byteLength);
    if (summary) return reply("The translated pages are saved.");
    if (++turns === 1) return reply("tool");
    if (turns === 2 || mode === "repeat") {
      if (mode === "sse") return new Response('data: {"statusCodeValue":"413","body":"too large"}\n\n');
      return new Response("rejected", { status: mode === "other" ? 400 : 413 });
    }
    return reply("continued");
  };
  const active = modelRuntime.getModel(provider, id);
  assert.equal(active.contextWindow, 400000);
  const { session } = await createAgentSession({ cwd, agentDir: cwd, model: active, settingsManager, modelRuntime,
    resourceLoader, sessionManager, thinkingLevel: "off", tools: ["scan"], customTools: [{
      name: "scan", label: "Scan", description: "Read next page", parameters: { type: "object", properties: {} },
      execute: async () => { scans++; return { content: [image], details: {} }; },
    }] });
  let last;
  session.subscribe(e => {
    if (e.type === "compaction_start") compactions.push(e.reason);
    if (e.type !== "message_end" || e.message.role !== "assistant") return;
    last = e.message;
    if (last.stopReason === "error") errors.push(last.errorMessage);
  });
  try {
    await session.prompt("Read next");
    assert.equal(scans, 1);
    assert.deepEqual(errors, mode === "other" ? ["Upstream status 400: request rejected"] :
      Array(mode === "repeat" ? 2 : 1).fill("413: Upstream status 413: request rejected"));
    assert.deepEqual(compactions, mode === "other" ? [] : ["overflow"]);
    assert.equal(turns, mode === "other" ? 2 : 3);
    if (mode !== "other") {
      assert.ok(requests.at(-1) < requests[1], "compaction must shrink the encoded request");
      assert.ok(requests.length >= 4);
    }
    if (mode === "http" || mode === "sse") {
      assert.equal(last.stopReason, "stop");
      assert.equal(last.content[0].text, "continued");
    }
    console.log("✓", mode, count, "pages,", mib, "MiB, request bytes", requests.join(" → "), "scan x", scans);
  } finally {
    session.dispose();
    modelRuntime.dispose();
  }
}

try {
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  writeFileSync(join(cwd, "qoder-cn-models-cache.json"), JSON.stringify({
    updatedAt: Date.now(), models: [model], configs: { [id]: { key: "test", display_name: id, source: "system" } },
  }));
  const { default: activate } = await import(entry);
  const registered = new Map();
  await activate({ on() {}, registerProvider(name, cfg) { assert.ok(!registered.has(name)); registered.set(name, cfg); } });
  assert.ok(registered.has("qoder") && registered.has(provider));
  writeFileSync(join(cwd, "auth.json"), JSON.stringify({
    [provider]: { type: "oauth", access: "offline-test", userID: "offline", machineID: "offline", expires: Date.now() + 3600000 },
  }));
  const config = registered.get(provider);
  await replay(config, "http", 34, full ? 23.5 : 0.25);
  await replay(config, "sse", 56, full ? 22.3 : 0.25);
  await replay(config, "repeat", 34, 0.25);
  await replay(config, "other", 34, 0.25);
} finally {
  hooks.deregister();
  if (process.platform === "darwin" && !process.env.CI) execFileSync("trash", [cwd]);
  else rmSync(cwd, { recursive: true, force: true });
}
