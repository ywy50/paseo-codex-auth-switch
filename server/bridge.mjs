// Launched per Codex agent, outside the plugin process. Codex owns its thread
// and sees a random local token. OpenCode and native Codex support requests use the selected key.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { readFile } from "node:fs/promises";
import { createOpenCode } from "./opencode.mjs";
import { nativeTools } from "./native.mjs";
function inputKey(input) {
  const hash = createHash("sha256");
  for (const item of input) hash.update(JSON.stringify(item)).update("\n");
  return hash.digest("hex");
}
function round() {
  return { frames: [], clients: new Set() };
}

const [home, sqlite, cwd, keyPath, executable, ...args] = process.argv.slice(2);
const token = JSON.parse(readFileSync(join(home, "auth.json"))).OPENAI_API_KEY;
if (!/^[a-f0-9-]{36}$/.test(token)) throw Error("Invalid local bridge token");
let url = "https://api.openai.com/v1";
if (process.env.PASEO_TEST_URL) {
  if (
    !/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(process.env.PASEO_TEST_URL) ||
    readFileSync(keyPath, "utf8").trim() !== "sk-test-only"
  )
    throw Error("Invalid test configuration");
  url = process.env.PASEO_TEST_URL;
}
const opencode = createOpenCode({ cwd, home, keyPath, url });
const approvals = new Map();
let permissionId = 0,
  totalCost = 0;
const output = (message) =>
  process.stdout.write(JSON.stringify(message) + "\n");
let active,
  policy = {},
  current = {},
  turn = {},
  stream,
  denied = false;
function fromPaseo(line, child) {
  const { method, params: p, id, result } = JSON.parse(line);
  if (approvals.has(id)) {
    const accepted = ["accept", "acceptForSession"].includes(result?.decision);
    if (!accepted) denied = true;
    approvals.get(id)(accepted);
    approvals.delete(id);
    return;
  }
  if (method === "turn/start") {
    active?.abort();
    for (const resolve of approvals.values()) resolve(false);
    approvals.clear();
    stream = { round: round() };
    denied = false;
    policy = {
      plan: p.collaborationMode?.mode === "plan",
      sandbox: p.sandboxPolicy?.type ?? current.sandbox,
      effort: p.effort ?? p.collaborationMode?.settings?.reasoning_effort,
    };
    turn = { threadId: p.threadId };
  }
  if (method === "turn/interrupt" && p.threadId === turn.threadId)
    active?.abort();
  child.stdin.write(line + "\n");
}
function fromCodex(line) {
  const { method, params, result } = JSON.parse(line);
  if (result?.thread && result.sandbox?.type) {
    current.sandbox = result.sandbox.type;
  }
  if (method === "turn/started" && params.threadId === turn.threadId)
    turn = { threadId: params.threadId, turnId: params.turn.id };
  if (method === "turn/completed" && params.turn.id === turn.turnId) {
    active?.abort();
    stream = undefined;
  }
  process.stdout.write(line + "\n");
}
function approve(tool) {
  if (!turn.turnId) return false;
  const id = --permissionId;
  return new Promise((resolve) => {
    approvals.set(id, resolve);
    const command = tool.rawInput?.command ?? tool.title ?? tool.kind;
    output({
      id,
      method: "item/commandExecution/requestApproval",
      params: {
        ...turn,
        itemId: tool.toolCallId,
        approvalId: randomUUID(),
        cwd,
        command: "OpenCode: " + command,
        reason:
          "OpenCode requests permission outside the Codex sandbox. " +
          JSON.stringify(tool.rawInput ?? tool.locations ?? {}),
      },
    });
  });
}
// Build commands and edits are emitted by Codex itself. Plan exposes only
// OpenCode's read tools. Preserve their real arguments and results on Paseo's
// command timeline, and use the native plan notification for task progress.
function toolEvents() {
  const items = new Map();
  let lastPlan;
  return (u) => {
    if (!turn.turnId) return;
    if (Array.isArray(u.rawInput?.todos))
      u = { sessionUpdate: "plan", entries: u.rawInput.todos };
    if (u.sessionUpdate === "plan") {
      const plan = u.entries.map((e) => ({
        step: e.content,
        status: e.status === "in_progress" ? "inProgress" : e.status,
      }));
      const next = JSON.stringify(plan);
      if (next !== lastPlan)
        output({ method: "turn/plan/updated", params: { ...turn, plan } });
      lastPlan = next;
      return;
    }
    const id = u.toolCallId;
    if (!id) return;
    const item = items.get(id) ?? {};
    items.set(id, item);
    Object.assign(item, u);
    if (item.finished || !item.rawInput || item.title === "todowrite") return;
    // ACP first sends an empty placeholder, then the arguments, and finally
    // a different display title. Keep the command stable across both events.
    if (item.status === "pending" && !Object.keys(item.rawInput).length) return;
    const command = (item.command ??= [
      item.kind === "read" ? "read" : item.title || item.kind,
      ...Object.entries(item.rawInput).map(
        ([k, v]) => k + "=" + JSON.stringify(v)
      ),
    ].join(" "));
    function emit(method, status, extra = {}) {
      output({
        method,
        params: {
          ...turn,
          item: {
            type: "commandExecution",
            id,
            status,
            command,
            cwd,
            ...extra,
          },
        },
      });
    }
    if (!item.started) {
      item.started = true;
      emit("item/started", "inProgress");
    }
    if (!["completed", "failed"].includes(item.status)) return;
    item.finished = true;
    const aggregatedOutput =
      item.content?.map((c) => c.content?.text ?? c.newText ?? "").join("\n") ||
      JSON.stringify(item.rawOutput ?? "");
    emit("item/completed", item.status, {
      aggregatedOutput,
      exitCode: item.status === "completed" ? 0 : 1,
    });
  };
}
// Codex runs its reviewer, delegated threads and compaction independently
// of the foreground model. Preserve their exact instructions, schemas and
// responses. Never let those requests take ownership of a pending tool call.
async function supportRequest(req, res) {
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  try {
    const headers = {
      "content-type": "application/json",
      authorization: "Bearer " + (await readFile(keyPath, "utf8")).trim(),
    };
    for (const key of [
      "accept",
      "openai-beta",
      "x-codex-exclude-stream-fields",
      "x-codex-exclude",
      "x-codex-beta-features",
      "x-openai-internal-codex-responses-lite",
    ])
      if (req.headers[key]) headers[key] = req.headers[key];
    const upstream = await fetch(url + req.url.slice(3), {
      method: "POST",
      headers,
      body: req,
      duplex: "half",
      redirect: "error",
      signal: controller.signal,
    });
    res.writeHead(upstream.status, {
      "content-type":
        upstream.headers.get("content-type") ?? "application/json",
    });
    if (upstream.body) await pipeline(upstream.body, res);
    else res.end();
  } catch {
    if (!res.headersSent)
      res.writeHead(502).end("Codex support request failed.");
    else res.destroy();
  }
}
const server = createServer(async (req, res) => {
  if (req.headers.upgrade) return res.writeHead(426).end();
  if (
    req.url === "/mcp" &&
    stream?.native?.token &&
    req.headers.authorization === `Bearer ${stream.native.token}`
  )
    return stream.native.handle(req, res);
  if (
    req.headers.authorization !== `Bearer ${token}` ||
    req.method !== "POST" ||
    !["/v1/responses", "/v1/responses/compact"].includes(req.url)
  )
    return res.writeHead(404).end();
  let meta;
  try {
    meta = JSON.parse(req.headers["x-codex-turn-metadata"] ?? "{}") ?? {};
  } catch {
    return res.writeHead(400).end("Invalid turn metadata.");
  }
  if (
    req.url.endsWith("/compact") ||
    meta.parent_thread_id ||
    meta.subagent_kind ||
    (meta.request_kind && meta.request_kind !== "turn")
  )
    return supportRequest(req, res);
  let state = stream;
  let body;
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = JSON.parse(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks));
  } catch {
    return res.writeHead(400).end("Invalid Responses request.");
  }
  if (!state || state !== stream)
    return res.writeHead(400).end("Codex turn ended.");
  if (!Array.isArray(body.input))
    return res.writeHead(400).end("Missing Codex input.");
  // A turn can contain many model requests. Only the identical input is a
  // reconnect. Steering, even with repeated text, extends the input array.
  const key = inputKey(body.input);
  const pending = state.pending;
  const result =
    pending &&
    body.input?.findLast(
      (i) => i.call_id === pending.id && i.type.endsWith("_output")
    );
  const offset = state.body?.input.length;
  const steering =
    offset != null &&
    (!pending || result) &&
    body.input.slice(offset).some((i) => i.role === "user");
  if (result && !steering) {
    state.round = round();
    state.pending = null;
    state.body.input = body.input;
    pending.resolve(result.output);
  } else if (state.started && state.key !== key) {
    // A new message can arrive while the model is thinking or together
    // with a tool result. Reuse only the active prompt's exact prefix.
    const resume =
      steering && inputKey(body.input.slice(0, offset)) === state.key
        ? { owner: state.owner, offset }
        : undefined;
    active?.abort();
    state = stream = { round: round(), resume };
    denied = false;
  }
  state.key = key;
  // Codex can reconnect while ACP is still executing a tool. Replay only
  // Responses events. Tool and approval notifications travel over stdio once.
  if (state.failure) return res.writeHead(400).end(state.failure);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const response = state.round;
  for (const frame of response.frames) res.write(frame);
  if (response.done) return res.end();
  response.clients.add(res);
  res.once("close", () => response.clients.delete(res));
  if (state.started) return;
  state.started = true;
  state.owner = {};
  state.body = body;
  const abort = (active = new AbortController());
  abort.signal.addEventListener(
    "abort",
    () => {
      for (const client of state.round.clients) client.end();
    },
    { once: true }
  );
  let id = "resp_" + randomUUID();
  const message = () => ({
    id: "msg_" + randomUUID(),
    type: "message",
    role: "assistant",
    content: [],
  });
  let item = message();
  const send = (type, data) => {
    const frame = `event: ${type}\ndata: ${JSON.stringify({
      type,
      ...data,
    })}\n\n`;
    state.round.frames.push(frame);
    for (const client of state.round.clients) client.write(frame);
  };
  function finish() {
    state.round.done = true;
    for (const client of state.round.clients) client.end();
  }
  const heartbeat = setInterval(() => {
    for (const client of state.round.clients) client.write(": waiting\n\n");
  }, 5000);
  try {
    send("response.created", { response: { id } });
    let text = "";
    function onText(delta) {
      if (!delta) return;
      if (!text) send("response.output_item.added", { item, output_index: 0 });
      text += delta;
      send("response.output_text.delta", {
        item_id: item.id,
        output_index: 0,
        content_index: 0,
        delta,
      });
    }
    const native = (state.native = nativeTools(
      body,
      abort.signal,
      async (call) => {
        abort.signal.throwIfAborted();
        const index = text ? 1 : 0;
        if (text) {
          item.phase = "commentary";
          item.content.push({ type: "output_text", text });
          send("response.output_item.done", { item, output_index: 0 });
        }
        send("response.output_item.added", { item: call, output_index: index });
        send("response.output_item.done", { item: call, output_index: index });
        send("response.completed", { response: { id } });
        finish();
        const output = await new Promise((resolve, reject) => {
          const cancel = () => reject(Error("Interrupted"));
          abort.signal.addEventListener("abort", cancel, { once: true });
          state.pending = {
            id: call.call_id,
            resolve(value) {
              abort.signal.removeEventListener("abort", cancel);
              resolve(value);
            },
          };
        });
        text = "";
        item = message();
        id = "resp_" + randomUUID();
        send("response.created", { response: { id } });
        return output;
      }
    ));
    const emitTool = toolEvents();
    const { tokens, cost } = await opencode.run({
      owner: state.owner,
      resume: state.resume,
      threadId: turn.threadId,
      body,
      policy,
      native: native && {
        url: `http://127.0.0.1:${server.address().port}/mcp`,
        catalog: native.catalog,
        authorize(token) {
          native.token = token;
        },
        finalText: () => text,
      },
      signal: abort.signal,
      onText,
      onTool: (update) => state === stream && emitTool(update),
      approve: (tool) => state === stream && approve(tool),
    });
    if (
      cost?.currency === "USD" &&
      Number.isFinite(cost.amount) &&
      cost.amount > 0
    ) {
      totalCost += cost.amount;
      const path = join(home, "opencode-cost");
      const tmp = path + "." + randomUUID();
      writeFileSync(tmp, String(totalCost), { mode: 0o600, flag: "wx" });
      renameSync(tmp, path);
    }
    if (!text && denied)
      onText("OpenCode stopped after permission was denied.");
    if (!text) throw Error("OpenCode returned no text.");
    item.content.push({ type: "output_text", text });
    send("response.output_item.done", { item, output_index: 0 });
    const usage = tokens
      ? {
          input_tokens: tokens.totalTokens - tokens.outputTokens,
          input_tokens_details: { cached_tokens: tokens.cachedReadTokens ?? 0 },
          output_tokens: tokens.outputTokens,
          total_tokens: tokens.totalTokens,
        }
      : undefined;
    send("response.completed", { response: { id, usage } });
  } catch (error) {
    if (abort.signal.aborted) return;
    state.failure = error.message?.startsWith("OpenCode")
      ? error.message
      : "OpenCode adapter failed.";
    send("response.failed", {
      response: {
        id,
        error: {
          type: "invalid_request_error",
          code: "invalid_request_error",
          message: state.failure,
        },
      },
    });
  } finally {
    finish();
    clearInterval(heartbeat);
    state.native = undefined;
    state.body = undefined;
    state.pending = undefined;
    if (active !== abort) return;
    for (const resolve of approvals.values()) resolve(false);
    approvals.clear();
    active = null;
  }
});
server.listen(0, "127.0.0.1", () => {
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  const env = {
    ...process.env,
    CODEX_HOME: home,
    CODEX_SQLITE_HOME: sqlite,
    OPENAI_API_KEY: token,
    OPENAI_BASE_URL: base,
  };
  delete env.CODEX_ACCESS_TOKEN;
  delete env.CODEX_API_KEY;
  const child = spawn(
    executable,
    [
      ...args,
      "-c",
      `openai_base_url="${base}"`,
      "-c",
      'model_provider="openai"',
    ],
    { stdio: ["pipe", "pipe", "inherit"], env }
  );
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => fromPaseo(line, child));
  lines.on("close", () => child.stdin.end());
  child.stdin.on("error", () => child.kill());
  createInterface({ input: child.stdout }).on("line", fromCodex);
  child.on("close", (code) => {
    active?.abort();
    void opencode.close();
    lines.close();
    server.closeAllConnections();
    server.close();
    process.exitCode = code ?? 1;
  });
  process.on("SIGTERM", () => {
    active?.abort();
    void opencode.close();
    child.kill();
  });
});
