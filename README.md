# 🤝 双人合作闯关跑酷 · Coop Runner

一款**两人必须相互配合才能通关**的横版合作闯关网页小游戏。纯前端 Canvas 渲染 + Node.js/Socket.io 联机，无其他外部资源。

## 🌐 在线试玩

- 📦 源码仓库：https://github.com/tqy719/coop-runner
- 🎮 在线试玩（静态版，支持同屏双人 / 单人练习）：https://tqy719.github.io/coop-runner/
- 🔗 完整联机版：需要运行 Node 服务器（见下方「本地运行 / 部署」），异地联机用内网穿透或部署到 Node 平台

---

## 🎮 核心玩法：合作闯关

两名玩家（红 / 蓝）在同一横版场景中前进，**单人无法通关**，必须配合：

| 机制 | 说明 |
|---|---|
| 🙌 叠罗汉 / 搭人梯 | 一人蹲下，另一人跳上其头顶，再借力跳上高台，然后拉对方上来 |
| 🔘 机关联动 | 一人踩下机关板为队友开门，门会延时关闭，需卡时间配合 |
| 🌉 人肉桥梁 | 一人站到断桥锚点顶住桥板，另一人通过后再接应 |
| 🤝 拉手救援 | 一方坠落深渊会悬挂在边缘，另一方靠近后按「动作」拉回 |

终点需**两人都到达**才算过关。撞到尖刺/障碍不会结束游戏，而是**短暂无敌 + 回到检查点重生**。

---

## 🕹️ 操作方式

| 玩家 | 移动 | 跳跃 | 下蹲 / 动作 |
|---|---|---|---|
| 玩家1（红） | A / D | W 或 空格 | S |
| 玩家2（蓝） | ← / → | ↑ | ↓ |

> 「下蹲/动作」键是多功能键：下蹲（压低身体让队友踩头）、拉人上来、拉手救援。

**三种模式**：
- 🎮 **同屏双人**：一台电脑两副键盘（或键盘 + 触屏）
- 🤖 **单人练习**：AI 幽灵队友自动完成它的分工（会翻墙、踩板、架桥、救援）
- 🌐 **远程联机**：创建房间拿 4 位房间号，对方加入即可

手机端自动显示左右两套虚拟按键（红左蓝右）。

---

## 🚀 本地运行

需要 Node.js ≥ 16：

```bash
cd coop-runner
npm install       # 安装 socket.io
npm start         # 启动服务器，默认端口 3000
```

浏览器打开 **http://localhost:3000** 即可。两台设备联机时：

- 同一局域网：另一台设备访问 `http://<你的局域网IP>:3000`
- 异地联机：用内网穿透（如 `npx localtunnel --port 3000`、ngrok、cpolar）拿到公网地址分享给对方

> 局域网 IP 查看：Windows `ipconfig`，Mac/Linux `ifconfig`。

### 单机离线
同屏双人、单人练习两种模式**不需要服务器**，直接双击 `index.html` 也能玩（联机按钮会提示需要启动服务器）。

---

## ☁️ 部署到服务器

任何支持 Node.js 的平台均可：

```bash
npm install
PORT=3000 npm start
```

或用 PM2 守护：

```bash
npm i -g pm2
pm2 start server.js --name coop-runner
```

如需部署到 **GitHub Pages / 静态托管**：本项目联机依赖 WebSocket 服务器，静态托管只能玩「同屏双人 / 单人练习」，无法联机。

### Render 免费部署（推荐，支持完整联机）

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/tqy719/coop-runner)

1. 访问 https://render.com → 用 **GitHub 账号登录**并授权；
2. Dashboard 点 **New +** → **Blueprint** → 选择 `tqy719/coop-runner` 仓库；
3. 点 **Apply**，Render 会自动 `npm install` 并启动，约 1 分钟拿到 `https://coop-runner.onrender.com` 地址；
4. 把该地址分享给队友即可联机。

> 注意：Render 免费版闲置 15 分钟后会休眠，下次访问首次加载约需 30 秒唤醒。

---

## ⚙️ 可调参数

**客户端** `index.html` 顶部：
- `GRAVITY` / `MOVE_SPEED` / `JUMP_VY` / `STACK_JUMP_VY`：重力、移速、普通跳、叠罗汉跳高度
- `PULL_RANGE` / `RESCUE_RANGE` / `HANG_TIME`：拉人距离、救援距离、悬挂等待时长
- `INVINCIBLE_MS`：撞障碍后无敌时长

**服务端** `server.js` 顶部：
- `PORT`：端口
- `RECONNECT_GRACE`：断线重连宽限期

**关卡** `index.html` 的 `buildLevels()`：平台、高墙、机关板/门、断桥、尖刺、救援点、检查点、终点，都可自由增删。

---

## 🧱 项目结构

```
coop-runner/
├── server.js           # Socket.io 联机服务器（房间/准备/重连/房主转移/排行榜）
├── package.json
├── index.html          # 客户端：Canvas 渲染 + 物理 + 合作机制 + 音频 + 网络 + UI
└── README.md
```

## 🏆 计分规则

- 用时越短、配合次数越多，分数越高：`得分 = max(200, 3000 − 用时秒×8) + 配合次数×60`
- 联机模式通关后写入**全局排行榜**（内存，服务器重启清空），大厅和结算界面可查看

## 🧩 联机架构说明

- 每位玩家**对自身角色本地模拟**（客户端预测），服务器只做**转发**；
- 对手状态采用**快照 + 插值缓冲**（延迟 100ms）平滑网络抖动；
- 断线自动重连、刷新页面凭 token 恢复；房主退出自动转移给另一位玩家。
