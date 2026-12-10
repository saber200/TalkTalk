#!/usr/bin/env node
/**
 * TalkTalk Built-in Side Browser CLI Controller
 * Talks to local Electron bridge on 127.0.0.1:3108
 *
 * Usage:
 *   node desktop/browser-ctl.mjs open <url>
 *   node desktop/browser-ctl.mjs snapshot
 *   node desktop/browser-ctl.mjs click <ref-or-text>
 *   node desktop/browser-ctl.mjs type <ref> <text> [--submit]
 *   node desktop/browser-ctl.mjs scroll [down|up|top|bottom] [amount]
 *   node desktop/browser-ctl.mjs screenshot
 */

const PORT = Number(process.env.TALKTALK_BROWSER_BRIDGE_PORT || 3108);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const [action, ...rest] = process.argv.slice(2);

if (!action || action === "-h" || action === "--help") {
  console.log(`TalkTalk Side Browser CLI:
  open <url>                    打开指定网址到右侧内置浏览器
  snapshot                      读取当前页标题、URL、正文与带 [ref] 编号的可交互元素
  click <ref|text>              点击指定 ref（如 e5）或包含指定文字的按钮/链接
  type <ref> <text> [--submit]  向指定 ref 输入框填值（加 --submit 自动回车提交）
  scroll [down|up|top|bottom]   滚动页面
  screenshot                    截取右侧浏览器画面并输出本地 PNG 路径`);
  process.exit(0);
}

let params = {};
if (action === "open") {
  params = { url: rest[0] || "" };
} else if (action === "click") {
  const target = rest.join(" ").trim();
  params = /^e\d+$/i.test(target) ? { ref: target } : { text: target };
} else if (action === "type") {
  const ref = rest[0] || "";
  const submit = rest.includes("--submit");
  const textParts = rest.slice(1).filter((x) => x !== "--submit");
  params = { ref, text: textParts.join(" "), submit };
} else if (action === "scroll") {
  params = { direction: rest[0] || "down", amount: Number(rest[1] || 560) };
}

try {
  const res = await fetch(`${BASE_URL}/cmd`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, params }),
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
