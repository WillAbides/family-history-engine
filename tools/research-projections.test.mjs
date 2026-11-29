import assert from "node:assert/strict";
import test from "node:test";
import { buildFamilyData } from "./build-family-data.mjs";
import { buildTreeLayouts } from "./build-tree-layouts.mjs";
import { planImport } from "./gedcom-import.mjs";
import { buildResearchProjections } from "./research-projections.mjs";
import { emptyStore } from "./tree-init.mjs";

function projectImport(plan) {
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
  return buildResearchProjections(store, { manifest: { records: [] } });
}

test("events without dates project as Undated without changing their claims", () => {
  const gedcom = "0 @I1@ INDI\n1 NAME Example /Person/\n1 BIRT\n2 DATE 1900\n1 BURI\n2 PLAC Texas, USA\n0 TRLR\n";
  const plan = planImport(gedcom);
  const person = projectImport(plan).people.people[0];
  assert.equal(person.events.find((event) => event.type === "burial").date, "Undated");
  assert.equal(person.events.find((event) => event.type === "birth").date, "1900");
  assert.equal(plan.people[0].assertions.find((assertion) => assertion.claim.eventType === "burial").claim.dateText, undefined);
});

test("a new tree shows the root's sibling without drawing a second pedigree", () => {
  const plan = planImport(`0 @I1@ INDI
1 NAME Alex /Example/
0 @I2@ INDI
1 NAME Robin /Example/
0 @I3@ INDI
1 NAME Pat /Example/
0 @F1@ FAM
1 WIFE @I3@
1 CHIL @I1@
1 CHIL @I2@
0 TRLR`);
  const { views } = buildTreeLayouts(buildFamilyData(projectImport(plan)));
  const people = (view) => view.nodes.map((node) => node.personId).sort();
  assert.deepEqual(people(views.full), ["alex-example", "pat-example", "robin-example"]);
  assert.deepEqual(people(views.ancestors), ["alex-example", "pat-example"]);
});
