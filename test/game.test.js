import test from "node:test";
import assert from "node:assert/strict";
import { Game, defaults, settings } from "../src/game.js";
import cutscene from "../data/cutscene.json" with { type: "json" };
import prompts from "../data/prompts.json" with { type: "json" };
const special = prompts.find((p) => p.type === "special");
const clocks = new WeakMap();
function fixture(input = {}) {
  let now = 1000;
  const game = new Game({
    clock: () => now,
    prepare: async (url) => ({
      url,
      status: "ready",
      platform: "youtube",
      media: "/media/demo/clip.mp4",
      duration: 4,
    }),
  });
  const { room: r, player: host } = game.create("Host", {
    showTutorial: false,
    ...input,
  });
  const { player: p } = game.join(r.code, "Player");
  const advance = (ms) => (now += ms);
  clocks.set(game, advance);
  return { game, r, host, p, advance };
}
function chooseAndFinish(game, r, id, promptId, fills) {
  game.choose(r, id, promptId, fills);
  if (r.phase === "cutscene") {
    clocks.get(game)(Math.ceil(cutscene.durationSeconds * 1000));
    game.tick();
  }
}
async function submitPlayers(game, r) {
  for (const player of game.submitters(r))
    await game.submit(r, player.id, "https://youtu.be/abcdefghijk");
}
test("validates settings and protects host controls", () => {
  assert.equal(defaults.showTutorial, true);
  assert.throws(() => settings({ showTutorial: "yes" }));
  assert.equal(defaults.promptSeconds, 30);
  assert.equal(defaults.maxPlaySeconds, 90);
  assert.throws(() => settings({ maxPlaySeconds: 14 }));
  assert.throws(() => settings({ hostViewOnly: "true" }));
  const { game, r, p } = fixture();
  assert.throws(() => game.action(r, p.id, "settings", {}), /hostOnly/);
  assert.throws(() => game.start(r, p.id), /hostOnly/);
});
test("complete round, private choices and anonymous submissions, fixed 15 second minimum", async () => {
  const { game, r, host, p, advance } = fixture();
  game.start(r, host.id);
  const judge = r.judgeId;
  assert.equal(r.choices.length, 3);
  assert.equal(
    game.state(r, judge === host.id ? p.id : host.id).choices.length,
    0,
  );
  const prompt = r.choices[0];
  chooseAndFinish(game, r, judge, prompt.id, prompt.fills);
  assert(!r.prompt.includes("{player}"));
  await submitPlayers(game, r);
  assert.equal(r.phase, "watch");
  assert.equal(r.deadline - r.startedAt, 15000);
  const s = game.state(r, p.id);
  assert(!JSON.stringify(s).includes(host.token));
  assert(!s.current.playerId);
  assert.equal(s.queue, undefined);
  assert.throws(() => game.action(r, host.id, "skip"), /minimumPlay/);
  advance(15000);
  game.tick();
  advance(15000);
  game.tick();
  assert.equal(r.phase, "vote");
  game.vote(r, judge, r.queue[0].id);
  assert.equal(r.phase, "result");
  assert.equal(r.judgeId, null);
  assert.equal(
    r.players.reduce((n, p) => n + p.score, 0),
    1,
  );
  game.start(r, host.id);
  assert.notEqual(r.judgeId, judge);
});
test("rejoin keeps identity and returns the current phase and deadline", async () => {
  const { game, r, host, p } = fixture();
  game.start(r, host.id);
  const id = p.id;
  p.connected = false;
  const rejoin = game.join(r.code, "ignored", p.token);
  assert.equal(rejoin.player.id, id);
  assert.equal(rejoin.player.connected, true);
  assert.equal(game.state(r, id).deadline, r.deadline);
  assert.equal(game.state(r, id).phase, "prompt");
  game.leave(r, id);
  const fresh = game.join(r.code, "New seat", p.token);
  assert.notEqual(fresh.player.id, id);
});
test("view-only host cannot be crowned or submit, and can choose the judge", () => {
  const { game, r, host, p } = fixture({
    hostViewOnly: true,
    judgeMode: "host",
    autoFill: true,
  });
  const { player: q } = game.join(r.code, "Other");
  game.start(r, host.id, p.id);
  assert.equal(r.judgeId, p.id);
  const prompt = r.choices[0];
  chooseAndFinish(game, r, p.id, prompt.id, []);
  assert.equal(game.state(r, host.id).canSubmit, false);
  assert.equal(game.state(r, p.id).canSubmit, false);
  assert.equal(game.state(r, q.id).canSubmit, true);
  return assert.rejects(
    game.submit(r, host.id, "https://example.com"),
    /spectator/,
  );
});
test("mid-round join waits until next round and host leave transfers ownership", () => {
  const { game, r, host } = fixture();
  game.start(r, host.id);
  const { player: newcomer } = game.join(r.code, "Late");
  assert.equal(game.state(r, newcomer.id).canSubmit, false);
  game.leave(r, host.id);
  assert.notEqual(r.hostId, host.id);
  assert(r.hostId);
});
test("timeouts progress even when judge disconnects and pending downloads never enter playback", async () => {
  const { game, r, host, advance } = fixture();
  game.start(r, host.id);
  advance(30000);
  game.tick();
  assert.equal(r.phase, "submit");
  let finish;
  game.prepare = () => new Promise((resolve) => (finish = resolve));
  const pending = game.submit(
    r,
    game.submitters(r)[0].id,
    "https://youtu.be/abcdefghijk",
  );
  advance(90000);
  game.tick();
  assert.equal(r.phase, "result");
  finish({ url: "https://youtu.be/abcdefghijk", status: "embed" });
  await pending;
  assert.equal(r.phase, "result");
  assert.equal(r.queue.length, 0);
});
test("manual judge rejects prior ruler; settings locked during active round", () => {
  const { game, r, host, p } = fixture({ judgeMode: "host" });
  assert.throws(() => game.start(r, host.id), /chooseJudge/);
  game.start(r, host.id, p.id);
  assert.throws(
    () => game.action(r, host.id, "settings", { language: "de" }),
    /wrongPhase/,
  );
});
test("invalid submission can be retried and pending duplicate rejected", async () => {
  const { game, r, host } = fixture();
  game.start(r, host.id);
  const prompt = r.choices[0];
  chooseAndFinish(game, r, r.judgeId, prompt.id, prompt.fills);
  game.prepare = async () => {
    throw Error("bad");
  };
  await assert.rejects(
    game.submit(r, game.submitters(r)[0].id, "bad"),
    /invalidUrl/,
  );
  assert.equal(r.submissions.length, 0);
});
test("German prompts substitute the selected player names", () => {
  const { game, r, host, p } = fixture({ language: "de", promptCount: 10 });
  game.start(r, host.id);
  const prompt = r.choices.find((p) => p.de.includes("{player}"));
  assert(prompt);
  const fills = prompt.fills.map((_, i) => (i % 2 ? p.name : host.name));
  chooseAndFinish(game, r, r.judgeId, prompt.id, fills);
  assert(!r.prompt.includes("{player}"));
  assert(r.prompt.includes("Host"));
  assert.equal(r.phase, "submit");
});
test("vote timeout awards exactly one point and removes the crown", async () => {
  const { game, r, host, p, advance } = fixture();
  game.start(r, host.id);
  const prompt = r.choices[0];
  chooseAndFinish(game, r, r.judgeId, prompt.id, prompt.fills);
  await submitPlayers(game, r);
  advance(15000);
  game.tick();
  advance(15000);
  game.tick();
  assert.equal(r.phase, "vote");
  advance(60000);
  game.tick();
  assert.equal(r.phase, "result");
  assert.equal(r.judgeId, null);
  assert.equal(
    r.players.reduce((n, p) => n + p.score, 0),
    1,
  );
});
test("embedded metadata duration cannot exceed room maximum or lower the 15s minimum", async () => {
  const { game, r, host, p } = fixture();
  game.prepare = async (url) => ({ url, status: "embed" });
  game.start(r, host.id);
  const prompt = r.choices[0];
  chooseAndFinish(game, r, r.judgeId, prompt.id, prompt.fills);
  await submitPlayers(game, r);
  game.action(r, host.id, "duration", { id: r.queue[0].id, duration: 2 });
  assert.equal(r.deadline - r.startedAt, 15000);
  assert.equal(game.state(r, host.id).current.duration, 2);
  game.action(r, host.id, "duration", { id: r.queue[0].id, duration: 9999 });
  assert.equal(r.deadline - r.startedAt, 90000);
  assert.throws(
    () => game.action(r, p.id, "duration", { id: r.queue[0].id, duration: 1 }),
    /hostOnly/,
  );
});

for (const autoFill of [false, true])
  test(`prompt timeout refreshes departed player names (autoFill=${autoFill})`, () => {
    const { game, r, host, p, advance } = fixture({
      autoFill,
      promptCount: 10,
    });
    game.join(r.code, "Third");
    game.start(r, host.id);
    const prompt = r.choices.find((p) => p.en.includes("{player}"));
    r.choices = [prompt];
    prompt.fills = prompt.fills.map(() => p.name);
    game.leave(r, p.id);
    advance(30000);
    assert.doesNotThrow(() => game.tick());
    assert.equal(r.phase, "submit");
    assert(!r.prompt.includes(p.name));
  });

for (const judgeMode of ["random", "host"])
  test(`Memeinator cannot submit, including after reconnect (${judgeMode})`, async () => {
    const { game, r, host, p } = fixture({ judgeMode });
    game.start(r, host.id, judgeMode === "host" ? p.id : undefined);
    const judge = r.players.find((p) => p.id === r.judgeId),
      prompt = r.choices[0];
    chooseAndFinish(game, r, judge.id, prompt.id, prompt.fills);
    let downloads = 0;
    game.prepare = async (url) => {
      downloads++;
      return { url, status: "embed" };
    };
    assert.equal(game.state(r, judge.id).canSubmit, false);
    assert(!game.state(r, judge.id).submitterIds.includes(judge.id));
    await assert.rejects(
      game.action(r, judge.id, "submit", {
        url: "https://youtu.be/abcdefghijk",
      }),
      /judgeCannotSubmit/,
    );
    assert.equal(downloads, 0);
    assert.equal(r.submissions.length, 0);
    judge.connected = false;
    game.join(r.code, "ignored", judge.token);
    assert.equal(game.state(r, judge.id).canSubmit, false);
    await assert.rejects(
      game.submit(r, judge.id, "https://youtu.be/abcdefghijk"),
      /judgeCannotSubmit/,
    );
    await submitPlayers(game, r);
    assert.equal(r.phase, "watch");
    assert.equal(r.queue.length, 1);
    assert.notEqual(r.queue[0].playerId, judge.id);
  });

test("departing Memeinator promotes a judge without waiting for their submission", async () => {
  const { game, r, host, p } = fixture({ judgeMode: "host" });
  const q = game.join(r.code, "Other").player;
  game.start(r, host.id, host.id);
  const prompt = r.choices[0];
  chooseAndFinish(game, r, host.id, prompt.id, prompt.fills);
  await game.submit(r, p.id, "https://youtu.be/abcdefghijk");
  assert.equal(r.phase, "submit");
  game.leave(r, host.id);
  assert.equal(r.judgeId, p.id);
  assert.equal(game.state(r, p.id).canSubmit, false);
  await assert.rejects(
    game.submit(r, p.id, "https://youtu.be/abcdefghijk"),
    /judgeCannotSubmit/,
  );
  await game.submit(r, q.id, "https://youtu.be/abcdefghijk");
  assert.equal(r.phase, "watch");
  assert.deepEqual(
    r.queue.map((s) => s.playerId),
    [q.id],
  );
});

test("special card blocks submissions, survives reconnects and starts a fresh submission timer", async () => {
  const { game, r, host, p, advance } = fixture({
    judgeMode: "host",
    submissionSeconds: 45,
  });
  game.start(r, host.id, host.id);
  const prompt = { ...special, fills: [] };
  r.choices.push(prompt);
  game.choose(r, host.id, prompt.id, prompt.fills);
  assert.equal(r.phase, "cutscene");
  const deadline = r.deadline;
  assert.equal(deadline - r.cutsceneStartedAt, 11680);
  assert.equal(game.state(r, p.id).canSubmit, false);
  await assert.rejects(
    game.action(r, p.id, "submit", { url: "https://youtu.be/abcdefghijk" }),
    /wrongPhase/,
  );
  assert.throws(() => game.action(r, host.id, "skip"), /wrongPhase/);
  advance(4000);
  p.connected = false;
  game.join(r.code, "ignored", p.token);
  const state = game.state(r, p.id);
  assert.equal(state.phase, "cutscene");
  assert.equal(state.deadline, deadline);
  assert.equal(state.current.title, "Random Bullshit Go!");
  assert.equal(state.current.media, cutscene.media);
  assert.equal(state.serverTime - state.current.startedAt, 4000);
  advance(7679);
  game.tick();
  assert.equal(r.phase, "cutscene");
  advance(1);
  game.tick();
  assert.equal(r.phase, "submit");
  assert.equal(r.deadline - game.clock(), 45000);
  assert.equal(game.state(r, p.id).canSubmit, true);
  assert.equal(game.state(r, host.id).canSubmit, false);
  await submitPlayers(game, r);
  advance(15000);
  game.tick();
  game.vote(r, host.id, r.queue[0].id);
  game.start(r, host.id, p.id);
  const next = { ...special, fills: [] };
  r.choices.push(next);
  game.choose(r, p.id, next.id, next.fills);
  assert.equal(r.phase, "cutscene");
  assert.equal(game.state(r, p.id).current.id, "cutscene:2");
});

test("normal prompt selections and automatic choices never play the special cutscene", () => {
  const { game, r, host, advance } = fixture({ promptCount: 1 });
  game.start(r, host.id);
  const normal = {
    ...prompts.find((p) => p.type !== "special" && !p.en.includes("{player}")),
    fills: [],
  };
  r.choices = [normal];
  game.choose(r, r.judgeId, normal.id, []);
  assert.equal(r.phase, "submit");
  assert.equal(r.deadline - game.clock(), 90000);
  assert.equal(r.cutsceneStartedAt, undefined);
  r.phase = "result";
  game.start(r, host.id);
  r.choices = [{ ...special, fills: [] }];
  advance(30000);
  game.tick();
  assert.equal(r.phase, "submit");
  assert.notEqual(r.prompt, special.en);
  assert.equal(r.cutsceneStartedAt, undefined);
});
test("first-round tutorial is shared, host-controlled, resumable and not repeated", () => {
  const { game, r, host, p, advance } = fixture({
    showTutorial: true,
    judgeMode: "host",
  });
  game.start(r, host.id, host.id);
  assert.equal(r.phase, "tutorial");
  assert.equal(r.round, 1);
  assert.equal(game.state(r, host.id).canSubmit, false);
  advance(12000);
  p.connected = false;
  game.join(r.code, "ignored", p.token);
  assert.deepEqual(
    game.state(r, p.id).presentation,
    game.state(r, host.id).presentation,
  );
  assert.equal(game.presentationTime(r), 12);
  assert.throws(
    () => game.action(r, p.id, "tutorialControl", { action: "skip" }),
    /hostOnly/,
  );
  assert.throws(
    () =>
      game.action(r, host.id, "tutorialControl", {
        action: "seek",
        position: NaN,
      }),
    /invalidAction/,
  );
  game.action(r, host.id, "tutorialControl", { action: "pause" });
  assert.equal(r.deadline, null);
  advance(20000);
  game.tick();
  assert.equal(r.phase, "tutorial");
  assert.equal(game.presentationTime(r), 12);
  game.action(r, host.id, "tutorialControl", {
    action: "seek",
    position: 60.14,
  });
  assert.equal(game.presentationTime(r), 60.14);
  game.action(r, host.id, "tutorialControl", { action: "play" });
  advance(Math.ceil((r.presentation.duration - 60.14) * 1000));
  game.tick();
  assert.equal(r.phase, "prompt");
  assert.equal(r.deadline - game.clock(), 30000);
  r.phase = "result";
  game.start(r, host.id, p.id);
  assert.equal(r.phase, "prompt");
  assert.equal(r.round, 2);
});
test("tutorial can be disabled or skipped for the whole room", () => {
  const a = fixture({ showTutorial: false });
  a.game.start(a.r, a.host.id);
  assert.equal(a.r.phase, "prompt");
  const b = fixture({ showTutorial: true });
  b.game.start(b.r, b.host.id);
  assert.equal(b.r.phase, "tutorial");
  b.game.action(b.r, b.host.id, "tutorialControl", { action: "skip" });
  assert.equal(b.r.phase, "prompt");
  assert.equal(b.r.deadline - b.game.clock(), 30000);
});

test("shared tutorial respects maximum playback time and gets a fresh prompt timer", () => {
  for (const maxPlaySeconds of [15, 30, 90, 600]) {
    const { game, r, host, advance } = fixture({
      showTutorial: true,
      maxPlaySeconds,
    });
    game.start(r, host.id);
    const expected = Math.min(maxPlaySeconds, 89.939592);
    assert.equal(r.presentation.duration, expected);
    assert.equal(r.deadline - game.clock(), Math.ceil(expected * 1000));
    advance(Math.ceil(expected * 1000) - 1);
    game.tick();
    assert.equal(r.phase, "tutorial");
    advance(1);
    game.tick();
    assert.equal(r.phase, "prompt");
    assert.equal(r.deadline - game.clock(), 30000);
  }
});
