import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FEEDBACK_WIDGET_URL, resolveFeedbackWidgetUrl, isGuestFinderPath, syncFeedbackUser } from "../src/lib/feedback-bridge";

test("feedback widget URL accepts only absolute HTTP(S) URLs", () => {
  for (const raw of [undefined, "", "   ", "/widget.js", "invalid", "javascript:alert(1)", "data:text/javascript,test", "ftp://example.com/widget.js"]) {
    assert.equal(resolveFeedbackWidgetUrl(raw), DEFAULT_FEEDBACK_WIDGET_URL);
  }
  assert.equal(resolveFeedbackWidgetUrl(" https://example.com/widget.js \n"), "https://example.com/widget.js");
  assert.equal(resolveFeedbackWidgetUrl("http://localhost:3000/widget.js"), "http://localhost:3000/widget.js");
});

test("guest finder paths match both locales without matching other pages", () => {
  for (const pathname of ["/find", "/find/", "/find/event", "/find.html", "/zh/find", "/zh/find/", "/zh/find/event", "/zh/find.html"]) {
    assert.equal(isGuestFinderPath(pathname), true, pathname);
  }
  for (const pathname of ["/", "/zh", "/finder", "/find.html/extra", "/zh/finder", "/en/find", "/privacy", "/Find"]) {
    assert.equal(isGuestFinderPath(pathname), false, pathname);
  }
});

test("feedback identity queues before loading and calls the loaded bridge including logout", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const fake: Pick<Window, "Lab215Feedback" | "__lab215FeedbackQueue"> = {};
  Object.defineProperty(globalThis, "window", { configurable: true, value: fake });
  try {
    syncFeedbackUser({ id: "user-1", email: "user@example.com" });
    syncFeedbackUser({});
    syncFeedbackUser(null);
    assert.deepEqual(fake.__lab215FeedbackQueue, [
      ["setUser", { userId: "user-1", email: "user@example.com" }],
      ["setUser", { userId: null, email: null }],
      ["setUser", null],
    ]);
    const calls: unknown[] = [];
    fake.Lab215Feedback = { setUser(user) { calls.push(user); } };
    syncFeedbackUser({ id: "user-2", email: "next@example.com" });
    syncFeedbackUser({ id: null });
    syncFeedbackUser(null);
    assert.deepEqual(calls, [{ userId: "user-2", email: "next@example.com" }, { userId: null, email: null }, null]);
    assert.equal(fake.__lab215FeedbackQueue.length, 3);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("feedback identity is safe without a browser window", () => {
  assert.equal(typeof window, "undefined");
  assert.doesNotThrow(() => syncFeedbackUser(null));
});
