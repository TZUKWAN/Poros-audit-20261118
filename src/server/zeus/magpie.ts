/**
 * Magpie 模型网关连接（规范 V1 §7.3）。
 * 测试分三段：连通 → 模型目录（发现成功 ≠ 生成成功）→ 真实流式生成。
 * 网关地址默认探测本机 Magpie（127.0.0.1:3425），允许用户改指其他实例。
 */

export interface MagpieConfig {
  baseUrl: string;
  apiKey: string | null;
  defaultModel: string | null;
}

export interface MagpieTestResult {
  reachable: { ok: boolean; detail: string; ms: number };
  models: { ok: boolean; detail: string; count: number; sample: string[] };
  generation: {
    ok: boolean;
    detail: string;
    model: string | null;
    firstTokenMs: number | null;
    totalMs: number | null;
  };
}

export const DEFAULT_MAGPIE_BASEURL = "http://127.0.0.1:3425";

function normalizeBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") return "连接超时";
    return error.message;
  }
  return String(error);
}

export async function testMagpieConnection(
  config: Pick<MagpieConfig, "baseUrl" | "apiKey">,
  options: { probeModel?: string; generate?: boolean } = {},
): Promise<MagpieTestResult> {
  const base = normalizeBase(config.baseUrl || DEFAULT_MAGPIE_BASEURL);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;

  // 1) 连通性：任意 HTTP 响应都算网络可达
  const reachableStarted = Date.now();
  let reachable: MagpieTestResult["reachable"];
  try {
    const response = await withTimeout(
      (signal) => fetch(base, { headers, signal, redirect: "manual" }),
      6000,
    );
    void response.body?.cancel();
    reachable = { ok: true, detail: "网关可达", ms: Date.now() - reachableStarted };
  } catch (error) {
    reachable = { ok: false, detail: describeError(error), ms: Date.now() - reachableStarted };
  }
  if (!reachable.ok) {
    return {
      reachable,
      models: { ok: false, detail: "未执行：网关不可达", count: 0, sample: [] },
      generation: { ok: false, detail: "未执行：网关不可达", model: null, firstTokenMs: null, totalMs: null },
    };
  }

  // 2) 模型目录（发现成功 ≠ 生成成功）
  let sample: string[] = [];
  let modelsOk = false;
  let modelsDetail = "";
  try {
    const response = await withTimeout(
      (signal) => fetch(`${base}/v1/models`, { headers, signal }),
      8000,
    );
    if (!response.ok) {
      modelsDetail = `目录请求 HTTP ${response.status}`;
      void response.body?.cancel();
    } else {
      const body = (await response.json()) as { data?: Array<{ id?: string }> };
      sample = (body.data ?? [])
        .map((m) => (typeof m?.id === "string" ? m.id : ""))
        .filter(Boolean)
        .slice(0, 20);
      modelsOk = true;
      modelsDetail = `发现 ${body.data?.length ?? sample.length} 个模型`;
    }
  } catch (error) {
    modelsDetail = `目录请求失败：${describeError(error)}`;
  }

  // 3) 真实流式生成（用目录第一个模型或指定模型）
  const model = options.probeModel || sample[0] || null;
  let generation: MagpieTestResult["generation"] = {
    ok: false,
    detail: "未执行：目录中无可用模型",
    model,
    firstTokenMs: null,
    totalMs: null,
  };
  if (model && options.generate !== false) {
    const started = Date.now();
    try {
      const response = await withTimeout(
        (signal) =>
          fetch(`${base}/v1/chat/completions`, {
            method: "POST",
            headers,
            signal,
            body: JSON.stringify({
              model,
              stream: true,
              max_tokens: 16,
              messages: [{ role: "user", content: "回复一个字：好" }],
            }),
          }),
        30000,
      );
      if (!response.ok || !response.body) {
        const text = await response.text().catch(() => "");
        generation = {
          ok: false,
          detail: `生成请求 HTTP ${response.status}${text ? `：${text.slice(0, 200)}` : ""}`,
          model,
          firstTokenMs: null,
          totalMs: Date.now() - started,
        };
      } else {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let firstTokenMs: number | null = null;
        let chunks = 0;
        const readDeadline = Date.now() + 25000;
        while (Date.now() < readDeadline) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks += 1;
          if (firstTokenMs === null && decoder.decode(value).includes('"delta"')) {
            firstTokenMs = Date.now() - started;
            break;
          }
          if (chunks > 200) break;
        }
        await reader.cancel().catch(() => {});
        generation = {
          ok: firstTokenMs !== null || chunks > 0,
          detail:
            firstTokenMs !== null
              ? `流式生成已确认（首块 ${firstTokenMs}ms）`
              : chunks > 0
                ? `已收到 ${chunks} 个数据块（未解析出增量字段）`
                : "流已结束但未收到数据块",
          model,
          firstTokenMs,
          totalMs: Date.now() - started,
        };
      }
    } catch (error) {
      generation = {
        ok: false,
        detail: `生成失败：${describeError(error)}`,
        model,
        firstTokenMs: null,
        totalMs: Date.now() - started,
      };
    }
  }

  return {
    reachable,
    models: { ok: modelsOk, detail: modelsDetail, count: sample.length, sample },
    generation,
  };
}
