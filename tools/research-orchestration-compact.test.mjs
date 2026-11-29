import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { renderCurrentStateBlock } from "./build-research-current-state.mjs";
import { createResearchTree } from "./fixtures/research-tree.mjs";
import { buildCompactNextResult, buildSignInReminders } from "./research-status-compact.mjs";
import { buildSessionQueueSummary, resolveSessionSelection } from "./research-session-status.mjs";

const { runStatus, questions, questionId } = createResearchTree();
const staleCheckpoint = "0".repeat(64);

test("compact next status contains one exact work item within a fixed size budget", async () => {
  const output = await runStatus(["--next", "--json"]);
  const status = JSON.parse(output);
  assert.ok(Buffer.byteLength(output) <= 16 * 1024, `compact next status is ${Buffer.byteLength(output)} bytes`);
  assert.ok(!Object.hasOwn(status, "questions"));
  assert.ok(!Object.hasOwn(status, "actionableAcquisitions"));
  assert.equal(status.scope, "main");
  assert.equal(status.counts.questions.open, questions.length);
  assert.deepEqual(status.counts.unblock, { needsUser: 2, waitingExternal: 1 });
  assert.equal(status.counts.reviews.sourcePending, 0);
  assert.equal(typeof status.counts.reviews.sourceByState, "object");

  assert.equal(status.nextKind, "question");
  assert.equal(status.next.kind, "question");
  assert.equal(status.next.id, questionId);
  assert.equal(status.next.action.id, "find-parent-bearing-original");
  assert.deepEqual(status.next.latestAttempts, []);
  const fullNeedsUser = JSON.parse(await runStatus(["--needs-user", "--all", "--json"]));
  const related = fullNeedsUser.items.filter((item) => item.questionIds.includes(questionId));
  assert.deepEqual(status.next.blockers.map(({ id, resumeToken }) => [id, resumeToken]),
    related.map(({ id, resumeToken }) => [id, resumeToken]));
});

test("compact selection preserves standalone acquisition route attempts", () => {
  const attempts = [1, 2, 3, 4].map((day) => ({
    id: `attempt-${day}`,
    attemptedAt: `2026-07-0${day}T00:00:00.000Z`,
    outcome: day === 4 ? "retryable-error" : "no-new-information",
    note: `attempt ${day}`
  }));
  const target = {
    id: "target-ready",
    priority: "P1",
    provider: "Archive",
    reference: "Exact record",
    questionIds: [],
    reconciliation: { state: "actionable", status: "ready-download", routeId: "route-ready" },
    routes: [{ id: "route-ready", attempts }]
  };
  const status = buildCompactNextResult({
    fullResult: {
      generatedFrom: "test",
      openQuestionCount: 0,
      readyQuestionCount: 0,
      actionableAcquisitionCount: 1,
      standaloneActionableAcquisitionCount: 1,
      questions: [],
      nextKind: "acquisition",
      next: { id: target.id },
      noSelection: null
    },
    canonicalQuestions: [],
    acquisitionTargets: [target],
    needsUser: { needsUserCount: 0, waitingExternalCount: 0, items: [] }
  });
  assert.equal(status.next.id, target.id);
  assert.equal(status.next.routeId, "route-ready");
  assert.deepEqual(status.next.latestAttempts.map((attempt) => attempt.id), ["attempt-4", "attempt-3", "attempt-2"]);
});

test("default needs-user output groups exact tokens and retains full detail behind --all", async () => {
  const compactOutput = await runStatus(["--needs-user", "--json"]);
  const humanOutput = await runStatus(["--needs-user"]);
  const fullOutput = await runStatus(["--needs-user", "--all", "--json"]);
  const compact = JSON.parse(compactOutput);
  const full = JSON.parse(fullOutput);
  assert.equal(compact.needsUserCount, 2);
  assert.equal(compact.waitingExternalCount, 1);
  assert.ok(Buffer.byteLength(compactOutput) <= 30 * 1024, `compact needs-user JSON is ${Buffer.byteLength(compactOutput)} bytes`);
  assert.ok(Buffer.byteLength(humanOutput) <= 16 * 1024, `compact needs-user text is ${Buffer.byteLength(humanOutput)} bytes`);
  assert.ok(Buffer.byteLength(compactOutput) < Buffer.byteLength(fullOutput));
  assert.ok(!Object.hasOwn(compact, "items"));
  assert.ok(Array.isArray(full.items));
  assert.equal(compact.groups.reduce((count, group) => count + (group.kind === "needs-user" ? group.count : 0), 0), compact.needsUserCount);
  assert.equal(compact.groups.reduce((count, group) => count + (group.kind === "waiting-external" ? group.count : 0), 0), compact.waitingExternalCount);
  assert.equal(new Set(compact.groups.map((group) => `${group.kind}\u0000${group.resumeToken}`)).size, compact.groups.length);
  assert.ok(compact.groups.every((group) => group.resumeToken && /^P[0-3]$/.test(group.highestPriority)
    && group.count === group.itemIds.length));
  const expectedGroups = new Map();
  for (const item of full.items) {
    const key = `${item.kind}\u0000${item.resumeToken}`;
    if (!expectedGroups.has(key)) expectedGroups.set(key, []);
    expectedGroups.get(key).push(item.id);
  }
  const normalizeGroups = (entries) => entries
    .map(([key, ids]) => [key, [...ids].sort()])
    .sort(([first], [second]) => first.localeCompare(second));
  assert.deepEqual(normalizeGroups(compact.groups.map((group) =>
    [`${group.kind}\u0000${group.resumeToken}`, group.itemIds])),
  normalizeGroups([...expectedGroups]));
  assert.match(humanOutput, /Use --needs-user --all for full/);
});

test("needs-user checkpoints suppress unchanged repetition without claiming a delta", async () => {
  const initial = JSON.parse(await runStatus(["--needs-user", "--json"]));
  const unchangedOutput = await runStatus(["--needs-user", "--checkpoint", initial.checkpoint, "--json"]);
  const unchanged = JSON.parse(unchangedOutput);
  assert.equal(unchanged.checkpoint, initial.checkpoint);
  assert.deepEqual(unchanged.comparison, { checkpoint: initial.checkpoint, changed: false });
  assert.equal(unchanged.groupsSuppressedUnchanged, true);
  assert.deepEqual(unchanged.groups, []);
  assert.deepEqual(unchanged.signInReminders, initial.signInReminders,
    "open sign-ins are repeated even when the rollup is unchanged");
  assert.ok(Buffer.byteLength(unchangedOutput) <= 2 * 1024);

  const oldCheckpoint = staleCheckpoint;
  const changed = JSON.parse(await runStatus(["--needs-user", "--checkpoint", oldCheckpoint, "--json"]));
  assert.deepEqual(changed.comparison, { checkpoint: oldCheckpoint, changed: true });
  assert.equal(changed.groupsSuppressedUnchanged, false);
  assert.ok(changed.groups.length > 0);
});

test("generated branch blocks keep operational detail and summarize history within budget", () => {
  const closed = { ...questions[0], id: "rq-answered", conclusion: { state: "established" } };
  const pending = { id: "birth-certificate", questionIds: [questionId],
    reconciliation: { state: "blocked", status: "pending-external", routeId: "postal-request" } };
  const satisfied = { id: "marriage-entry", questionIds: [closed.id],
    reconciliation: { state: "satisfied", status: "published" } };
  const block = renderCurrentStateBlock({
    questions: [...questions, closed], branchTargets: [pending, satisfied],
    targetsByQuestion: new Map([[questionId, [pending]], [closed.id, [satisfied]]])
  });
  assert.ok(Buffer.byteLength(block) <= 30 * 1024);
  assert.match(block, /\*\*1 closed\*\*.*\[question store\]\(\.\.\/research\/questions\/\)/);
  assert.match(block, /\*\*1 satisfied\*\*.*\[acquisition store\]\(\.\.\/acquisition\/targets\/\)/);
  assert.ok(block.includes(`../research/questions/${questionId}.json`));
  assert.ok(block.includes(`../acquisition/targets/${pending.id}.json`));
  assert.doesNotMatch(block, /rq-answered|marriage-entry|postal-request/);
});

test("the full report narrows to one requested question without changing its counts or selection", async () => {
  const otherId = questions.find((question) => question.id !== questionId).id;
  const full = JSON.parse(await runStatus(["--json"]));
  const narrowed = JSON.parse(await runStatus(["--json", "--question", otherId]));
  assert.deepEqual(narrowed.questions, full.questions.filter((question) => question.id === otherId));
  assert.equal(narrowed.questions.length, 1);
  const { questions: fullQuestions, scheduler: fullScheduler, ...fullRest } = full;
  const { questions: narrowedQuestions, scheduler: narrowedScheduler, ...narrowedRest } = narrowed;
  assert.deepEqual(narrowedRest, fullRest);
  assert.equal(narrowedScheduler?.selection?.itemId, fullScheduler?.selection?.itemId);
  await assert.rejects(runStatus(["--next", "--json", "--question", otherId]), /only with the full --json report/);
});

test("session status consumes compact selection without duplicating selected summary", () => {
  const source = fs.readFileSync(new URL("./research-session-status.mjs", import.meta.url), "utf8");
  assert.match(source, /\["--scope", scope, "--next", "--json"\]/);
  assert.doesNotMatch(source, /queue:\s*\{[^}]*selectedSummary/s);
});

test("full, compact, and session selection agree and runnable work always has a next item", async () => {
  const full = JSON.parse(await runStatus(["--json"]));
  const compact = JSON.parse(await runStatus(["--next", "--json"]));
  assert.equal(compact.nextKind, full.nextKind);
  assert.equal(compact.next?.id || null, full.next?.id || null);
  assert.equal(compact.counts.runnable, full.goalState.runnableCount);
  assert.equal(compact.counts.reviews.closure, full.closureReviewCount);
  assert.equal(compact.counts.reviews.source, full.sourceReviewCount);
  assert.equal(compact.counts.reviews.sourcePending, full.sourceReviewPendingCount);
  assert.deepEqual(compact.counts.reviews.sourceByState, full.sourceReviewCounts);
  assert.equal(compact.counts.reviews.sourceIssues, full.sourceReviewIssueCount);
  assert.equal(compact.counts.reviews.reopenTriggers, full.reopenTriggerCount);
  assert.equal(compact.counts.reviews.routeDiscovery, full.routeDiscoveryCount);
  if (full.goalState.runnableCount > 0) assert.ok(full.next, "RUNNABLE must imply a selected next item");
  const session = resolveSessionSelection(compact);
  assert.equal(session.kind, compact.nextKind);
  assert.equal(session.id, compact.next?.id || null);
  const sessionQueue = buildSessionQueueSummary(compact);
  assert.equal(sessionQueue.sourceReviewPendingCount, compact.counts.reviews.sourcePending);
  assert.deepEqual(sessionQueue.sourceReviewCounts, compact.counts.reviews.sourceByState);
  assert.equal(sessionQueue.nextKind, compact.nextKind);
  // An exhausted queue (every question parked or gated) is legitimate and binds no selection.
  if (compact.next) assert.equal(sessionQueue.scheduler.selection.itemId, compact.next.id);
  else assert.ok(!sessionQueue.scheduler?.selection?.itemId, "an exhausted queue binds no selected item");
  assert.deepEqual({
    cadenceId: compact.scheduler.cadenceId,
    scope: compact.scheduler.scope,
    recordRevision: compact.scheduler.recordRevision,
    cursor: compact.scheduler.cursor,
    selectedLane: compact.scheduler.selectedLane,
    selectedSlot: compact.scheduler.selectedSlot,
    nextCursor: compact.scheduler.nextCursor
  }, {
    cadenceId: full.scheduler.cadenceId,
    scope: full.scheduler.scope,
    recordRevision: full.scheduler.recordRevision,
    cursor: full.scheduler.cursor,
    selectedLane: full.scheduler.selectedLane,
    selectedSlot: full.scheduler.selectedSlot,
    nextCursor: full.scheduler.nextCursor
  });
});

test("sign-in reminders group open provider sign-ins and ignore every other gate", () => {
  const item = (id, kind, venueId, resumeToken) => ({
    id, kind, resumeToken, venue: { id: venueId, label: `${venueId} label` }
  });
  assert.deepEqual(buildSignInReminders([
    item("a", "needs-user", "sign-in-tna", "READY a"),
    item("b", "needs-user", "sign-in-tna", "READY b"),
    item("c", "needs-user", "sign-in-mdlandrec", "READY sign-in-mdlandrec"),
    item("d", "needs-user", "payment-decision", "PAY d"),
    item("e", "waiting-external", "sign-in-tna", "RECEIVED e")
  ]), [
    { id: "sign-in-mdlandrec", label: "sign-in-mdlandrec label", count: 1, resumeTokens: ["READY sign-in-mdlandrec"] },
    { id: "sign-in-tna", label: "sign-in-tna label", count: 2, resumeTokens: ["READY a", "READY b"] }
  ]);
});
