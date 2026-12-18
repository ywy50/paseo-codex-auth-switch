import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

test(
  "replay and steer once, keep ACP warm, recover idle exits and stop on shutdown",
  { timeout: 10000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "codex-replay-"));
    const key = join(dir, "key");
    const token = randomUUID();
    await writeFile(
      join(dir, "auth.json"),
      JSON.stringify({ OPENAI_API_KEY: token })
    );
    await writeFile(key, "sk-test-only");
    await writeFile(
      join(dir, "opencode"),
      `#!${process.execPath}
 const send=value=>console.log(JSON.stringify(value));
 require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
  const {id,method,params}=JSON.parse(line);
  require("node:fs").appendFileSync("methods",process.pid+" "+method+"\\n");
  if(method!=="session/prompt")return send({id,result:{sessionId:"session"}});
  const text=params.prompt.at(-1).text;
  require("node:fs").appendFileSync("received",text+"\\n");
  send({method:"session/update",params:{update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}});
  setTimeout(()=>send({id,result:{stopReason:"end_turn"}}),100);
 });
 `,
      { mode: 0o700 }
    );
    const child = spawn(
      process.execPath,
      [
        "server/bridge.mjs",
        dir,
        dir,
        dir,
        key,
        process.execPath,
        "-e",
        "console.log(JSON.stringify({base:process.env.OPENAI_BASE_URL}));process.stdin.resume()",
        "--",
      ],
      {
        stdio: ["pipe", "pipe", "inherit"],
        env: { HOME: dir, PATH: dir, PASEO_TEST_URL: "http://127.0.0.1:1/v1" },
      }
    );
    t.after(async () => {
      child.stdin.end();
      if (child.exitCode === null) await once(child, "exit");
      await rm(dir, { recursive: true, force: true });
    });
    const [line] = await once(createInterface({ input: child.stdout }), "line");
    const { base } = JSON.parse(line);
    child.stdin.write(
      JSON.stringify({
        method: "turn/start",
        params: { threadId: "t", effort: "low" },
      }) + "\n"
    );
    const input = [];
    const user = (text) =>
      input.push({
        role: "user",
        type: "message",
        content: [{ type: "input_text", text }],
      });
    const request = () =>
      fetch(base + "/responses", {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: JSON.stringify({ model: "gpt-test", input }),
      });
    user("first");
    const reader = (await request()).body.getReader();
    let partial = "";
    while (!partial.includes("output_text.delta")) {
      const chunk = await reader.read();
      assert.ok(!chunk.done);
      partial += new TextDecoder().decode(chunk.value);
    }
    await reader.cancel();
    const replay = await (await request()).text();
    assert.match(replay, /response.completed/);
    assert.match(replay, /first/);
    assert.equal(await (await request()).text(), replay);
    user("second");
    assert.match(await (await request()).text(), /second/);
    assert.equal(
      await readFile(join(dir, "received"), "utf8"),
      "first\nsecond\n"
    );
    const start = () =>
      child.stdin.write(
        JSON.stringify({
          method: "turn/start",
          params: { threadId: "t", effort: "high" },
        }) + "\n"
      );
    const log = async () =>
      (await readFile(join(dir, "methods"), "utf8"))
        .trim()
        .split("\n")
        .map((l) => l.split(" "));
    const pid = Number((await log())[0][0]);
    process.kill(pid, 0);
    start();
    input.push({
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: "second" }],
    });
    user("third");
    assert.match(await (await request()).text(), /third/);
    const calls = await log();
    assert.equal(new Set(calls.map((c) => c[0])).size, 1);
    assert.equal(calls.filter((c) => c[1] === "initialize").length, 1);
    assert.equal(calls.filter((c) => c[1] === "session/new").length, 2);
    assert.equal(calls.filter((c) => c[1] === "session/load").length, 0);
    const follow = async (previous, next) => {
      start();
      input.push({
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: previous }],
      });
      user(next);
      const response = await (await request()).text();
      assert.ok(response.includes(next));
      return Number((await log()).at(-1)[0]);
    };
    // Kill only the fake ACP process identified by the private fixture log.
    process.kill(pid, "SIGTERM");
    for (let i = 0; i < 100; i++) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        assert.equal(error.code, "ESRCH");
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const recovered = await follow("third", "fourth");
    assert.notEqual(recovered, pid);
    assert.ok(
      (await log()).some(
        ([id, method]) => Number(id) === recovered && method === "session/load"
      )
    );
    await writeFile(key, "sk-test-only\n");
    const rotated = await follow("fourth", "fifth");
    assert.notEqual(rotated, recovered);
    assert.throws(() => process.kill(recovered, 0), { code: "ESRCH" });
    assert.equal(
      await readFile(join(dir, "received"), "utf8"),
      "first\nsecond\nthird\nfourth\nfifth\n"
    );
    child.stdin.end();
    await once(child, "exit");
    assert.throws(() => process.kill(rotated, 0), { code: "ESRCH" });
  }
);
