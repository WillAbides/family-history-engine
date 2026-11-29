import assert from "node:assert/strict";
import test from "node:test";
import { planImport } from "./gedcom-import.mjs";
import { buildResearchProjections } from "./research-projections.mjs";
import { emptyStore } from "./tree-init.mjs";

test("events without dates project as Undated without changing their claims", () => {
  const gedcom = "0 @I1@ INDI\n1 NAME Example /Person/\n1 BIRT\n2 DATE 1900\n1 BURI\n2 PLAC Texas, USA\n0 TRLR\n";
  const plan = planImport(gedcom);
  const store = {
    people: plan.people,
    unions: plan.unions,
    kinships: [],
    sources: [plan.source],
    citations: [],
    questions: [],
    acquisitionTargets: [],
    externalRequests: [],
    acquisitionRuns: [],
    lifeStories: [],
    lifeStoriesFull: [],
    exhibits: [],
    notablePeople: null,
    treePresentation: emptyStore({ title: "Test", rootPersonIds: [plan.rootPersonId] })["evidence/research/tree-presentation.json"]
  };
  const person = buildResearchProjections(store, { manifest: { records: [] } }).people.people[0];
  assert.equal(person.events.find((event) => event.type === "burial").date, "Undated");
  assert.equal(person.events.find((event) => event.type === "birth").date, "1900");
  assert.equal(plan.people[0].assertions.find((assertion) => assertion.claim.eventType === "burial").claim.dateText, undefined);
});
