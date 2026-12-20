import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatCountdown,
  parseDurationText,
  parseInlineTimer,
  parseTimerFence,
} from "../src/timers.ts";
import { compileMath, evaluateMath } from "../src/mathEval.ts";
import { parseVisualFence } from "../src/visualContract.ts";
import {
  generateTimerAlarmReceiver,
  generateTimerService,
  patchMainActivity,
  patchManifest,
} from "../tools/patch-android.mjs";

test("parseDurationText handles units and clock syntax", () => {
  assert.equal(parseDurationText("3m"), 180);
  assert.equal(parseDurationText("90s"), 90);
  assert.equal(parseDurationText("1h 30m"), 5400);
  assert.equal(parseDurationText("03:00"), 180);
  assert.equal(parseDurationText("1:05:30"), 3930);
  assert.equal(parseDurationText("2.5 min"), 150);
  assert.equal(parseDurationText("0m"), null);
  assert.equal(parseDurationText("not a time"), null);
});

test("parseTimerFence accepts json and plain text", () => {
  assert.deepEqual(
    parseTimerFence('{"label":"boil noodles","seconds":180}'),
    { label: "boil noodles", seconds: 180 },
  );
  assert.deepEqual(parseTimerFence('{"title":"rest dough","minutes":15}'), {
    label: "rest dough",
    seconds: 900,
  });
  assert.deepEqual(parseTimerFence("3m - boil noodles"), {
    label: "boil noodles",
    seconds: 180,
  });
  assert.deepEqual(parseTimerFence("simmer sauce: 12m"), {
    label: "simmer sauce",
    seconds: 720,
  });
  assert.equal(parseTimerFence('{"__proto__":{},"seconds":60}'), null);
});

test("parseInlineTimer parses inline code tokens", () => {
  assert.deepEqual(parseInlineTimer("timer: 3m"), {
    label: "timer",
    seconds: 180,
  });
  assert.deepEqual(parseInlineTimer("timer: 3m | boil noodles"), {
    label: "boil noodles",
    seconds: 180,
  });
  assert.deepEqual(parseInlineTimer("timer: 45s whisk eggs"), {
    label: "whisk eggs",
    seconds: 45,
  });
  assert.equal(parseInlineTimer("const x = 3"), null);
});

test("formatCountdown rounds up to clean clock digits", () => {
  assert.equal(formatCountdown(0), "00:00");
  assert.equal(formatCountdown(180_000), "03:00");
  assert.equal(formatCountdown(179_100), "03:00");
  assert.equal(formatCountdown(3_661_000), "1:01:01");
});

test("math evaluator computes expressions safely", () => {
  assert.equal(evaluateMath("2*x + 1", { x: 3 }), 7);
  assert.ok(Math.abs(evaluateMath("sin(pi/2)", {}) - 1) < 1e-9);
  assert.equal(compileMath("x.constructor").ok, false);
  assert.equal(compileMath("alert(1)").ok, false);
});

test("parseVisualFence validates 2d, 3d, chart, and mermaid visuals", () => {
  const p2d = parseVisualFence(
    "beaver-visual",
    JSON.stringify({
      kind: "plot2d",
      title: "parabola",
      spec: {
        xRange: [-3, 3],
        yRange: [0, 9],
        curves: [{ expr: "x^2", label: "f(x)", color: "moss" }],
      },
    }),
  );
  assert.equal(p2d?.kind, "plot2d");

  const p3d = parseVisualFence(
    "moose-visual",
    JSON.stringify({
      kind: "plot3d",
      title: "wave",
      spec: { expr: "sin(x)*cos(y)", xRange: [-3, 3], yRange: [-3, 3] },
    }),
  );
  assert.equal(p3d?.kind, "plot3d");

  const chart = parseVisualFence(
    "beaver-visual",
    JSON.stringify({
      kind: "chart",
      title: "timing",
      spec: {
        chartType: "bar",
        series: [{ label: "min", color: "peach", points: [{ x: "prep", y: 5 }] }],
      },
    }),
  );
  assert.equal(chart?.kind, "chart");

  const flow = parseVisualFence(
    "mermaid",
    "flowchart TD\nA[boil water] -->|3 min| B[add noodles]",
  );
  assert.equal(flow?.kind, "mermaid");

  assert.equal(
    parseVisualFence("mermaid", "graph TD\nclick A javascript:alert(1)"),
    null,
  );
});

test("patch-android injects timer permissions, service, receiver, and bridge idempotently", () => {
  const sampleManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="beaver">
        <activity android:name=".MainActivity" />
    </application>
</manifest>`;
  const once = patchManifest(sampleManifest);
  const twice = patchManifest(once);
  assert.equal(once, twice);
  assert.match(once, /POST_NOTIFICATIONS/);
  assert.match(once, /MODIFY_AUDIO_SETTINGS/);
  assert.match(once, /FOREGROUND_SERVICE_SPECIAL_USE/);
  assert.match(once, /SCHEDULE_EXACT_ALARM/);
  assert.match(once, /TimerService/);
  assert.match(once, /TimerAlarmReceiver/);

  const svc = generateTimerService("io.github.iseriviolet.beaver");
  assert.match(svc, /setChronometerCountDown\(true\)/);
  assert.match(svc, /USAGE_ALARM/);
  assert.match(svc, /MediaPlayer/);
  assert.match(svc, /ACTION_TEST_SOUND/);
  const recv = generateTimerAlarmReceiver("io.github.iseriviolet.beaver");
  assert.match(recv, /ACTION_ALARM_FIRED/);
  const act = patchMainActivity("package io.github.iseriviolet.beaver\nclass MainActivity : TauriActivity()\n");
  assert.match(act, /BeaverAndroid/);
  assert.match(act, /startVoiceRecording/);
  assert.match(act, /stopVoiceRecording/);
  assert.match(act, /testTimerSound/);
  assert.match(act, /openExactAlarmSettings/);
});
