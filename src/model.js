function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`缺少环境变量 ${name}。见 README，不要把 key 写进仓库。`);
  }
  return value.trim();
}

export function modelConfig() {
  return {
    model: process.env.TALKTALK_MODEL?.trim() || "gemini-4-neon",
    baseUrl: required("TALKTALK_BASE_URL").replace(/\/$/, ""),
    apiKey: required("TALKTALK_API_KEY"),
  };
}

export async function complete({ system, messages, temperature = 0.7 }) {
  const { model, baseUrl, apiKey } = modelConfig();
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature,
      messages: [{ role: "system", content: system }, ...messages],
    }),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`模型请求失败 ${response.status}: ${body.slice(0, 400)}`);
  }
  const data = JSON.parse(body);
  const text = data.choices?.[0]?.message?.content;
  if (!text || !String(text).trim()) {
    throw new Error("模型没有返回可说的话");
  }
  return String(text).trim();
}

export function parseMood(text) {
  const match = String(text).match(/\{[\s\S]*\}/);
  if (!match) throw new Error("心情更新不是 JSON");
  const parsed = JSON.parse(match[0]);
  if (!parsed.mood || !parsed.attitude) throw new Error("心情更新缺字段");
  return { mood: String(parsed.mood), attitude: String(parsed.attitude) };
}
