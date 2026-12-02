# TalkTalk

阶段 0：Mac 窗口里的一个人。状态在 `data/person.json`，已 gitignore。

## 打开窗口

Node 20+。在仓库根目录先装一次依赖：

```bash
npm install
```

密钥从环境变量进窗口，不进仓库：

```bash
export TALKTALK_MODEL=gemini-4-neon
export TALKTALK_BASE_URL=https://sapi.zly168.cn/v1
export TALKTALK_API_KEY=你的key
npm start
```

`npm start` 会弹出窗口。不要把 key 写进仓库。

## 第一次

窗口里填写名字和初始语气，点「就他了」。之后窗口标题和顶栏都是这个名字。

一场说完，点「这场结束」，才更新心情和对你的态度。直接关掉窗口不算结束这场，也不会改心情。

## 阶段 0 没有的

云端电脑、工具调用、技能总结、侧写改档、定时消息、记忆六层、语音、形象、多用户、支付。花钱、对外发消息、删除在 `src/gates.js` 里标成永远先问，阶段 0 没有这些工具。
