# TalkTalk · 私人大师助理团

跨平台（Win 掌机 + Mac + 手机）、任意网络秒连的私人多 Bot 助理系统。底层直接驱动本机官方 `agy`（完整继承 Antigravity 的 Gemini 额度、MCP/Hindsight 记忆、Skills 与本地文件/终端能力），通过极薄云端 WebSocket 中继彻底绕开 WebRTC / 公司防火墙限制。

## 架构

- `bots/`：大师与助理人格配置（首批：`edith.json` 伊迪丝总指挥 + `musk.json` 马斯克；新增大师只需放一个 `.json` 文件）
- `relay/`：极薄云端中继 + 手机/桌面自适应 Web 聊天室（只做加密传话，绝不放模型与密钥）
- `runner/`：Win + Mac 通用节点执行器（主动外连云端中继，自动心跳重连，驱动本机 `agy`）

## 启动本地执行节点（Win 掌机 / Mac 通用，零密令配对）

所有主密令与设备权限统一由云端管理，端侧机器无需手工填写任何共享 token：

1. 安装依赖（Node 20+）：
   ```bash
   npm install --omit=dev
   ```
2. （可选）在根目录创建 `.env` 自定义节点名（不建也会用默认配置）：
   ```env
   TALKTALK_RELAY_URL=ws://154.8.174.86/talk/ws
   TALKTALK_NODE_NAME=🏠 家里掌机
   ```
3. 启动 Runner：
   ```bash
   npm run runner
   # 临时电脑（如公司 Mac，工牌仅放内存绝不落盘）：
   node runner/runner.js --ephemeral
   ```
4. 打开手机或浏览器 `http://154.8.174.86/talk/`，在侧栏看到新设备的配对码，点一下 **「批准接入」** 即可自动上线！随时可在网页端一键 **「吊销」** 任意设备。

## 安全红线

- `.env`、`data/`、`relay/data/` 均已加入 `.gitignore`，严禁将任何密钥提交进仓库。
- 花钱、外发、删除三类动作由规则硬约束：必须先向老板文字确认，严禁擅自执行。
