const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  net = require("node:net"),
  { execFile } = require("node:child_process");
test("1.8 schema includes 50 tools", () => {
  const r = JSON.parse(
    require("child_process").execFileSync(process.execPath, [
      "app/cli.cjs",
      "get_capabilities",
    ]),
  );
  assert.equal(r.data.tools.length, 50);
  for (const name of ["batch_ops", "shot_create_full", "project_summary"])
    assert(r.data.tools.some((t) => t.name === name));
});
for (const [name, code, answer] of [
  ["disconnect", "DISCONNECTED", (s) => s.end()],
  ["invalid response", "BAD_RESPONSE", (s) => s.end("?\n")],
  ["stalled server", "TIMEOUT", (s) => {}],
])
  test(name, { timeout: 31000 }, async (t) => {
    const dir = fs.mkdtempSync(path.resolve("../test-ipc-")),
      pipe =
        process.platform === "win32"
          ? "\\\\.\\pipe\\pm-test-" + crypto.randomUUID()
          : path.join(dir, "local.sock");
    const server = net.createServer((s) => s.once("data", () => answer(s)));
    t.after(() => {
      server.close();
      fs.rmSync(dir, { force: true, recursive: true });
    });
    fs.copyFileSync("app/cli.cjs", path.join(dir, "cli.cjs"));
    fs.writeFileSync(
      path.join(dir, "session.json"),
      JSON.stringify({ pipe, token: "local-test" }),
    );
    await new Promise((resolve) => server.listen(pipe, resolve));
    const r = await new Promise((ok, fail) =>
      execFile(
        process.execPath,
        [path.join(dir, "cli.cjs"), "doctor"],
        { windowsHide: true, timeout: 29000 },
        (e, out) => (out ? ok(JSON.parse(out)) : fail(e)),
      ),
    );
    assert.equal(r.error_code, code);
    assert.equal(r.retryable, true);
  });
