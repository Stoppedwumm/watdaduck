import test from "node:test";
import assert from "node:assert/strict";
import { io } from "socket.io-client";
import { createApp } from "../src/server.js";
const connect = (url) =>
  new Promise((resolve) => {
    const s = io(url, { transports: ["websocket"], forceNew: true });
    s.on("connect", () => resolve(s));
  });
const cmd = (s, type, data = {}) =>
  s.timeout(3000).emitWithAck("command", { type, data });
const snapshot = (s) => new Promise((resolve) => s.once("state", resolve));
test("real sockets create, join, restore state, transfer host, and leave", async () => {
  const app = await createApp({
    port: 0,
    host: "127.0.0.1",
    prepare: async (url) => ({ url, status: "embed" }),
  });
  const url = `http://127.0.0.1:${app.port}`;
  const sockets = [];
  try {
    assert.equal((await fetch(url + "/health")).status, 200);
    assert.match(await (await fetch(url)).text(), /whatdaduck/);
    const h = await connect(url);
    sockets.push(h);
    const hs = snapshot(h);
    const room = await cmd(h, "create", {
      name: "Host",
      settings: { showTutorial: false },
    });
    const initial = await hs;
    assert.equal(room.ok, true);
    const p = await connect(url);
    sockets.push(p);
    const ps = snapshot(p);
    const seat = await cmd(p, "join", { code: room.code, name: "Player" });
    const joined = await ps;
    assert.equal(joined.players.length, 2);
    assert(!JSON.stringify(joined).includes(room.token));
    assert.equal((await cmd(p, "start")).error, "hostOnly");
    const round = snapshot(p);
    await cmd(h, "start");
    const active = await round;
    assert.equal(active.phase, "prompt");
    p.disconnect();
    const q = await connect(url);
    sockets.push(q);
    const restored = snapshot(q);
    const resumed = await cmd(q, "join", {
      code: room.code,
      token: seat.token,
    });
    assert.equal(resumed.token, seat.token);
    const state = await restored;
    assert.equal(state.me, joined.me);
    assert.equal(state.deadline, active.deadline);
    const transferred = snapshot(q);
    await cmd(h, "leave");
    const next = await transferred;
    assert.equal(next.hostId, state.me);
    assert.equal((await cmd(h, "start")).error, "sessionExpired");
  } finally {
    sockets.forEach((s) => s.disconnect());
    await app.close();
  }
});

test("configured public origin supports proxy Host rewriting and rejects foreign origins", async () => {
  const app = await createApp({
    port: 0,
    host: "127.0.0.1",
    publicOrigin: "https://whatdaduck.stoppedwumm.net",
    prepare: async (url) => ({ url, status: "embed" }),
  });
  const clients = [];
  const dial = (origin) =>
    new Promise((resolve) => {
      const s = io(`http://127.0.0.1:${app.port}`, {
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
        timeout: 2000,
        extraHeaders: { Origin: origin },
      });
      clients.push(s);
      s.once("connect", () => resolve(true));
      s.once("connect_error", () => resolve(false));
    });
  try {
    assert.equal(await dial("https://whatdaduck.stoppedwumm.net"), true);
    assert.equal(await dial("https://unrelated.example"), false);
    assert.equal(await dial(`http://127.0.0.1:${app.port}`), true);
  } finally {
    clients.forEach((s) => s.disconnect());
    await app.close();
  }
});

test("bundled cutscene is served as MP4 with byte-range playback support", async () => {
  const app = await createApp({
    port: 0,
    host: "127.0.0.1",
    prepare: async (url) => ({ url, status: "embed" }),
  });
  try {
    const response = await fetch(
      `http://127.0.0.1:${app.port}/assets/random-bullshit-go.mp4`,
      { headers: { Range: "bytes=0-31" } },
    );
    assert.equal(response.status, 206);
    assert.match(response.headers.get("content-type"), /video\/mp4/);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.length, 32);
    assert.equal(bytes.subarray(4, 8).toString(), "ftyp");
  } finally {
    await app.close();
  }
});

test("room participants receive the same first-round tutorial and host controls", async () => {
  const app = await createApp({
    port: 0,
    host: "127.0.0.1",
    prepare: async (url) => ({ url, status: "embed" }),
  });
  const clients = [];
  try {
    const url = `http://127.0.0.1:${app.port}`,
      h = await connect(url),
      p = await connect(url);
    clients.push(h, p);
    const room = await cmd(h, "create", { name: "Host" });
    const seat = await cmd(p, "join", { code: room.code, name: "Player" });
    const hs = snapshotWhere(h, (s) => s.phase === "tutorial"),
      ps = snapshotWhere(p, (s) => s.phase === "tutorial");
    await cmd(h, "start");
    const [host, player] = await Promise.all([hs, ps]);
    assert.equal(host.phase, "tutorial");
    assert.deepEqual(host.presentation, player.presentation);
    assert.equal(
      (await cmd(p, "tutorialControl", { action: "skip" })).error,
      "hostOnly",
    );
    const paused = snapshotWhere(
      p,
      (s) => s.phase === "tutorial" && s.presentation.paused,
    );
    await cmd(h, "tutorialControl", { action: "pause" });
    assert.equal((await paused).presentation.paused, true);
    p.disconnect();
    const q = await connect(url);
    clients.push(q);
    const state = snapshot(q);
    await cmd(q, "join", { code: room.code, token: seat.token });
    assert.equal((await state).presentation.paused, true);
    const ready = snapshotWhere(q, (s) => s.phase === "prompt");
    await cmd(h, "tutorialControl", { action: "skip" });
    assert.equal((await ready).phase, "prompt");
  } finally {
    clients.forEach((s) => s.disconnect());
    await app.close();
  }
});

function snapshotWhere(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("state", listener);
      reject(Error("Expected room snapshot not received"));
    }, 3000);
    function listener(state) {
      if (predicate(state)) {
        clearTimeout(timer);
        socket.off("state", listener);
        resolve(state);
      }
    }
    socket.on("state", listener);
  });
}
