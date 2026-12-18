import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rm,
  stat,
} from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";

// Older checkpoints predate the cost baseline. Read it once, before
// prompting, so the first post-upgrade turn doesn't rebill the history.
async function previousUsd(data, previous) {
  if (Number.isFinite(previous.usd)) return previous.usd;
  let db;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(join(data, "opencode", "opencode.db"), {
      readOnly: true,
    });
    return db
      .prepare(
        "SELECT sum(json_extract(data, '$.cost')) AS usd FROM message WHERE session_id = ? AND json_extract(data, '$.role') = 'assistant'"
      )
      .get(previous.sessionId)?.usd;
  } catch {
    // Leave an unpriced turn if the old total is unavailable.
    return undefined;
  } finally {
    db?.close();
  }
}

// Keep prior roles explicit, and send the current request as a separate block.
// The Codex rollout, not an OpenCode session ID, is the source of truth after
// a reload, fork or rewind. Never replay encrypted reasoning or tool schemas.
export function prompt(input) {
  const history = [];
  const blocks = [];
  const last = input.findLastIndex((i) => i.role === "user");
  if (last < 0) throw Error("OpenCode needs a user message.");
  for (const [index, item] of input.entries()) {
    if (
      [
        "function_call_output",
        "function_call",
        "custom_tool_call",
        "custom_tool_call_output",
      ].includes(item.type)
    ) {
      history.push({
        tool: item.name,
        call: item.call_id,
        data: Array.isArray(item.output)
          ? item.output.map((part) =>
              part?.type === "input_image"
                ? { type: "input_text", text: "[prior image]" }
                : part
            )
          : item.output ?? item.arguments ?? item.input,
      });
      continue;
    }
    if (item.type !== "message") continue;
    const text = [];
    for (const part of item.content) {
      if (typeof part.text === "string") text.push(part.text);
      else if (part.type === "input_image") {
        if (index !== last) {
          text.push("[prior image]");
          continue;
        }
        const match = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(
          part.image_url
        );
        if (!match) throw Error("OpenCode requires an embedded image.");
        blocks.push({ type: "image", mimeType: match[1], data: match[2] });
      } else throw Error("Unsupported OpenCode attachment.");
    }
    if (index === last) blocks.push({ type: "text", text: text.join("\n") });
    else history.push({ role: item.role, text: text.join("\n") });
  }
  if (history.length)
    blocks.unshift({
      type: "text",
      text:
        "Previous conversation and workspace context (JSON). Use as context for the next message.\n" +
        JSON.stringify(history) +
        "\n",
    });
  return blocks;
}

export function permissions({ plan, sandbox }) {
  const readOnly = plan || sandbox === "readOnly";
  const full = !readOnly && sandbox === "dangerFullAccess";
  return {
    "*": full ? "allow" : readOnly ? "deny" : "ask",
    read: { "*": "allow", "*.env": "ask", "*.env.*": "ask" },
    glob: "allow",
    grep: "allow",
    list: "allow",
    todowrite: "allow",
    external_directory: full ? "allow" : "ask",
    // Delegating to a second agent would lose the per-turn policy.
    task: "deny",
    question: "deny",
    plan_exit: "deny",
    plan_enter: "deny",
  };
}

function launch(cwd, data, config) {
  const paseo = Object.fromEntries(
    [
      "PASEO_CLI",
      "PASEO_AGENT_ID",
      "PASEO_AGENT_CWD",
      "PASEO_WORKSPACE_ID",
      "PASEO_HOME",
    ]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]])
  );

  const child = spawn("opencode", ["acp", "--pure"], {
    cwd,
    env: {
      ...paseo,
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      XDG_DATA_HOME: data,
      OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
      OPENCODE_DISABLE_PROJECT_CONFIG: "true",
      OPENCODE_DISABLE_MODELS_FETCH: "true",
      OPENCODE_DISABLE_AUTOUPDATE: "true",
      OPENCODE_DISABLE_DEFAULT_PLUGINS: "true",
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "true",
      ...(process.env.PASEO_TEST_URL
        ? { npm_config_registry: "http://127.0.0.1:1" }
        : {}),
    },
  });
  const pending = new Map();
  let seq = 0,
    turn,
    stopped = false,
    kill;
  const send = (message) =>
    !stopped &&
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  function call(method, params) {
    if (stopped) throw Error("OpenCode stopped before completing the turn.");
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
  }
  function fail() {
    stopped = true;
    for (const p of pending.values())
      p.reject(Error("OpenCode stopped before completing the turn."));
    pending.clear();
  }
  const closed = new Promise((resolve) =>
    child.once("close", () => {
      clearTimeout(kill);
      fail();
      resolve();
    })
  );
  function stop() {
    if (!stopped) {
      fail();
      child.kill();
      kill = setTimeout(() => child.kill("SIGKILL"), 2000);
    }
    return closed;
  }
  child.once("error", stop);
  child.stdin.on("error", stop);
  child.stderr.resume();
  async function receive({ id, method, params, result, error }) {
    if (!method) {
      const p = pending.get(id);
      pending.delete(id);
      if (error)
        p?.reject(
          Error(
            "OpenCode rejected the request. Check model, key and OpenCode configuration."
          )
        );
      else p?.resolve(result);
      return;
    }
    if (method === "session/request_permission") {
      const allow = params.options.find((o) => o.kind === "allow_once");
      const allowed =
        turn &&
        !config.mcp &&
        allow &&
        params.sessionId === turn.sessionId &&
        (await turn.approve(params.toolCall));
      const option = allowed
        ? allow
        : params.options.find((o) => o.kind === "reject_once");
      send({
        id,
        result: {
          outcome: option
            ? { outcome: "selected", optionId: option.optionId }
            : { outcome: "cancelled" },
        },
      });
    } else if (method === "session/update") {
      if (!turn || (params.sessionId && params.sessionId !== turn.sessionId))
        return;
      const u = params.update;
      if (
        u.sessionUpdate === "agent_message_chunk" &&
        u.content.type === "text"
      ) {
        turn.onText(u.content.text);
      }
      if (
        u.sessionUpdate === "tool_call" ||
        u.sessionUpdate === "tool_call_update"
      )
        if (!config.mcp || u.title === "todowrite" || u.rawInput?.todos)
          turn.onTool(u);
      if (u.sessionUpdate === "plan") turn.onTool(u);
      if (u.sessionUpdate === "usage_update") turn.usage = u;
    } else if (id != null)
      send({
        id,
        error: { code: -32601, message: "Unsupported client capability" },
      });
  }
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      void receive(JSON.parse(line)).catch(stop);
    } catch {
      stop();
    }
  });

  return {
    get stopped() {
      return stopped;
    },
    stop,
    call,
    async prompt(context, blocks, signal) {
      const { sessionId } = context;
      let timeout;
      const cancel = () => {
        send({ method: "session/cancel", params: { sessionId } });
        timeout = setTimeout(stop, 1500);
      };
      signal.throwIfAborted();
      turn = context;
      signal.addEventListener("abort", cancel, { once: true });
      try {
        return await call("session/prompt", { sessionId, prompt: blocks });
      } finally {
        turn = undefined;
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
      }
    },
  };
}

// One owner per wrapped Codex process. Finish cancellation before letting
// a later prompt receive callbacks or use the continuation checkpoint.
export function createOpenCode({ cwd, home, keyPath, url }) {
  let worker,
    closed = false,
    tail = Promise.resolve();
  return {
    run(request) {
      const result = tail.then(() => run(request));
      tail = result.then(
        () => {},
        () => {}
      );
      return result;
    },
    async close() {
      closed = true;
      await worker?.stop();
      await tail;
    },
  };
  async function run({
    owner,
    resume,
    threadId,
    body,
    policy,
    native,
    signal,
    onText,
    onTool,
    approve,
  }) {
    signal.throwIfAborted();
    const model = body.model;
    if (!/^gpt-[\w.-]+$/.test(model))
      throw Error("Select a GPT model for OpenCode.");
    // Codex can retain the Plan effort in the HTTP payload for the first Build
    // turn. Paseo's explicit turn/start selection is authoritative.
    const effort = policy.effort ?? body.reasoning?.effort;
    let blocks;
    const config = {
      model: "openai/" + model,
      enabled_providers: ["openai"],
      share: "disabled",
      agent: { title: { disable: true }, summary: { disable: true } },
      permission: permissions(policy),
      provider: {
        openai: {
          options: { apiKey: `{file:${keyPath}}`, baseURL: url },
          models: {
            [model]: {
              options: {
                serviceTier: body.service_tier ?? "default",
              },
              variants: effort
                ? Object.fromEntries(
                    [
                      ...new Set(["low", "medium", "high", "xhigh", effort]),
                    ].map((id) => [id, { reasoningEffort: id }])
                  )
                : {},
            },
          },
        },
      },
    };
    if (native && !policy.plan && policy.sandbox !== "readOnly") {
      config.mcp = {
        codex: {
          type: "remote",
          url: native.url,
          oauth: false,
          headers: { Authorization: "" },
          timeout: 600000,
        },
      };
      // Let Codex own execution, display, sandboxing, and permission review.
      config.permission = {
        "*": "deny",
        "codex_*": "allow",
        todowrite: "allow",
      };
      config.agent.build = {
        prompt:
          "Use the offered codex_ tools for all actions. codex_functions_exec takes JavaScript in input. Use text(await tools.exec_command({cmd: '...'})) for shell commands and text(await tools.apply_patch('...')) for patches. Follow the workspace instructions and current user message.",
      };
    }
    const hash = (value) =>
      createHash("sha256").update(JSON.stringify(value)).digest("hex");
    const data = threadId
      ? join(home, "acp-" + hash([cwd, threadId]))
      : await mkdtemp(join(home, "opencode-"));
    await mkdir(data, { recursive: true, mode: 0o700 });
    const checkpoint = join(data, "continuation.json");
    const previous = await readFile(checkpoint, "utf8")
      .then(JSON.parse)
      .catch(() => null);
    const last = body.input.findLastIndex((i) => i.role === "user");
    const history = body.input.slice(0, last);
    const answer = history.findLastIndex((i) => i.role === "assistant");
    const canResume =
      previous &&
      (previous.version === 2 ||
        !history.some(
          (item) =>
            Array.isArray(item.output) &&
            item.output.some((part) => part?.type === "input_image")
        )) &&
      answer >= previous.length &&
      hash(history.slice(0, previous.length)) === previous.prefix &&
      hash(
        history[answer].content
          .map((p) => p.text)
          .join("")
          .trim()
      ) === previous.answer &&
      !history
        .slice(previous.length, answer)
        .some((i) => i.role === "user" || i.role === "assistant");

    // These settings are read at launch. Never reuse stale permissions,
    // credentials or an obsolete MCP catalog after a configuration change.
    const key = await stat(keyPath, { bigint: true });
    const signature = hash([
      data,
      config,
      native?.catalog,
      String(key.ino),
      String(key.ctimeNs),
    ]);
    if (worker && (worker.stopped || signature !== worker.signature)) {
      await worker.stop();
      worker = undefined;
    }
    signal.throwIfAborted();
    if (closed) throw Error("OpenCode session closed.");
    if (!worker) {
      const credential = randomUUID();
      if (config.mcp)
        config.mcp.codex.headers.Authorization = "Bearer " + credential;
      worker = launch(cwd, data, config);
      worker.token = credential;
      worker.signature = signature;
    }
    const acp = worker;
    if (config.mcp) native.authorize(acp.token);
    const { call } = acp;
    const startup = setTimeout(acp.stop, 30000);
    signal.addEventListener("abort", acp.stop, { once: true });
    try {
      if (!acp.ready) {
        await call("initialize", {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: "paseo-codex-auth", version: "1" },
        });
        acp.ready = true;
      }
      let session,
        baseline = 0;
      if (resume?.owner && resume.owner === acp.owner && acp.session) {
        // The interrupted prompt has no completed assistant reply yet.
        // Its cost belongs to this same turn. Keep the original baseline.
        session = acp.session;
        baseline = acp.baseline;
        blocks = prompt(body.input.slice(resume.offset));
      } else if (canResume) {
        try {
          const loaded =
            acp.session?.sessionId === previous.sessionId
              ? acp.session
              : await call("session/load", {
                  cwd,
                  mcpServers: [],
                  sessionId: previous.sessionId,
                });
          blocks = prompt(body.input.slice(answer + 1));
          session = { ...loaded, sessionId: previous.sessionId };
          baseline = await previousUsd(data, previous);
        } catch {
          signal.throwIfAborted();
        }
      }
      blocks ??= prompt(body.input);
      session ??= await call("session/new", { cwd, mcpServers: [] });
      const { sessionId } = session;
      for (const [configId, value] of [
        ["model", config.model],
        ["effort", effort],
        ["mode", policy.plan ? "plan" : "build"],
      ]) {
        if (
          value &&
          session.configOptions?.find((o) => o.id === configId)
            ?.currentValue !== value
        )
          session.configOptions = (
            await call("session/set_config_option", {
              sessionId,
              configId,
              value,
            })
          ).configOptions;
      }
      await rm(checkpoint, { force: true });
      clearTimeout(startup);
      signal.removeEventListener("abort", acp.stop);
      acp.owner = owner;
      acp.baseline = baseline;
      acp.session = session;
      let reply = "";
      const context = {
        sessionId,
        approve,
        onTool,
        onText(delta) {
          if (!native) reply += delta;
          onText(delta);
        },
      };
      const result = await acp.prompt(context, blocks, signal);
      const { usage } = context;
      if (result.stopReason !== "end_turn")
        throw Error("OpenCode did not finish the response.");
      signal.throwIfAborted();
      const finalText = native?.finalText() ?? reply;
      // ACP usage_update carries the entire session cost, including all
      // previous turns. The bridge maintains its own per-process counter.
      const usd =
        usage?.cost?.currency === "USD" ? usage.cost.amount : undefined;
      if (threadId && finalText.trim())
        await writeFile(
          checkpoint,
          JSON.stringify({
            version: 2,
            sessionId,
            usd,
            length: body.input.length,
            prefix: hash(body.input),
            answer: hash(finalText.trim()),
          }),
          { mode: 0o600 }
        );
      return {
        tokens: result.usage,
        cost:
          Number.isFinite(usd) && Number.isFinite(baseline) && usd >= baseline
            ? { currency: "USD", amount: usd - baseline }
            : undefined,
      };
    } finally {
      clearTimeout(startup);
      signal.removeEventListener("abort", acp.stop);
      if (!threadId) {
        await acp.stop();
        await rm(data, { recursive: true, force: true });
      }
    }
  }
}
