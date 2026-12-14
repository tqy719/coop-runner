/*
 * =====================================================================
 *  双人合作闯关跑酷 · 联机服务器
 *  Node.js + Socket.io
 *
 *  职责：
 *   1. 托管前端静态文件（public/ 目录）
 *   2. 房间管理：创建 / 加入 / 离开 / 准备 / 断线重连 / 房主转移
 *   3. 中转两位玩家的状态（客户端对自身角色本地模拟，服务器只做转发）
 *   4. 记录配合次数、通关成绩，维护全局排行榜
 *
 *  启动：npm install && npm start     （默认端口 3000）
 * =====================================================================
 */

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
const INDEX_FILE = path.join(__dirname, "index.html");

/* ---------------------------------------------------------------------
 * 静态文件服务（单机即用，无需额外服务器）
 * 客户端是单文件，只需提供 index.html；/socket.io/* 由 Socket.io 自行处理。
 * 这样也避免把服务器源码暴露给静态文件访问。
 * ------------------------------------------------------------------- */
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
  if (urlPath === "/" || urlPath === "/index.html") {
    fs.readFile(INDEX_FILE, (err, data) => {
      if (err) { res.writeHead(500); res.end("Server error"); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(data);
    });
    return;
  }
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("404 Not Found");
});

const io = new Server(server, { cors: { origin: "*" } });

/* ---------------------------------------------------------------------
 * 内存数据结构
 * ------------------------------------------------------------------- */
// rooms: Map<roomCode, room>
// room = {
//   code, host,           // host = socket.id，房主
//   state: 'lobby'|'playing',
//   levelIndex: 1,
//   coops: 0,             // 本局配合次数
//   startedAt: 0,         // 开始时间戳
//   players: { p1: {...}, p2: {...} }   // 槽位：p1 红 / p2 蓝
// }
const rooms = new Map();

// 全局排行榜（内存，重启清空）
const leaderboard = [];

const RECONNECT_GRACE = 60 * 1000; // 断线重连宽限期（毫秒）

/* ---------------------------------------------------------------------
 * 工具函数
 * ------------------------------------------------------------------- */
// 生成 4 位易读房间号（去掉易混淆字符 0/O/1/I）
function genCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[(Math.random() * chars.length) | 0]).join("");
  } while (rooms.has(code));
  return code;
}

function genToken() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

// 生成给客户端看的房间信息快照
function roomInfo(room) {
  const slots = ["p1", "p2"].map((slot) => {
    const p = room.players[slot];
    return {
      slot,
      name: p ? p.name : "",
      ready: p ? p.ready : false,
      connected: p ? p.connected : false,
    };
  });
  return { code: room.code, host: room.host, state: room.state, levelIndex: room.levelIndex, coops: room.coops, slots };
}

// 向房间内广播房间状态
function broadcastRoom(room) {
  io.to(room.code).emit("roomUpdate", roomInfo(room));
}

// 房主转移：给当前在线的另一位玩家
function promoteHost(room) {
  const alive = ["p1", "p2"].find((s) => room.players[s] && room.players[s].connected);
  if (alive) {
    room.host = room.players[alive].socketId;
    io.to(room.host).emit("hostChanged", { host: room.host });
  }
}

// 清理空房间（所有玩家都已离线且过了宽限期）
function maybeCleanup(room) {
  const anyAlive = ["p1", "p2"].some((s) => room.players[s] && room.players[s].connected);
  const anyReserved = ["p1", "p2"].some((s) => room.players[s] && room.players[s].reservedUntil > Date.now());
  if (!anyAlive && !anyReserved) {
    rooms.delete(room.code);
  }
}

// 计算成绩：时间越快越高，配合次数有加成
function calcScore(timeSec, coops) {
  const timeScore = Math.max(200, Math.round(3000 - timeSec * 8));
  return timeScore + coops * 60;
}

/* ---------------------------------------------------------------------
 * Socket 事件处理
 * ------------------------------------------------------------------- */
io.on("connection", (socket) => {
  /* ---------- 创建房间（房主占 p1 红） ---------- */
  socket.on("createRoom", (data, cb) => {
    const code = genCode();
    const room = {
      code,
      host: socket.id,
      state: "lobby",
      levelIndex: 1,
      coops: 0,
      startedAt: 0,
      players: {
        p1: { socketId: socket.id, name: (data && data.name) || "玩家1", ready: false, connected: true, token: genToken(), reservedUntil: 0 },
        p2: null,
      },
    };
    rooms.set(code, room);
    socket.data.room = code;
    socket.data.slot = "p1";
    socket.join(code);
    cb({ ok: true, code, slot: "p1", token: room.players.p1.token, room: roomInfo(room) });
  });

  /* ---------- 加入房间（占 p2 蓝；支持断线重连） ---------- */
  socket.on("joinRoom", (data, cb) => {
    const code = ((data && data.code) || "").toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return cb({ ok: false, msg: "房间不存在" });

    // 断线重连：token 匹配某个断开的槽位
    if (data && data.token) {
      for (const slot of ["p1", "p2"]) {
        const p = room.players[slot];
        if (p && !p.connected && p.token === data.token) {
          p.connected = true;
          p.socketId = socket.id;
          p.reservedUntil = 0;
          socket.data.room = code;
          socket.data.slot = slot;
          socket.join(code);
          if (room.host === "" || !room.host) room.host = socket.id;
          io.to(code).emit("peerReconnected", { slot });
          broadcastRoom(room);
          return cb({ ok: true, code, slot, token: data.token, rejoin: true, room: roomInfo(room) });
        }
      }
    }

    // 正常加入：找空槽
    if (!room.players.p2) {
      room.players.p2 = { socketId: socket.id, name: (data && data.name) || "玩家2", ready: false, connected: true, token: genToken(), reservedUntil: 0 };
      socket.data.room = code;
      socket.data.slot = "p2";
      socket.join(code);
      broadcastRoom(room);
      return cb({ ok: true, code, slot: "p2", token: room.players.p2.token, room: roomInfo(room) });
    }

    return cb({ ok: false, msg: "房间已满" });
  });

  /* ---------- 准备 / 取消准备 ---------- */
  socket.on("ready", (data) => {
    const room = rooms.get(socket.data.room);
    if (!room || !room.players[socket.data.slot]) return;
    room.players[socket.data.slot].ready = !!data.ready;
    broadcastRoom(room);
  });

  /* ---------- 房主选择关卡 ---------- */
  socket.on("setLevel", (data) => {
    const room = rooms.get(socket.data.room);
    if (!room || socket.id !== room.host) return;
    const lv = parseInt(data && data.levelIndex, 10);
    if (lv >= 1 && lv <= 5) room.levelIndex = lv;
    broadcastRoom(room);
  });

  /* ---------- 房主开始游戏（要求双方都已准备） ---------- */
  socket.on("start", (data) => {
    const room = rooms.get(socket.data.room);
    if (!room || socket.id !== room.host || room.state !== "lobby") return;
    const p1 = room.players.p1, p2 = room.players.p2;
    if (!p1 || !p2 || !p1.connected || !p2.connected) return;
    if (!p1.ready || !p2.ready) return;
    room.state = "playing";
    room.coops = 0;
    room.startedAt = Date.now();
    io.to(room.code).emit("gameStart", { levelIndex: room.levelIndex, coops: 0 });
    broadcastRoom(room);
  });

  /* ---------- 玩家状态转发（客户端本地模拟，服务器中转给对手） ---------- */
  socket.on("playerState", (data) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const slot = socket.data.slot;
    // 转发给同房间的另一个在线玩家
    for (const other of ["p1", "p2"]) {
      if (other === slot) continue;
      const p = room.players[other];
      if (p && p.connected) io.to(p.socketId).emit("peerState", Object.assign({ slot }, data));
    }
  });

  /* ---------- 配合事件（搭人梯/踩机关/人肉桥/救援）计数 ---------- */
  socket.on("coopEvent", (data) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    room.coops += 1;
    io.to(room.code).emit("coopEvent", { slot: socket.data.slot, type: data && data.type, coops: room.coops });
  });

  /* ---------- 快捷表情转发 ---------- */
  socket.on("emoji", (data) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    for (const other of ["p1", "p2"]) {
      if (other === socket.data.slot) continue;
      const p = room.players[other];
      if (p && p.connected) io.to(p.socketId).emit("peerEmoji", { slot: socket.data.slot, emoji: data && data.emoji });
    }
  });

  /* ---------- 通关结算 ---------- */
  socket.on("levelComplete", (data) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const timeSec = Math.max(1, Math.round((Date.now() - room.startedAt) / 1000));
    const coops = room.coops;
    const score = calcScore(timeSec, coops);
    const entry = {
      name: [room.players.p1 && room.players.p1.name, room.players.p2 && room.players.p2.name].filter(Boolean).join(" + "),
      score,
      time: timeSec,
      coops,
      at: new Date().toLocaleString(),
    };
    leaderboard.push(entry);
    leaderboard.sort((a, b) => b.score - a.score);
    leaderboard.length = Math.min(leaderboard.length, 20);
    io.to(room.code).emit("levelComplete", { time: timeSec, coops, score, leaderboard: leaderboard.slice(0, 10) });
    room.state = "lobby";
    // 通关后回到大厅，重置准备状态，便于开启下一关
    for (const s of ["p1", "p2"]) if (room.players[s]) room.players[s].ready = false;
    broadcastRoom(room);
  });

  /* ---------- 请求排行榜 ---------- */
  socket.on("requestLeaderboard", (cb) => {
    if (typeof cb === "function") cb(leaderboard.slice(0, 10));
  });

  /* ---------- 离开房间（主动） ---------- */
  socket.on("leaveRoom", () => {
    handleLeave(socket);
  });

  /* ---------- 断线（含异常掉线） ---------- */
  socket.on("disconnect", () => {
    handleLeave(socket, true);
  });
});

// 处理离开/掉线：断线保留槽位进入重连宽限期，房主退出自动转移
function handleLeave(socket, byDisconnect) {
  const code = socket.data.room;
  if (!code) return;
  const room = rooms.get(code);
  if (!room) return;
  const slot = socket.data.slot;
  const p = room.players[slot];
  if (!p || p.socketId !== socket.id) return;

  if (byDisconnect) {
    // 异常掉线：标记离线，保留槽位供重连
    p.connected = false;
    p.reservedUntil = Date.now() + RECONNECT_GRACE;
    io.to(code).emit("peerDisconnected", { slot });
    if (room.host === socket.id) promoteHost(room);
  } else {
    // 主动离开：清空槽位
    room.players[slot] = null;
    if (room.host === socket.id) promoteHost(room);
  }

  socket.leave(code);
  delete socket.data.room;
  delete socket.data.slot;

  // 若房主离开后没有在线玩家，也保留房间到宽限期结束
  const anyAlive = ["p1", "p2"].some((s) => room.players[s] && room.players[s].connected);
  if (!anyAlive) room.host = "";

  broadcastRoom(room);
  maybeCleanup(room);
}

server.listen(PORT, () => {
  console.log("==============================================");
  console.log("  双人合作闯关跑酷 · 服务器已启动");
  console.log("  本机访问:  http://localhost:" + PORT);
  console.log("  局域网访问: http://<你的局域网IP>:" + PORT);
  console.log("==============================================");
});
