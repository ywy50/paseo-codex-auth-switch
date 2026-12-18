import { createServer } from "node:http";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";

const calls = [];
const steering = Promise.withResolvers();
const mock = createServer(async (req, res) => {
  if (req.headers.upgrade) return res.writeHead(426).end();
  if (req.url === "/v1/steer-ready" && req.method === "GET") {
    await steering.promise;
    return res.writeHead(204).end();
  }
  if (req.url != "/v1/responses" || req.method !== "POST")
    return res.writeHead(404).end();
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  const input = JSON.stringify(body.input);
  const api = req.headers.authorization === "Bearer sk-test-only";
  const guardian =
    api && !!req.headers["x-openai-internal-codex-responses-lite"];
  const duringTool = api && input.includes("steer-tool-start");
  const startTool =
    duringTool &&
    !input.includes("call_delayed") &&
    !input.includes("steer-tool-end");
  const queue = !duringTool && api && input.includes("queue-start");
  const drained = queue && input.includes("queue-second");
  const review = api && input.includes("review-test");
  const steer = !review && api && input.includes("steer-begin");
  const follow = steer && input.includes("steer-end");
  const tool = !review && api && input.includes("tool-test") && !steer;

  const answer = guardian
    ? JSON.stringify({
        risk_level: "low",
        user_authorization: "high",
        outcome: "allow",
        rationale: "Reading a synthetic fixture.",
      })
    : duringTool
    ? input.includes("steer-tool-end")
      ? "steered-tool-answer"
      : "unsteered-answer"
    : queue
    ? drained
      ? "queue-complete"
      : "queue-initial"
    : review
    ? "review-finished"
    : follow
    ? "received-change"
    : steer
    ? "first-part"
    : tool
    ? "read-result-89"
    : api
    ? "from-bridge-482"
    : input.includes("return-test")
    ? "back-314"
    : "seed-907";
  const todo = tool && !input.includes("call_tasks");
  const planRead =
    api &&
    !tool &&
    !steer &&
    !review &&
    input.includes("bridge-test") &&
    !input.includes("call_plan_read");
  const baseline =
    !api && !input.includes("return-test") && !input.includes("call_baseline");
  if (!baseline && !todo && !planRead)
    calls.push({ api, body, input, guardian });
  const exercise = (file) =>
    "text(1000+982);text(await tools.exec_command({cmd:'cat probe.txt'}));text(await tools.apply_patch(" +
    JSON.stringify(
      "*** Begin Patch\n*** Add File: " + file + "\n+parity-413\n*** End Patch"
    ) +
    "))";
  console.log(
    "Synthetic turn",
    guardian ? "Codex reviewer" : api ? "OpenCode" : "Codex",
    body.model,
    body.reasoning?.effort,
    body.service_tier,
    answer
  );
  const id = "resp_" + (planRead ? "read" : todo ? "tasks" : calls.length);
  const item = {
    id: "msg_" + id,
    type: "message",
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text: answer, annotations: [] }],
  };
  const events = [
    {
      type: "response.created",
      response: { id, model: body.model, created_at: 123 },
    },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...item, content: [], status: "in_progress" },
    },
    {
      type: "response.output_text.delta",
      output_index: 0,
      item_id: item.id,
      content_index: 0,
      delta: answer,
    },
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: {
        id,
        model: body.model,
        status: "completed",
        output: [item],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
      },
    },
  ];
  if (baseline) {
    const call = {
      type: "custom_tool_call",
      namespace: "functions",
      name: "exec",
      call_id: "call_baseline",
      input: exercise("baseline.txt"),
    };
    events.splice(
      1,
      3,
      { type: "response.output_item.added", item: call, output_index: 0 },
      { type: "response.output_item.done", item: call, output_index: 0 }
    );
    events.at(-1).response.output = [call];
  }
  if (
    !guardian &&
    !queue &&
    (startTool ||
      (!duringTool &&
        (planRead ||
          (tool && !input.includes("call_probe")) ||
          (review && !input.includes("call_review")))))
  ) {
    const native = !input.includes("call_native");
    const call = startTool
      ? {
          id: "fc_delayed",
          type: "function_call",
          call_id: "call_delayed",
          name: "codex_functions_exec",
          arguments: JSON.stringify({
            input:
              "text(await tools.exec_command({cmd:'echo once >> steer-count && sleep 1 && echo tool-marker',yield_time_ms:3000}))",
          }),
          status: "completed",
        }
      : planRead
      ? {
          id: "fc_plan_read",
          type: "function_call",
          call_id: "call_plan_read",
          name: "read",
          arguments: JSON.stringify({ filePath: "probe.txt" }),
          status: "completed",
        }
      : {
          id: todo
            ? "fc_tasks"
            : review
            ? "fc_review"
            : native
            ? "fc_native"
            : "fc_test",
          type: "function_call",
          call_id: todo
            ? "call_tasks"
            : review
            ? "call_review"
            : native
            ? "call_native"
            : "call_probe",
          name: todo ? "todowrite" : "codex_functions_exec",
          arguments: todo
            ? JSON.stringify({
                todos: [
                  {
                    content: "Check parity",
                    status: "completed",
                    priority: "high",
                  },
                ],
              })
            : JSON.stringify({
                input: review
                  ? "text(await tools.exec_command({cmd:'cat probe.txt',sandbox_permissions:'require_escalated',justification:'Read the synthetic fixture?'}))"
                  : native
                  ? exercise("bridged.txt")
                  : "text(await tools.exec_command({cmd:'cat probe.txt',sandbox_permissions:'require_escalated',justification:'Test manual approval?'}));text(await tools.exec_command({cmd:'touch must-stay-absent',sandbox_permissions:'require_escalated',justification:'Test manual denial?'}))",
              }),
          status: "completed",
        };
    events.splice(
      1,
      3,
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { ...call, arguments: "", status: "in_progress" },
      },
      {
        type: "response.function_call_arguments.delta",
        output_index: 0,
        item_id: call.id,
        delta: call.arguments,
      },
      { type: "response.output_item.done", output_index: 0, item: call }
    );
    events.at(-1).response.output = [call];
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  if (api && input.includes("cancel-test")) {
    events[2].delta = "stream-marker-394";
    for (const event of events.slice(0, 3))
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    return;
  }
  if (steer && !follow) {
    steering.resolve();
    const timer = setTimeout(() => res.destroy(), 15000);
    res.once("close", () => clearTimeout(timer));
    return;
  }
  if (queue && !drained)
    await new Promise((resolve) => setTimeout(resolve, 2200));
  res.end(
    events
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join("")
  );
});
mock.listen(0, "127.0.0.1");
await once(mock, "listening");
try {
  const child = spawn(
    "bash",
    [
      "tools/check-install.sh",
      "--synthetic-bridge",
      `http://127.0.0.1:${mock.address().port}/v1`,
    ],
    {
      stdio: "inherit",
      env: { ...process.env, PASEO_TEST_SWITCH: "1", PASEO_TEST_OPENCODE: "1" },
    }
  );
  const [code] = await once(child, "exit");
  assert.equal(code, 0);
  assert.deepEqual(
    calls.map((c) => c.api),
    [
      false,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
    ]
  );
  assert.match(calls[1].input, /seed-907/);
  assert.match(calls[1].input, /bridge-test/);
  assert.match(calls[2].input, /from-bridge-482/);
  assert.ok(
    calls[2].body.input.some(
      (i) =>
        i.role === "assistant" && JSON.stringify(i).includes("from-bridge-482")
    ),
    "Missing native assistant history"
  );
  assert.ok(
    calls[4].input.includes("fixture-581"),
    "OpenCode did not return the file contents"
  );
  assert.match(calls[3].input, /1982/);
  assert.ok(calls[2].body.tools.some((t) => t.name === "todowrite"));
  assert.ok(calls[8].guardian);
  assert.equal(calls[8].body.text.format.type, "json_schema");
  assert.match(calls[9].input.slice(-900), /fixture-581/);
  assert.equal(calls[6].body.reasoning.effort, "medium");
  assert.doesNotMatch(calls[10].input, /queue-second|queue-third/);
  assert.match(calls[11].input, /queue-initial.*queue-second.*queue-third/s);
  assert.equal(calls[11].body.reasoning.effort, "low");
  assert.match(calls[13].input, /steer-tool-end/);
  assert.match(calls[13].input, /tool-marker/);
  assert.match(calls[14].input, /seed-907/);
  assert.match(calls[14].input, /from-bridge-482/);
  assert.match(calls[14].input, /read-result-89/);
  assert.match(calls[6].input, /steer-end/);
  assert.equal(calls[6].input.match(/steer-begin/g)?.length, 1);
  assert.ok(
    calls[6].body.input.some(
      (i) =>
        i.role === "assistant" && JSON.stringify(i).includes("read-result-89")
    ),
    "Steering lost the OpenCode session history"
  );
  assert.match(calls[15].input, /migration-test/);
  assert.match(calls[16].input, /cancel-test/);
  assert.equal(calls[1].body.model, "gpt-6.3-astra");
  assert.equal(calls[1].body.reasoning.effort, "medium");
  assert.equal(calls[2].body.reasoning.effort, "low");
  assert.ok(
    !calls[1].body.tools.some((t) => t.name === "bash" || t.name === "edit"),
    "Mutating tool available in Plan"
  );
  assert.ok(
    calls[2].body.tools.some((t) => t.name === "codex_functions_exec") &&
      !calls[2].body.tools.some((t) =>
        ["bash", "read", "edit", "apply_patch", "grep"].includes(t.name)
      ),
    "Missing Build tools"
  );
  assert.equal(calls[1].body.service_tier, "flex");
  console.log("Context crossed both boundaries. Native command executed.");
} finally {
  mock.close();
}
