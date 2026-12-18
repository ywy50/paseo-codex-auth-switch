import { createHash, randomUUID } from "node:crypto";

// Serve only the tools advertised by this Codex request. Codex executes each
// call, including its normal sandbox and approval checks, then POSTs the result
// in the next Responses request. Keep the ACP prompt open across that boundary.
export function nativeTools(body, signal, dispatch) {
  const catalog = new Map();
  function add(tool, namespace) {
    if (tool.type === "namespace") {
      for (const nested of tool.tools) add(nested, tool.name);
      return;
    }
    if (!["function", "custom"].includes(tool.type)) return;
    // OpenCode prefixes MCP names with "codex_". Keep long MCP names
    // available within the 64-character function name limit.
    const raw = [namespace, tool.name].filter(Boolean).join("_");
    const name = /^[\w-]{1,58}$/.test(raw)
      ? raw
      : raw.replace(/[^\w-]/g, "_").slice(0, 45) +
        "_" +
        createHash("sha256").update(raw).digest("hex").slice(0, 12);
    catalog.set(name, {
      tool,
      namespace,
      schema: {
        name,
        description: tool.description,
        inputSchema:
          tool.type === "custom"
            ? {
                type: "object",
                properties: { input: { type: "string" } },
                required: ["input"],
              }
            : tool.parameters ?? { type: "object", properties: {} },
      },
    });
  }
  for (const tool of body.tools ?? []) add(tool);
  for (const item of body.input) {
    if (item.type === "additional_tools")
      for (const tool of item.tools) add(tool);
  }
  if (!catalog.size) return;
  let queue = Promise.resolve();

  return {
    catalog: createHash("sha256")
      .update(
        JSON.stringify([...catalog.values()].map((entry) => entry.schema))
      )
      .digest("hex"),

    async handle(req, res) {
      if (req.method !== "POST") return res.writeHead(405).end();
      let message;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        message = JSON.parse(Buffer.concat(chunks));
      } catch {
        return res.writeHead(400).end();
      }
      if (!message || typeof message !== "object")
        return res.writeHead(400).end();
      const { id, method, params } = message;
      if (id == null) return res.writeHead(202).end();
      const reply = (value) =>
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ jsonrpc: "2.0", id, ...value }));
      if (method === "initialize")
        return reply({
          result: {
            protocolVersion: params?.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "codex", version: "1" },
          },
        });
      if (method === "ping") return reply({ result: {} });
      if (method === "tools/list")
        return reply({
          result: { tools: [...catalog.values()].map((v) => v.schema) },
        });
      const entry = catalog.get(params?.name);
      if (method !== "tools/call" || !entry)
        return reply({
          error: { code: -32601, message: "Unknown Codex tool" },
        });
      const { tool, namespace } = entry;
      const args = params.arguments ?? {};
      const custom = tool.type === "custom";
      const call = {
        type: custom ? "custom_tool_call" : "function_call",
        name: tool.name,
        namespace,
        call_id: "call_" + randomUUID(),
        ...(custom
          ? { input: args.input }
          : { arguments: JSON.stringify(args) }),
      };
      queue = queue.then(async () => {
        if (signal.aborted || res.destroyed) return res.end();
        try {
          const output = await dispatch(call);
          const content = (Array.isArray(output) ? output : [output]).map(
            (part) => {
              if (part?.type === "input_image") {
                const match = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(
                  part.image_url
                );
                if (match)
                  return { type: "image", mimeType: match[1], data: match[2] };
              }
              return {
                type: "text",
                text:
                  typeof part === "string"
                    ? part
                    : part?.text ?? JSON.stringify(part),
              };
            }
          );
          reply({ result: { content } });
        } catch {
          res.end();
        }
      });
    },
  };
}
