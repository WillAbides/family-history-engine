# Setting up a tree

This repository holds two things: the **engine** (`tools/`, `lib/`, `assets/`, the viewer shell `index.html`) and one family's **tree** (`evidence/`, `tree/`, `tree.config.json`, `consents.json` and the runbooks). The engine reads everything specific to a tree or a machine from that tree's files, so another family can run the same engine on their own tree.

Common setup, build, check, test, site, and upgrade commands are exposed through `script/`. New trees receive these scripts from the engine, and engine upgrades keep them in sync.

In a built tree, run `script/check data` for data validation or `script/check` to also check the layout and viewer. `script/check site` adds the gazetteer check and site tests without building the site. Tree and site checks reuse successful results on unchanged content. Set `VALIDATION_STAMPS=off` to rerun every step.

`script/test` runs the engine, research, and site suites. To run just one group from the full checks, name it explicitly, for example `script/test tree` or `script/test gro`.

## Start a new tree

```sh
script/tree-init --dir ../smith-family --id smith-family --title "Smith Family" [--gedcom smith.ged]
cd ../smith-family
script/bootstrap
script/build
```

`tree-init` copies the engine as committed at `HEAD` (never another session's unfinished work) into the new directory, makes a first local commit, and writes:

| File | Purpose |
| --- | --- |
| `tree.config.json` | Tree id and title, root people, research scopes, machine paths, viewer title |
| `consents.json` | Which outward-facing helpers the owner has switched on (none at first) |
| `AGENTS.md`, `GOAL.md` | Generic rules and work loop for the research agent |
| `DECISIONS.md` | The owner's own goals, choices and authorizations |
| `evidence/` | An empty canonical store, or one built from the GEDCOM |

`node tools/gedcom-import.mjs --file <file.ged>` imports into an existing, near-empty tree the same way. With `--gedcom`, every person, name, life event, place and parent link in the file becomes a **candidate** assertion backed by a single family-statement source for the file. The importer opens one research question per imported parent link, so the agent's first job is to check the imported tree against original records. Nothing imported is treated as proven.

For a tree started from a GEDCOM, the **Everyone** map shows the root person's siblings beside them without repeating their shared ancestors. **Ancestors only** shows just the root and their direct ancestors. These views are saved in `evidence/research/tree-presentation.json`. Upgrading the engine leaves an existing tree's views unchanged.

Then:

1. Set `tree.rootPersonIds` to the people whose ancestry the tree follows (the import picks the first person in the file; check it).
2. Set `paths.primaryCheckout` to the checkout's absolute path. Set `paths.recordArchive` to an encrypted folder outside Git for source masters.
3. Fill in `DECISIONS.md`.
4. Create a private Git repository for the tree and push it. Never make it public: it holds living people's details and records acquired under your subscriptions.

## Platforms

The store, build, validators, GEDCOM tools, life stories and viewer run anywhere Node 22 runs. Browser automation runs in one of two ways:

| | macOS and Linux | Windows (with WSL) |
| --- | --- | --- |
| Browser | `npm run browser:start` (add `-- --headless` on a server); `browser:status`, `browser:stop` | The shared Windows Chrome bridge |
| Running a research tool | `npm run local -- tools/<tool>.mjs [arguments]` | The `*:win:*` npm scripts and PowerShell wrappers |
| Provider sign-in | Chrome's own saved passwords in the tree's profile | The same, through the bridge |

`npm run local` holds one browser lock so tasks never drive Chrome at the same time, and runs the tool as the Windows wrappers would. Secrets go in the operating system's own store: `npm run secret -- set <name>` (value on stdin), `status` and `delete`, kept in the macOS Keychain or the Linux Secret Service under the tree's id. The contact-form requester profile is stored as JSON (`npm run secret -- set archive-request-profile`) and handed to the form helper with `npm run local -- tools/authorized-contact-form.mjs --target <id> --contact-profile-stdin --secret-stdin archive-request-profile`; the TLCPL library profile uses the store directly. Tested on macOS (Apple silicon) and in Linux CI. Over SSH the macOS login Keychain is locked, so store secrets from Terminal on the Mac or run `security unlock-keychain` first. Still Windows-only for now: the Lob cheque account and the API-key bridges, the personal IMAP mailbox reader, and the wrappers' window handling.

## Static site

`script/site` builds the viewer as plain files in `static-site/`. Add `--out <folder>` to build somewhere else. Copy the folder to any web server. Every link is relative, so the site can live under any path, as long as it is opened with a trailing slash (`/family/`, not `/family`).

The build checks the tree's gazetteer entries. A place without coordinates stays off the map but does not block publication. Run `npm run places:gazetteer -- --missing` to see which places still need coordinates.

The static site has no sign-in of its own. It holds living people's details and the approved records themselves, so publish it only behind a web server that limits access to the people who may see the tree.

The build runs `script/check site` and publishes only allowlisted data. Approved records are copied from the record archive (`FAMILY_RECORD_ARCHIVE`, then `paths.recordArchive`) and must match the records manifest. Their thumbnails, previews and readings are rendered beside them, and PDF records need poppler's `pdftoppm` for their first-page thumbnails. Each build replaces the output folder, and the tool refuses to write into a non-empty folder it did not build.

## Upgrading the engine

```sh
script/upgrade --ref v0.2.0 --dry-run    # what would change
script/upgrade --ref v0.2.0              # replace the engine files, migrate, rebuild, check
```

The upgrade fetches the release from `engine.source` in `tree.config.json` (or `--from <git URL or folder>`), replaces only the engine's files, keeps the tree's data, config, `tree/` folder, branding and package name, runs any store migrations, rebuilds and runs `check-new-tree`. It refuses if engine files have uncommitted changes. Nothing is committed: review it with `git diff` and commit. Releases and their changes are listed in `CHANGELOG.md`.

## Configuration reference (`tree.config.json`)

| Key | Default | Meaning |
| --- | --- | --- |
| `tree.id` | `family-tree` | Slug used for temporary directories and the export header |
| `tree.title` | `Family history` | Human title |
| `tree.rootPersonIds` | `[]` | People whose direct ancestry the tree follows |
| `tree.homePersonIds` | the roots | People the viewer opens on |
| `scopes.default` | `main` | Scope used when a command names none |
| `scopes.additional` | `[]` | Further research scopes; each runs only with the owner's explicit authorization |
| `scopes.dormant` | `[]` | Additional scopes whose records stay visible but are not worked |
| `paths.primaryCheckout` | `null` (any) | The one checkout allowed to commit and deploy |
| `paths.recordArchive` | `~/family-history-source-masters/<id>` | Source-master archive; `FAMILY_RECORD_ARCHIVE` overrides |
| `viewer.title`, `shortTitle`, `subtitle` | the tree title | Viewer branding |
| `research.questionIdPrefixes` | `["rq-frontier-"]` | Question-id prefixes the research README names once per group, to keep long branch lists short |
| `research.submissionCheckpoints` | `[]` | Exact `SUBMIT` phrases the owner has typed for no-charge requests |
| `consentsFile` | `consents.json` | Name of the consents file |

`node tools/tree-config.mjs` prints the merged configuration and `node tools/tree-config.mjs --check` validates it.

## Consents (`consents.json`)

Helpers that act as the owner are off until the owner switches them on:

| Capability | What it does |
| --- | --- |
| `card-payment` | Pays a provider with a card already saved in the owner's browser |
| `bank-transfer` | Prepares a Wise transfer; the owner presses Send |
| `mailed-check` | Has a cheque printed and posted through the owner's Lob account |
| `email-enquiry` | Sends enquiries, reminders and quote acceptances |
| `contact-form` | Submits contact forms with the owner's details |
| `saved-signin` | Submits sign-in forms Chrome has autofilled |
| `account-registration` | Registers on a site the owner names |
| `mailbox-read` | Reads provider replies, attachments and one-time email codes |
| `inbox-tidy` | Archives processed research mail (never deletes) |
| `life-stories` | Writes life stories through the owner's Claude Code plan |

```json
{
  "schemaVersion": 1,
  "capabilities": {
    "email-enquiry": { "enabled": true, "grantedOn": "2026-11-19", "grantedBy": "Ann Smith" }
  }
}
```

`node tools/consents.mjs` lists the current state. A consent never replaces a helper's own gates: payments still need the exact `PAY <request-id>` phrase and stay within the recorded amount, submissions still need `SUBMIT <target-slug>`, and CVV, MFA, CAPTCHA and the final bank-transfer send always stay with the owner.

## Tree-specific code (`tree/`)

Rules that only make sense for one tree live under `tree/`, never in `tools/`. Put extra checks in `tree/hooks/<name>.mjs`. For example, the `check-family-data` hook receives the generated chart and an `issues` array.

## Exporting

```sh
node tools/gedcom-export.mjs --out family.ged [--established-only] [--include-living] [--no-sources]
```

The export carries every non-rejected person, event, place and parent link, with candidate and unresolved facts marked by an `Assessment` note and their sources as `SOUR` records. Living people are reduced to "Living" unless `--include-living` is passed.

## What still assumes one tree

The engine was separated from the tree it was first built for in stages. These parts still assume it:

- Some tests in `script/check data` read the tree's store or its frontier baseline. After `script/build`, a new tree can run `script/check-new-tree` for checks that hold for any tree.
- The viewer shell (`index.html`) takes its title, roots, tabs and labels from `tree.config.json`.
- The flag and country list (`tools/place-labels.mjs`, `assets/flags/`) covers seven countries (England, Germany, Ireland, Italy, Scotland, United States, Wales).
- Browser automation, credential storage and mailbox reading require Windows Chrome over CDP from WSL, Windows DPAPI and the PowerShell wrappers.
- Provider integrations (Ancestry, Findmypast, FamilySearch, GRO, TNA, Archion and others) are built into `tools/` rather than separate plug-ins.
