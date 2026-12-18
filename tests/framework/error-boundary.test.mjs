import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium } from "playwright";

test("the installed App Router retries a failed server render with refreshed cookies", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const fixture = await mkdtemp(path.join(tmpdir(), "finanpt-boundary-"));
  const cli = path.join(root, "node_modules/next/dist/bin/next");
  const options = { cwd: fixture, windowsHide: true, env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } };
  let server;
  let browser;
  try {
    await mkdir(path.join(fixture, "app"));
    await symlink(path.join(root, "node_modules"), path.join(fixture, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    await writeFile(path.join(fixture, "package.json"), '{"name":"boundary-fixture","private":true}');
    await copyFile(path.join(root, "src/app/error.tsx"), path.join(fixture, "app/error.tsx"));
    await writeFile(path.join(fixture, "app/layout.jsx"), "export default function Layout({children}) { return <html><body>{children}</body></html> }");
    await writeFile(path.join(fixture, "app/page.jsx"), `import { cookies } from "next/headers";
      export default async function Page() {
        if (!(await cookies()).has("recovered")) throw new Error("synthetic-error-detail");
        return <h1>Recovered</h1>;
      }`);
    const build = spawnSync(process.execPath, [cli, "build", "--webpack"], { ...options, encoding: "utf8", timeout: 120000 });
    assert.equal(build.status, 0, build.stdout + build.stderr);
    const socket = createServer();
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    const origin = "http://127.0.0.1:" + port;
    server = spawn(process.execPath, [cli, "start", "-H", "127.0.0.1", "-p", String(port)], { ...options, stdio: "ignore" });
    for (let i = 0; i < 100; i++) {
      if (await fetch(origin).then(() => true, () => false)) break;
      assert.equal(server.exitCode, null);
      await wait(100);
    }
    browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : "chromium" });
    const page = await browser.newPage();
    await page.goto(origin);
    await page.getByRole("heading", { name: "화면을 불러오지 못했습니다." }).waitFor();
    assert.ok(!(await page.locator("body").innerText()).includes("synthetic-error-detail"));
    await page.context().addCookies([{ name: "recovered", value: "1", url: origin }]);
    await page.getByRole("button", { name: "다시 시도" }).click();
    await page.getByRole("heading", { name: "Recovered" }).waitFor();
  } finally {
    await browser?.close();
    if (server && server.exitCode === null) {
      const stopped = once(server, "close");
      server.kill();
      await stopped;
    }
    await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
  }
});
