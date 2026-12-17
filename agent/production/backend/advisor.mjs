const priority = { block: 3, warn: 2, info: 1, pass: 0 };
const actions = {
  category: "请改选启用的费用分类，再重新预检。",
  receipt: "请补齐分类要求的票据，再重新预检。",
  date: "请核对实际发生日期，修正后重新预检。",
  limit: "请人工核对费用用途和超限原因；若决定通过，请填写审核说明。",
  duplicate: "请人工比对原票据及已提交记录；现有依据不足时补充票据号或附件。",
  ready: "请按工作台流程提交或复核，最终决定由审核员作出。",
};

export function makeOllamaAdvisor({ model, origin = "http://127.0.0.1:11434", fetcher = fetch }) {
  if (!model?.trim()) return undefined;
  const base = new URL(origin);
  if (!["http:", "https:"].includes(base.protocol) ||
      base.username || base.password || base.search || base.hash || base.pathname !== "/")
    throw new Error("EXPENSE_OLLAMA_URL must be an HTTP(S) origin.");
  const selectedModel = model.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,119}$/.test(selectedModel))
    throw new Error("EXPENSE_OLLAMA_MODEL is not a valid model name.");
  const endpoint = new URL("/api/chat", base);
  let running = 0;

  return async (checks) => {
    if (running >= 2) return { status: 503, error: "模型正在处理其他请求，请稍后重试。" };
    const candidates = checks.filter((item) => item.level !== "pass");
    const highest = Math.max(0, ...candidates.map((item) => priority[item.level]));
    const options = highest
      ? candidates.filter((item) => priority[item.level] === highest).map((item) => item.code)
      : ["ready"];
    const request_id = crypto.randomUUID();
    const start = Date.now();
    const started_at = new Date(start).toISOString();
    let outcome = "unavailable";
    running++;
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(18000),
        body: JSON.stringify({
          model: selectedModel,
          stream: false,
          format: {
            type: "object",
            properties: { focus: { type: "string", enum: options } },
            required: ["focus"],
            additionalProperties: false,
          },
          options: { temperature: 0, num_predict: 128 },
          messages: [
            {
              role: "system",
              content: "为报销人工复核选择最先处理的一项，仅输出 JSON 的 focus。分类不可用先更换分类；缺票或日期异常需补正；超限和疑似重复需要人工核验。只能从 allowed_focus 选择。ready 表示可以进入人工流程。",
            },
            {
              role: "user",
              content: JSON.stringify({
                checks: checks.map(({ code, level }) => ({ code, level })),
                allowed_focus: options,
              }),
            },
          ],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Ollama returned a service error");
      }
      outcome = "invalid";
      const result = await response.json();
      const reply = JSON.parse(result.message?.content || "null");
      if (!result.done || !reply || Object.keys(reply).length !== 1 || !options.includes(reply.focus))
        throw new Error("Ollama response did not match the allowed focus");

      const check = checks.find(({ code }) => code === reply.focus);
      outcome = "ok";
      return {
        focus: reply.focus,
        rule: check?.rule ?? "规则预检通过",
        evidence: check?.note ?? "当前预检没有阻断、预警或待核实项。",
        action: actions[reply.focus],
        provider: "Ollama",
        model: selectedModel,
        request_id,
        started_at,
        duration_ms: Date.now() - start,
        eval_count: Number.isSafeInteger(result.eval_count) ? result.eval_count : null,
      };
    } catch (error) {
      if (error.name === "TimeoutError" || error.name === "AbortError") outcome = "timeout";
      const message = {
        unavailable: "无法连接模型或模型尚未就绪。",
        invalid: "模型结果无法按预检依据核验。",
        timeout: "模型响应超时。",
      }[outcome];
      return {
        status: outcome === "invalid" ? 502 : 503,
        error: `${message}规则预检仍可使用。调用编号 ${request_id}`,
      };
    } finally {
      running--;
      console.info("expense_model_advice", {
        request_id,
        model: selectedModel,
        started_at,
        duration_ms: Date.now() - start,
        outcome,
      });
    }
  };
}
