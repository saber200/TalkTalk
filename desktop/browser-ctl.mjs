#!/usr/bin/env node
/**
 * TalkTalk Built-in Side Browser CLI Controller (iframe-aware via Electron webFrameMain)
 * Talks to local Electron bridge on 127.0.0.1:3108
 *
 * Usage:
 *   node desktop/browser-ctl.mjs open <url>
 *   node desktop/browser-ctl.mjs frames
 *   node desktop/browser-ctl.mjs snapshot [--frame <n>]
 *   node desktop/browser-ctl.mjs click <ref|text> [--frame <n>]
 *   node desktop/browser-ctl.mjs type <ref> <text> [--submit] [--frame <n>]
 *   node desktop/browser-ctl.mjs scroll [down|up|left|right|top|bottom] [amount] [--frame <n>]
 *   node desktop/browser-ctl.mjs eval <js-code> [--frame <n>]
 *   node desktop/browser-ctl.mjs resize <width-px>
 *   node desktop/browser-ctl.mjs screenshot
 */

const PORT = Number(process.env.TALKTALK_BROWSER_BRIDGE_PORT || 3108);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const rawArgs = process.argv.slice(2);
const action = rawArgs[0];
const rest = [];
let frameIndex;
let sessionId = String(process.env.TALKTALK_SESSION_ID || "").trim();

for (let i = 1; i < rawArgs.length; i++) {
  if (rawArgs[i] === "--frame" && i + 1 < rawArgs.length) {
    frameIndex = Number(rawArgs[++i]);
  } else if (rawArgs[i] === "--session" && i + 1 < rawArgs.length) {
    sessionId = String(rawArgs[++i] || "").trim();
  } else {
    rest.push(rawArgs[i]);
  }
}

if (!action || action === "-h" || action === "--help") {
  console.log(`TalkTalk Side Browser CLI (多标签 + 跨域 iframe 穿透 + 人机控制权交接):
  open <url>                              智能打开网址（不覆盖已有不同页面）
  newtab <url>                            强制新建标签页打开指定网址
  tabs                                    列出所有已打开的浏览器标签页
  switchtab <id|index>                    切换到指定标签页（按 id 或 0 开始序号）
  closetab [id|index]                     关闭指定标签页（默认关闭当前页）
  control-status                          查询当前浏览器控制权归属（agent / user）
  frames                                  列出当前页主帧与所有子 iframe
  snapshot [--frame <n>]                  穿透全部 iframe 读取正文与带 ref 的可交互元素
  click <ref|text> [--frame <n>]          点击 ref（如 e5 或 f1_e8）或包含文字的元素
  type <ref> <text> [--submit]            向指定 ref 输入框填值
  scroll [down|up|left|right|top|bottom] [px] [--frame <n>]  智能滚动最大可滚容器或窗口
  eval <js> [--frame <n>]                 在指定帧执行 JS 表达式并返回结果
  resize <width>                          调整右侧浏览器宽度（360-1100px）
  screenshot                              截取右侧浏览器画面并输出本地 PNG 路径`);
  process.exit(0);
}

let params = {};
if (frameIndex !== undefined && Number.isInteger(frameIndex)) {
  params.frameIndex = frameIndex;
}

if (action === "open" || action === "newtab") {
  params.url = rest[0] || "";
} else if (action === "switchtab" || action === "closetab") {
  params.target = rest[0] || "";
} else if (action === "click") {
  const target = rest.join(" ").trim();
  if (/^(f\d+_)?e\d+$/i.test(target)) params.ref = target;
  else params.text = target;
} else if (action === "type") {
  const ref = rest[0] || "";
  const submit = rest.includes("--submit");
  const textParts = rest.slice(1).filter((x) => x !== "--submit");
  params = { ...params, ref, text: textParts.join(" "), submit };
} else if (action === "scroll") {
  params = { ...params, direction: rest[0] || "down", amount: Number(rest[1] || 560) };
} else if (action === "eval") {
  params = { ...params, code: rest.join(" ") };
} else if (action === "resize") {
  params = { ...params, width: Number(rest[0] || 760) };
}

try {
  const res = await fetch(`${BASE_URL}/cmd`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, params, sessionId }),
    signal: AbortSignal.timeout(22_000),
  });
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
  process.exit(data?.ok === false ? 1 : 0);
} catch (err) {
  console.error(
    JSON.stringify({
      ok: false,
      error: `无法连接 TalkTalk 桌面端浏览器控制桥 (${BASE_URL})，请确认已打开新版 TalkTalk 桌面 App。详情: ${err.message}`,
    })
  );
  process.exit(1);
}
