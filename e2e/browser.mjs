import { chromium } from "playwright";
import { createApp } from "../src/server.js";
import promptPack from "../data/prompts.json" with { type: "json" };
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
const tmp = await mkdtemp(path.join(os.tmpdir(), "whatdaduck-browser-"));
const fixture = path.join(tmp, "fixture.mp4");
await mkdir("artifacts", { recursive: true });
execFileSync("ffmpeg", [
  "-hide_banner",
  "-loglevel",
  "error",
  "-y",
  "-f",
  "lavfi",
  "-i",
  "color=c=0x294c3e:s=640x360:d=2",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=2",
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-c:a",
  "aac",
  "-shortest",
  fixture,
]);
const app = await createApp({
  port: 0,
  host: "127.0.0.1",
  prepare: async (url) => ({
    url,
    platform: "youtube",
    status: "ready",
    media: "/fixture.mp4",
    duration: 2,
  }),
});
app.app.get("/fixture.mp4", (_req, res) => res.sendFile(fixture));
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
} catch (e) {
  await app.close();
  await rm(tmp, { recursive: true, force: true });
  throw e;
}
const errors = [];
try {
  const hostContext = await browser.newContext({
      viewport: { width: 1440, height: 1050 },
      locale: "en-GB",
      reducedMotion: "reduce",
    }),
    phoneContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: "de-DE",
      reducedMotion: "reduce",
    });
  const host = await hostContext.newPage(),
    phone = await phoneContext.newPage(),
    guestContext = await browser.newContext({ locale: "en-GB" }),
    guest = await guestContext.newPage();
  for (const p of [host, phone, guest])
    p.on("pageerror", (e) => errors.push(e.message));
  const url = `http://127.0.0.1:${app.port}`;
  await host.goto(url);
  await host.screenshot({
    path: "artifacts/whatdaduck-landing.png",
    fullPage: true,
  });
  // Optional narrated presentation: no automatic playback or room creation.
  await host.locator("#open-tutorial").click();
  const tutorial = host.frameLocator("#tutorial-frame-slot iframe");
  await tutorial.locator("#play:not([disabled])").waitFor();
  assert.equal(
    await tutorial.locator("#narration").evaluate((a) => a.paused),
    true,
  );
  assert.equal(app.game.rooms.size, 0);
  await host.screenshot({
    path: "artifacts/tutorial-cover.png",
    fullPage: true,
  });
  await tutorial.locator("#play").click();
  await tutorial.locator("#narration").evaluate(
    (a) =>
      new Promise((resolve) => {
        if (!a.paused) resolve();
        else a.addEventListener("play", resolve, { once: true });
      }),
  );
  await tutorial.locator("#play").click();
  assert.equal(
    await tutorial.locator("#narration").evaluate((a) => a.paused),
    true,
  );
  await tutorial.locator('[data-slide="4"]').click();
  await tutorial.locator(".slide-prompt").waitFor();
  assert.equal(await tutorial.locator("#speaker").textContent(), "?");
  await host.screenshot({
    path: "artifacts/tutorial-prompt.png",
    fullPage: true,
  });
  await tutorial.locator("#captions").click();
  assert.equal(
    await tutorial
      .locator(".caption-panel")
      .evaluate((el) => getComputedStyle(el).visibility),
    "hidden",
  );
  await tutorial.locator("#captions").click();
  await tutorial.locator("#next").click();
  await tutorial.locator(".slide-submit").waitFor();
  await tutorial.locator("#previous").click();
  await tutorial.locator(".slide-prompt").waitFor();
  await tutorial.locator("#exit").click();
  await host.locator("#tutorial-dialog").waitFor({ state: "hidden" });
  assert.equal(await host.locator("#tutorial-frame-slot iframe").count(), 0);
  assert.equal(app.game.rooms.size, 0);
  await host.locator("#open-tutorial").click();
  const reopened = host.frameLocator("#tutorial-frame-slot iframe");
  await reopened.locator(".slide-welcome").waitFor();
  await reopened.locator("#exit").click();
  await phone.goto(url);
  await phone.evaluate(() => document.fonts.ready);
  assert.equal(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await phone.locator("#open-tutorial").click();
  const german = phone.frameLocator("#tutorial-frame-slot iframe");
  await german.locator(".slide-welcome").waitFor();
  assert.match(
    await german.locator("#reading-note").textContent(),
    /deinem Tempo/,
  );
  await german.locator('[data-slide="2"]').click();
  await german.locator(".slide-crown").waitFor();
  assert.match(
    await german.locator(".rule-note").textContent(),
    /kein Meme abgeben/,
  );
  assert.equal(
    await german
      .locator("body")
      .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
  );
  await phone.screenshot({
    path: "artifacts/tutorial-mobile.png",
    fullPage: true,
  });
  // Read every chapter without narration, including the final rule summary.
  for (let i = 0; i < 8; i++) {
    await german.locator(`[data-slide="${i}"]`).click();
    assert.equal(
      await german.locator("#counter").textContent(),
      `${i + 1} / 8`,
    );
    assert.equal(
      await german.locator("#narration").evaluate((a) => a.paused),
      true,
    );
    assert.equal(
      await german
        .locator("body")
        .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  }
  await german.locator("#done").click();
  await host.locator("#name").fill("The Host");
  await host.locator("#create").click();
  await host.locator("#invite").waitFor();
  const room = [...app.game.rooms.values()][0];
  await phone.goto(`${url}/?room=${room.code}`);
  await phone.locator("#name").fill("Player Zwei");
  await phone.locator("#join").click();
  await phone.locator("#leave").waitFor();
  await guest.goto(`${url}/?room=${room.code}`);
  await guest.locator("#name").fill("Third Player");
  await guest.locator("#join").click();
  await guest.locator("#leave").waitFor();
  await host.locator("summary").click();
  await host.locator("[name=judgeMode]").selectOption("host");
  await host.locator("[name=promptCount]").fill("10");
  const visitor = app.game.join(room.code, "Visitor").player;
  app.game.emit(room);
  await host.getByText("Visitor", { exact: true }).waitFor();
  assert.equal(await host.locator("[name=judgeMode]").inputValue(), "host");
  assert.equal(await host.locator("[name=promptCount]").inputValue(), "10");
  assert.equal(
    await host.locator("details.settings").evaluate((el) => el.open),
    true,
  );
  app.game.leave(room, visitor.id);
  await host.locator("#settings-form button").click();
  await host.locator("#judge-choice").selectOption(room.hostId);
  // If another device starts a round, an open local tutorial closes and stops.
  await guest.locator("#open-tutorial").click();
  await guest
    .frameLocator("#tutorial-frame-slot iframe")
    .locator(".slide-welcome")
    .waitFor();
  await guest.evaluate(() => {
    const dialog = document.querySelector("#tutorial-dialog");
    new MutationObserver(() => {
      if (!dialog.open)
        window.tutorialFramesWhenHidden = document.querySelectorAll(
          "#tutorial-frame-slot iframe",
        ).length;
    }).observe(dialog, { attributes: true, attributeFilter: ["open"] });
  });
  await host.locator("#start").click();
  await guest.locator("#tutorial-dialog").waitFor({ state: "hidden" });
  // Mutation observers run before the queued native close event: the iframe
  // must already be gone, rather than relying on that event for audio cleanup.
  assert.equal(await guest.evaluate(() => window.tutorialFramesWhenHidden), 0);
  assert.equal(await guest.locator("#tutorial-frame-slot iframe").count(), 0);
  const roomHost = host.frameLocator("#round-tutorial-slot iframe");
  const roomPhone = phone.frameLocator("#round-tutorial-slot iframe");
  await roomHost.locator(".slide-welcome").waitFor();
  await roomPhone.locator("#tv-waiting").waitFor();
  await host.waitForFunction(() => {
    const audio = document
      .querySelector("#round-tutorial-slot iframe")
      ?.contentDocument?.querySelector("audio");
    return audio && !audio.paused && audio.currentTime > 0;
  });
  if (await roomHost.locator("#narration").evaluate((a) => a.muted))
    await roomHost.locator("#sound").click();
  assert.equal(
    await roomHost.locator("#narration").evaluate((a) => a.muted),
    false,
  );
  assert.equal(
    await roomPhone.locator("#narration").evaluate((a) => a.paused),
    true,
  );
  assert.equal(room.phase, "tutorial");
  await roomHost.getByRole("button", { name: "Pause", exact: true }).click();
  await roomHost.getByRole("button", { name: "Play", exact: true }).waitFor();
  assert.equal(room.presentation.paused, true);
  assert.equal(room.deadline, null);
  await roomHost.locator('[data-slide="4"]').click();
  await roomHost.locator(".slide-prompt").waitFor();
  assert.equal(await roomPhone.locator(".slide-prompt").isVisible(), false);
  await roomPhone.locator("#play-here").click();
  await roomPhone.locator(".slide-prompt").waitFor();
  assert.equal(room.presentation.position, 60.14);
  assert.equal(await roomPhone.locator("#seek").isDisabled(), true);
  assert.equal(await roomPhone.locator("#play").isVisible(), false);
  assert.equal(
    await roomPhone.locator("#narration").evaluate((a) => a.paused),
    true,
  );
  const denied = await phone.evaluate(() =>
    socket.emitWithAck("command", {
      type: "tutorialControl",
      data: { action: "skip" },
    }),
  );
  assert.equal(denied.error, "hostOnly");
  // A normal seek interruption must not be treated as an autoplay denial.
  await roomHost.locator("#narration").evaluate((audio) => {
    const play = audio.play.bind(audio);
    let interrupted = false;
    audio.play = () => {
      if (!interrupted) {
        interrupted = true;
        setTimeout(
          () => (audio.dataset.mutedAfterAbort = String(audio.muted)),
          0,
        );
        return Promise.reject(
          new DOMException("Injected seek interruption", "AbortError"),
        );
      }
      return play();
    };
  });
  await roomHost.getByRole("button", { name: "Play", exact: true }).click();
  await roomHost.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await host.waitForFunction(() => {
    const a = document
      .querySelector("#round-tutorial-slot iframe")
      ?.contentDocument?.querySelector("audio");
    return a?.dataset.mutedAfterAbort === "false" && !a.paused;
  });
  await phone.waitForFunction(
    () =>
      !document
        .querySelector("#round-tutorial-slot iframe")
        ?.contentDocument?.querySelector("audio")?.paused,
  );
  await roomHost.getByRole("button", { name: "Pause", exact: true }).click();
  await roomHost.getByRole("button", { name: "Play", exact: true }).waitFor();
  const pausedPosition = room.presentation.position;
  await host.evaluate(
    () =>
      (window.originalRoomTutorial = document.querySelector(
        "#round-tutorial-slot iframe",
      )),
  );
  await phone.reload();
  await roomPhone.locator("#tv-waiting").waitFor();
  assert.equal(
    await roomPhone.locator("#narration").evaluate((a) => a.paused),
    true,
  );
  await roomPhone.locator("#play-here").click();
  await roomPhone.locator(".slide-prompt").waitFor();
  assert.equal(room.presentation.position, pausedPosition);
  assert.equal(
    await host.evaluate(
      () =>
        window.originalRoomTutorial ===
        document.querySelector("#round-tutorial-slot iframe"),
    ),
    true,
  );
  await host.screenshot({
    path: "artifacts/tutorial-shared.png",
    fullPage: true,
  });
  await host.locator("#skip-room-tutorial").click();
  await host.locator("[data-prompt]").first().waitFor();
  assert.equal(room.phase, "prompt");
  assert(room.deadline - Date.now() > 29000);
  // Ensure this fixture offers the special card, while keeping the configured count.
  const special = promptPack.find((p) => p.type === "special");
  room.choices = [
    ...room.choices
      .filter((p) => p.type !== "special")
      .slice(0, room.settings.promptCount - 1),
    { ...special, fills: [] },
  ];
  app.game.emit(room);
  await host.locator('[data-prompt="random-bullshit-go"]').waitFor();
  assert.equal(await host.locator("#open-tutorial").isVisible(), false);
  await host.screenshot({
    path: "artifacts/whatdaduck-prompts.png",
    fullPage: true,
  });
  const promptForm = host
    .locator("[data-prompt]")
    .filter({ has: host.locator("select") })
    .first();
  const names = promptForm.locator("select");
  await names.first().selectOption("Player Zwei");
  const visitor2 = app.game.join(room.code, "Visitor two").player;
  app.game.emit(room);
  await host
    .locator(".sidebar")
    .getByText("Visitor two", { exact: true })
    .waitFor();
  assert.equal(await names.first().inputValue(), "Player Zwei");
  app.game.leave(room, visitor2.id);
  assert.equal(await host.locator(".special-card video").count(), 0);
  await host.locator('[data-prompt="random-bullshit-go"] button').click();
  await host.locator(".special-card video").waitFor();
  assert.equal(room.phase, "cutscene");
  assert.equal(
    await host.locator(".special-card h2").textContent(),
    "Random Bullshit Go!",
  );
  assert.equal(await host.locator("#submit-form").count(), 0);
  assert.equal(await phone.locator("video").count(), 0);
  await phone.locator(".special-card #play-here").waitFor();
  await host.waitForFunction(
    () => document.querySelector(".special-card video")?.readyState >= 2,
  );
  assert.equal(
    await host.locator(".special-card video").evaluate((v) => v.loop),
    false,
  );
  assert.equal(
    await host
      .locator(".special-card video")
      .evaluate((v) => v.currentSrc.endsWith("/assets/random-bullshit-go.mp4")),
    true,
  );
  const blocked = await phone.evaluate(() =>
    socket.emitWithAck("command", {
      type: "submit",
      data: { url: "https://youtu.be/abcdefghijk" },
    }),
  );
  assert.equal(blocked.error, "wrongPhase");
  await host.screenshot({
    path: "artifacts/whatdaduck-cutscene.png",
    fullPage: true,
  });
  // Rejoin must seek into this same cutscene, without restarting its shared deadline.
  const cutsceneDeadline = room.deadline;
  room.cutsceneStartedAt = Date.now() - 4000;
  room.deadline = room.cutsceneStartedAt + 11680;
  app.game.emit(room);
  const resumeDeadline = room.deadline;
  await host.reload();
  await host.waitForFunction(
    () => document.querySelector(".special-card video")?.currentTime >= 3.5,
  );
  assert.equal(room.deadline, resumeDeadline);
  assert(room.deadline <= cutsceneDeadline);
  await host.evaluate(
    () => (window.originalCutscene = document.querySelector("video")),
  );
  const cutsceneVisitor = app.game.join(room.code, "Cutscene Visitor").player;
  app.game.emit(room);
  await host
    .locator(".sidebar")
    .getByText("Cutscene Visitor", { exact: true })
    .waitFor();
  assert.equal(
    await host.evaluate(
      () => window.originalCutscene === document.querySelector("video"),
    ),
    true,
  );
  app.game.leave(room, cutsceneVisitor.id);
  room.deadline = Date.now() - 1;
  app.game.tick();
  assert.equal(room.phase, "submit");
  assert(room.deadline - Date.now() > 89000);
  await phone.locator("#meme-url").fill("https://youtu.be/abcdefghijk");
  await phone.locator("#meme-url").focus();
  assert.equal(await host.locator("#submit-form").count(), 0);
  await host
    .getByText(
      "You’re the Memeinator: you choose the winner and cannot submit a meme. Waiting for the players’ memes.",
      { exact: true },
    )
    .waitFor();
  const forged = await host.evaluate(() =>
    socket.emitWithAck("command", {
      type: "submit",
      data: { url: "https://youtu.be/abcdefghijk" },
    }),
  );
  assert.equal(forged.error, "judgeCannotSubmit");
  await guest.locator("#meme-url").fill("https://youtu.be/abcdefghijk");
  await guest.locator("#submit-form button").click();
  await phone.waitForFunction(() =>
    document.querySelector(".progress-list")?.textContent.includes("Abgegeben"),
  );
  assert.equal(
    await phone.locator("#meme-url").inputValue(),
    "https://youtu.be/abcdefghijk",
  );
  assert.equal(
    await phone
      .locator("#meme-url")
      .evaluate((el) => el === document.activeElement),
    true,
  );
  await phone.locator("#submit-form button").click();
  await host.locator("video").waitFor();
  await phone.locator("#play-here").waitFor();
  assert.equal(await phone.locator("video").count(), 0);
  assert.equal(await host.locator("video").evaluate((v) => v.loop), true);
  assert.equal(room.deadline - room.startedAt, 15000);
  await host.screenshot({
    path: "artifacts/whatdaduck-watch.png",
    fullPage: true,
  });
  await phone.screenshot({
    path: "artifacts/whatdaduck-phone.png",
    fullPage: true,
  });
  const id = room.players.find((p) => p.name === "Player Zwei").id;
  await host.evaluate(() => {
    window.originalVideo = document.querySelector("video");
  });
  await phone.reload();
  await phone.locator("#play-here").waitFor();
  assert.equal(room.players.filter((p) => !p.left).length, 3);
  assert.equal(room.players.find((p) => p.id === id).connected, true);
  assert.equal(
    await host.evaluate(
      () => window.originalVideo === document.querySelector("video"),
    ),
    true,
  );
  const colors = await phone.locator("#play-here").evaluate((el) => ({
    text: getComputedStyle(el).color,
    background: getComputedStyle(el).backgroundColor,
  }));
  assert.notEqual(colors.text, colors.background);
  await phone.locator("#play-here").click();
  await phone.locator("video").waitFor();
  room.startedAt = Date.now() - 15500;
  room.deadline = Date.now() - 1;
  app.game.tick();
  await host.waitForFunction(
    () => document.querySelector(".eyebrow")?.textContent,
  );
  room.startedAt = Date.now() - 15500;
  room.deadline = Date.now() - 1;
  app.game.tick();
  await host.locator("[data-vote]").first().waitFor();
  await host.locator("[data-vote]").first().click();
  await host.locator("#start").waitFor();
  assert.equal(room.phase, "result");
  assert.equal(
    room.players.reduce((sum, p) => sum + p.score, 0),
    1,
  );
  await host.screenshot({
    path: "artifacts/whatdaduck-result.png",
    fullPage: true,
  });
  // Round two skips the tutorial. A normal card goes straight to submissions.
  await host
    .locator("#judge-choice")
    .selectOption(room.players.find((p) => p.name === "Player Zwei").id);
  await host.locator("#start").click();
  await phone.locator("[data-prompt]").first().waitFor();
  assert.equal(room.phase, "prompt");
  assert.equal(room.round, 2);
  assert.equal(await host.locator("#round-tutorial-slot iframe").count(), 0);
  await phone
    .locator("[data-prompt]:not(.special-prompt) button")
    .first()
    .click();
  await host.locator("#meme-url").waitFor();
  assert.equal(room.phase, "submit");
  assert.equal(await host.locator(".special-card video").count(), 0);
  await phone.locator("#leave").click();
  await phone.locator("#name").waitFor();
  assert.equal(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  // A spectator host is still the TV. With TV mode off all devices autoplay.
  for (const tvMode of [true, false]) {
    const ctxs = await Promise.all(
      [0, 1, 2].map(() => browser.newContext({ locale: "en-GB" })),
    );
    try {
      const pages = await Promise.all(ctxs.map((c) => c.newPage()));
      for (const p of pages) p.on("pageerror", (e) => errors.push(e.message));
      const [tv, a, b] = pages;
      await tv.goto(url);
      await tv.locator("#name").fill(`TV Host ${tvMode}`);
      await tv.locator("#create").click();
      await tv.locator("#invite").waitFor();
      const tvRoom = [...app.game.rooms.values()].find(
        (r) => r.players[0].name === `TV Host ${tvMode}`,
      );
      for (const [i, p] of [a, b].entries()) {
        await p.goto(`${url}/?room=${tvRoom.code}`);
        await p.locator("#name").fill(`TV Player ${i}`);
        await p.locator("#join").click();
        await p.locator("#leave").waitFor();
      }
      await tv.locator("summary").click();
      await tv.locator('[name="hostViewOnly"]').check();
      await tv.locator('[name="tvMode"]').setChecked(tvMode);
      await tv.locator('[name="maxPlaySeconds"]').fill("15");
      await tv.locator("#settings-form button").click();
      await tv.locator("#start").click();
      const presentation = tv.frameLocator("#round-tutorial-slot iframe");
      await presentation.locator(".slide-welcome").waitFor();
      assert.equal(tvRoom.presentation.duration, 15);
      assert.equal(
        await presentation.locator("#seek").getAttribute("max"),
        "15",
      );
      assert.equal(
        await presentation.locator('[data-slide="2"]').isDisabled(),
        true,
      );
      await tv.waitForFunction(() => {
        const a = document
          .querySelector("#round-tutorial-slot iframe")
          ?.contentDocument?.querySelector("audio");
        return a && !a.paused && a.currentTime > 0;
      });
      assert.equal(
        await presentation.locator("#tv-waiting").isVisible(),
        false,
      );
      for (const p of [a, b]) {
        const f = p.frameLocator("#round-tutorial-slot iframe");
        if (tvMode) {
          await f.locator("#tv-waiting").waitFor();
          assert.equal(
            await f.locator("#narration").evaluate((a) => a.paused),
            true,
          );
        } else {
          await f.locator(".slide-welcome").waitFor();
          await p.waitForFunction(() => {
            const a = document
              .querySelector("#round-tutorial-slot iframe")
              ?.contentDocument?.querySelector("audio");
            return a && !a.paused && a.currentTime > 0;
          });
        }
      }
      tvRoom.deadline = Date.now() - 1;
      app.game.tick();
      assert.equal(tvRoom.phase, "prompt");
      await tv
        .locator("#round-tutorial-slot iframe")
        .waitFor({ state: "detached" });
    } finally {
      await Promise.all(ctxs.map((c) => c.close()));
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "Browser smoke passed: EN/DE, host settings, prompt, submit, TV mode, 15s looping, refresh/rejoin, local playback, vote, result, leave; no page errors.",
  );
} finally {
  await browser.close();
  await app.close();
  await rm(tmp, { recursive: true, force: true });
}
