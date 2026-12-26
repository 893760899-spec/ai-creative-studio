const fs = require("fs"),
  path = require("path"),
  net = require("net"),
  crypto = require("crypto"),
  os = require("os");
const { app, ipcMain, shell } = require("electron");
const { allowed, secure, checkDir, copyInbox } = require("./storage");
module.exports = function bridge(win, ops, enabled, saved, remember) {
  const profile = app.getPath("userData");
  let root,
    inbox,
    session,
    cli,
    token,
    pipe,
    notice = "";
  function select(folder) {
    root = folder;
    inbox = path.join(root, "inbox");
    session = path.join(root, "session.json");
    cli = path.join(root, "cli.cjs");
  }
  select(allowed(saved) ? saved : path.join(profile, "AI"));
  let running = false,
    quitting = false,
    queue = Promise.resolve();
  const pending = new Map();
  ipcMain.on("canvas-answer", (e, { key, result }) => {
    if (e.sender === win.webContents) pending.get(key)?.(result);
  });
  const failure = (code, message) => ({
    ok: false,
    code,
    message,
    retryable: true,
  });
  const interrupt = () => {
    for (const done of [...pending.values()])
      done(failure("RENDERER_GONE", "工作台已重载，请重新读取项目后重试"));
  };
  win.webContents.on("render-process-gone", interrupt);
  win.webContents.on("destroyed", interrupt);
  win.webContents.on("did-start-loading", interrupt);
  const request = (q, socket, until) =>
    new Promise((resolve) => {
      const key = crypto.randomUUID(),
        done = (r) => {
          clearTimeout(timer);
          socket.off("close", lost);
          pending.delete(key);
          resolve({ ...r, request_id: q.request_id });
        };
      const lost = () =>
        done(failure("DISCONNECTED", "连接中断，请核对项目状态"));
      const timer = setTimeout(
        () => done(failure("TIMEOUT", "工作台响应超时，请先查询原操作再重试")),
        Math.max(1, until - Date.now()),
      );
      socket.once("close", lost);
      if (win.isDestroyed() || win.webContents.isDestroyed()) return lost();
      pending.set(key, done);
      if (["review_request", "submit_generation"].includes(q.name)) {
        win.show();
        win.focus();
      }
      try {
        win.webContents.send("canvas-command", {
          key,
          name: q.name,
          args: q.args,
        });
      } catch {
        lost();
      }
    });
  const server = net.createServer((socket) => {
    let data = "";
    const until = Date.now() + 22000;
    socket.setTimeout(30000, () => socket.destroy());
    socket
      .on("error", () => {})
      .setEncoding("utf8")
      .on("data", (b) => {
        data += b;
        if (data.length > 2000000) return socket.destroy();
        if (!data.includes("\n")) return;
        socket.pause();
        try {
          const q = JSON.parse(data);
          if (
            !running ||
            q.token !== token ||
            !q.args ||
            typeof q.args !== "object"
          )
            return socket.destroy();
          queue = queue
            .then(() =>
              socket.destroyed || Date.now() >= until
                ? failure("QUEUE_TIMEOUT", "等待超时，未执行，可重试")
                : running && token === q.token
                  ? request(q, socket, until)
                  : { ok: false, code: "OFFLINE" },
            )
            .then(
              (r) =>
                !socket.destroyed &&
                socket.end(
                  JSON.stringify(r)
                    .replace(/https?:[^"\s]+/gi, "[链接]")
                    .replace(/(?:sk-|AKID)[\w-]{12,}/g, "[隐藏]") + "\n",
                ),
            )
            .catch(() => socket.destroy());
        } catch {
          socket.destroy();
        }
      });
  });
  function toggle(on) {
    if (on === running) return;
    if (on) {
      secure(root);
      if (!fs.existsSync(inbox)) fs.mkdirSync(inbox);
      checkDir(inbox);
      for (const file of [session, cli, path.join(root, "aistudio.cmd")]) {
        if (fs.existsSync(file)) {
          const st = fs.lstatSync(file);
          if (!st.isFile() || st.nlink !== 1)
            throw Error("AI 目录存在不安全链接");
        }
      }
      token = crypto.randomBytes(32).toString("hex");
      pipe = "\\\\.\\pipe\\aistudio-" + crypto.randomUUID();
      notice = "";

      fs.copyFileSync(path.join(__dirname, "cli.cjs"), cli);
      fs.writeFileSync(
        path.join(root, "aistudio.cmd"),
        '@echo off\r\nchcp 65001>nul\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"' +
          process.execPath +
          '" "%~dp0cli.cjs" %*\r\n',
      );
      fs.writeFileSync(session, JSON.stringify({ pipe, token }));
      server.listen(pipe);
    } else {
      token = null;
      try {
        fs.rmSync(session, { force: true });
      } catch {
        notice = "原磁盘离线，旧会话已失效";
      }
      interrupt();
      server.close();
    }
    running = on;
  }
  app.on("before-quit", () => {
    quitting = true;
    if (running) toggle(false);
  });
  win.on("close", (e) => {
    if (running && !quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  if (enabled)
    try {
      toggle(true);
    } catch {
      notice = "原目录不可用，连接已暂停。请重新选择本地目录。";
    }
  ops.connection = async ({ action, client } = {}) => {
    let moved = false,
      copied = 0;
    if (action === "relocate") {
      if (running || pending.size)
        throw Error("请先关闭 AI 连接，等待请求完成再更换目录");
      const choice = await require("electron").dialog.showOpenDialog(win, {
        title: "选择非 C 盘的工作目录，将新建独立的AI Creative Studio AI 文件夹",
        defaultPath: profile,
        properties: ["openDirectory", "createDirectory"],
      });
      if (!choice.canceled) {
        const parent = checkDir(choice.filePaths[0]);
        const next = path.join(
          parent,
          "AIStudio-AI-" + crypto.randomUUID().slice(0, 8),
        );
        secure(next);
        const dest = path.join(next, "inbox");
        fs.mkdirSync(dest);
        try {
          copied = copyInbox(inbox, dest);
          remember(next);
          select(next);
          notice =
            "已切换，复制 " +
            copied +
            " 份媒体，旧文件保留。开启连接后请更新客户端 MCP 路径。";
          moved = true;
        } catch (e) {
          throw Error("切换失败，原路径不变。" + e.message);
        }
      }
    }

    const spec = {
      command: process.execPath,
      args: [cli, "mcp", "serve"],
      env: { ELECTRON_RUN_AS_NODE: "1" },
    };

    if (action === "enable" || action === "disable")
      toggle(action === "enable");
    if (action === "folder") await shell.openPath(checkDir(root));
    if (action === "profile") await shell.openPath(checkDir(profile));
    if (action === "install" && running) {
      const home = os.homedir(),
        codex = client === "Codex",
        claude = client === "Claude Code";
      const target = codex
        ? path.join(
            process.env.CODEX_HOME || path.join(home, ".codex"),
            "config.toml",
          )
        : claude
          ? path.join(home, ".claude.json")
          : path.join(home, ".gemini", "antigravity", "mcp_config.json");
      if (!allowed(target))
        throw Error(
          "客户端配置在 C 盘，未写入。请使用复制 MCP 或把客户端配置切换到其他盘。",
        );
      fs.mkdirSync(path.dirname(target), { recursive: true });
      checkDir(path.dirname(target));
      const old = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
      let text;
      if (codex) {
        if (/mcp_servers\.(?:"aistudio"|aistudio)\b/.test(old))
          throw Error("已有AI Creative Studio配置，请手动核对");
        text =
          old +
          "\n[mcp_servers.aistudio]\ncommand = " +
          JSON.stringify(spec.command) +
          "\nargs = " +
          JSON.stringify(spec.args) +
          '\nenv = { ELECTRON_RUN_AS_NODE = "1" }\n';
      } else {
        const c = JSON.parse(old.trim() || "{}");
        c.mcpServers ??= {};
        if (c.mcpServers.aistudio) throw Error("已有AI Creative Studio配置，请手动核对");
        c.mcpServers.aistudio = spec;
        text = JSON.stringify(c, null, 2);
      }
      if (old)
        fs.copyFileSync(target, target + ".aistudio-" + Date.now() + ".bak");
      fs.writeFileSync(target + ".aistudio.tmp", text, { flag: "wx" });
      fs.renameSync(target + ".aistudio.tmp", target);
    }
    return { running, root, spec, profile, notice, moved, copied };
  };
  ops.inbox = (a) => {
    const { name, project, category } = typeof a === "string" ? { name: a } : a;
    if (
      !running ||
      !/^[-\p{L}\p{N} _().]+\.(jpg|jpeg|png|webp|mp4|mp3|wav|m4a)$/iu.test(name)
    )
      throw Error("仅可导入收件箱内的媒体文件");
    const file = path.join(inbox, name),
      stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 100000000) throw Error("文件无效");
    return ops.ingest([
      { name, project, category, bytes: fs.readFileSync(file) },
    ])[0];
  };
};
