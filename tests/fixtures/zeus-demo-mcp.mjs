// ZEUS MCP 验收夹具：最小 stdio MCP 服务器（换行分隔 JSON-RPC），
// 暴露真实工具 demo_add，供 T22「添加→真实握手→工具清单」验收使用。
// 只实现验收所需协议子集；不含任何模拟成功标签。
import { createInterface } from "node:readline";

const tools = [
  {
    name: "demo_add",
    description: "把两个数字相加（ZEUS 第七/第八项验收夹具）",
    inputSchema: {
      type: "object",
      properties: { a: { type: "number" }, b: { type: "number" } },
      required: ["a", "b"],
    },
  },
];

let initialized = false;
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.id === undefined || message.id === null) return;
  if (message.method === "initialize") {
    initialized = true;
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "zeus-demo-mcp", version: "0.1.0" },
      },
    });
    return;
  }
  if (!initialized) {
    send({ jsonrpc: "2.0", id: message.id, error: { code: -32002, message: "Server not initialized" } });
    return;
  }
  if (message.method === "tools/list") {
    send({ jsonrpc: "2.0", id: message.id, result: { tools } });
    return;
  }
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    if (name === "demo_add" && Number.isFinite(args.a) && Number.isFinite(args.b)) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          content: [{ type: "text", text: String(args.a + args.b) }],
        },
      });
      return;
    }
    send({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: `未知工具：${name}` } });
    return;
  }
  send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
});
process.on("exit", () => process.exit(0));
