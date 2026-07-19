# Open Rogue Project Guide

## Purpose Of This Document

This file is the product and engineering authority for future work in this workspace. `README.md` should explain how to run the current build; this file explains what Open Rogue is becoming, what to build next, and which tradeoffs to make.

The current proof of concept is evidence and reusable scaffolding, not a finished product specification. If code and this direction disagree, preserve user data and working behavior, then move the code toward this direction in small, tested steps.

## Product Definition

Open Rogue is an AI-native roguelike authoring studio with an immediately playable runtime.

Its first customer is a creator who has characters, enemies, items, and scenario ideas but does not want to learn a general-purpose game engine before trying those ideas. The product must help that creator go from an idea to a short, shareable roguelike scenario, then revise it through play.

In one sentence:

> Open Rogue lets a person and an AI co-create a small roguelike, safely test each change, and share the playable result.

The initial promise is deliberately narrow:

> A new creator can make a distinct 5-10 minute roguelike scenario, play it, revise it, and export or share it without writing code.

Open Rogue is not:

- a single roguelike whose content happens to be configurable;
- a general-purpose 2D or 3D game engine;
- a chat wrapper that produces uninspectable game code;
- an asset generator with a weak game attached;
- a Pyxel or Phaser product whose identity depends on one renderer;
- a marketplace, social network, or multiplayer platform before the authoring loop works.

## Commercial Thesis

Generic no-code game creation and generic AI assistance are already crowded categories. Open Rogue should not compete on the number of genres, export targets, or generated asset types. Its advantage must be that a constrained roguelike model makes AI edits understandable, validation strong, playtesting immediate, and completed creations more likely.

Commercial value comes from a reliable closed loop:

1. Express an idea through a guided editor or natural language.
2. See the proposed changes in understandable terms.
3. Validate them before they can damage the project.
4. Play the result immediately.
5. Undo or refine the result.
6. Export it or publish a link that another person can play.

AI generation alone is not the product. The product is the creator's confidence that the generated result is theirs, works, can be changed, and will not disappear behind a proprietary format.

## Current Repository Reality

As of the July 2026 PoC review, the useful foundation is:

- TypeScript, Vite, and Phaser provide a browser-playable prototype.
- `src/core/GameEngine.ts` contains renderer-independent turn-based rules.
- `src/core/types.ts` defines a small shared content and game-state model.
- `public/content/default-pack/pack.json` is a content-pack v1 document with an explicit entry scenario, player, tile symbols, and win condition.
- `schemas/content-pack-v1.schema.json` and the shared semantic validator reject malformed or internally inconsistent content before play.
- `npm run validate:content` exposes the same validation path to creators and automation.
- `GameEngine` accepts typed commands, emits ordered domain events, records seeded randomness, and supports versioned save/restore and replay documents.
- Save restoration verifies engine/content compatibility and reproduces the saved state from its command history before accepting it.
- Images and audio live in predictable content-pack folders.
- Vitest exercises movement/combat, victory, game over, schemas, references, stats, objective reachability, domain events, deterministic randomness, save/restore, replay, and corrupt-session rejection.
- The existing tests and production build pass.
- The workspace is a Git repository on `main`, with the original PoC preserved in the initial commit.

This is a good technical spike, but it is not yet an authoring product. Important gaps include:

- there is no integrated create/edit/validation/preview/publish authoring interface;
- all content is stored in one monolithic JSON file;
- content-pack v1 has no migration tooling or split-file loader yet;
- item behaviors still depend on a small reviewed code registry rather than declarative effect composition;
- there is no creator-facing save UI, undo/redo, project history, project import/export, or crash-recovery path;
- the renderer rebuilds the whole scene and HUD after each turn;
- there is one small default scenario and fourteen core tests, with no editor, accessibility, or automated browser coverage;
- the production bundle is large for the size of the experience;

Future agents must re-check these statements rather than treating them as permanent facts. When a gap is closed, update this section or remove the stale statement.

## Product Principles

### Optimize For A Completed Creation

The primary outcome is not “the AI returned something.” It is “the creator made a valid change, played it, and kept or shared it.” Prefer a complete narrow workflow over many disconnected content types.

### Files And The Editor Are Equal Views

The editor, Codex, and manual file editing must operate on the same documented project model. Do not make the graphical editor a second source of truth. A creator must be able to export a project, inspect it, keep it under version control, and reopen it without a cloud subscription.

### AI Changes Must Be Reviewable And Reversible

An AI action should produce a structured proposal or command list, not silently rewrite arbitrary project state. Show what will be added, changed, or removed; validate it; allow preview; and provide one-step undo. AI must use the same domain operations and validation path as the human-facing editor.

### Playtesting Is Part Of Editing

Every supported content edit should be testable in as few interactions as possible. Preserve the edit -> validate -> play -> revise loop. Do not design authoring and runtime as separate products that drift apart.

### The Default Experience Must Feel Worth Sharing

Tools are judged by their output. The default pack must become a polished example of pacing, feedback, visual identity, audio, onboarding, and content variety. Placeholder quality is acceptable for isolated infrastructure work, but not for the creator-facing vertical slice.

### Portability Builds Trust

Use an explicit, documented, versioned format. Support import and export early. Cloud features may add convenience, collaboration, and publishing, but must not hold a creator's source project hostage.

## Technical Direction

### Keep The Browser-First TypeScript Stack For Now

Do not start another framework rewrite merely because the current UI is incomplete. TypeScript plus a browser runtime is easy for agents to inspect, test, automate, and distribute. Keep Vite and Phaser while they serve the first vertical slice. Phaser is a replaceable play-surface adapter, not a domain dependency.

Introduce a component UI framework for the editor only when the editor's state and interaction complexity justify it. Consider a desktop wrapper only after real users demonstrate a need for deeper filesystem integration or offline packaging. Do not move the core model into Phaser, React, Electron, Tauri, Godot, or another framework.

### Content-Pack Contract

JSON is the canonical v1 data format. Do not support JSON, YAML, TOML, and Markdown versions of the same structured definition in v1; multiple equivalent formats multiply ambiguity and migration work. Markdown may be used for human instructions and narrative source where appropriate.

Move incrementally toward a pack layout like:

```text
content-packs/<pack-id>/
  pack.json
  entities/
    players.json
    enemies.json
    items.json
  maps/
    <map-id>.json
  scenarios/
    <scenario-id>.json
  assets/
    images/
    audio/
  README.md
```

`pack.json` should eventually declare at least a stable pack ID, display metadata, `schemaVersion`, compatible engine version, entry scenario, dependencies, asset provenance, and license information.

Provide a checked-in JSON Schema and one validation implementation used by the CLI, editor, tests, and runtime. Validation errors must identify the file, field, bad value, and a useful correction. Validate duplicate IDs, unknown references, bounds, overlaps, unreachable required objectives, missing assets, stat constraints, behavior parameters, and incompatible versions before play.

IDs must be stable and safe to rename through explicit tooling. Remove assumptions that the player is named `player`, the scenario is `first-delving`, or a tile role is encoded only by `#` and `>`. Scenarios should declare their entry actor, map, objective, win/loss rules, and other required roles.

### Behavior Contract

Prefer composable, declarative behavior primitives with validated parameters: damage, heal, apply status, move, spawn, grant item, unlock, emit message, and complete objective. A small reviewed code registry may implement those primitives.

Do not allow imported content packs to execute arbitrary JavaScript. If extension code is introduced later, give it an explicit capability model, sandbox boundary, version contract, permissions UI, and separate trust level from data-only packs.

### Deterministic Core

Evolve `GameEngine` toward a serializable state machine:

- input is a typed command plus current state;
- output is new state plus typed domain events;
- randomness comes from a recorded seed;
- saves include schema and engine versions;
- replays can reproduce a run from initial content, seed, and commands;
- the core does not read the DOM, clock, network, local storage, or renderer state.

Use events such as `ActorMoved`, `DamageDealt`, `ItemUsed`, and `ScenarioCompleted` for rendering, audio, logs, tutorials, analytics, and AI playtest inspection. Do not make those consumers infer important results by diffing opaque snapshots.

### Editor Contract

Build editor operations before building a conversational AI surface. The minimum operations are create, update, rename, duplicate, delete, place, move, connect, validate, undo, redo, import, and export. Each operation should be typed, testable, and usable by forms, map tools, keyboard actions, Codex, and an embedded assistant.

The first editor does not need to expose every field. It must make these workflows excellent:

- create or modify a player character;
- create an enemy from a template and tune its behavior;
- create an item from safe effect primitives;
- lay out a small map and place entities;
- define a scenario objective and play it immediately;
- understand and repair invalid content;
- import/export a whole project without data loss.

Keep editing state separate from the running playtest. Hot reload may restart a test run at first; preserving a run across incompatible edits is not a v1 requirement.

### Renderer Contract

The play surface consumes game state and domain events and sends typed commands back. Rendering, camera, animation, audio, controls, and HUD must not decide combat, objectives, turns, or content validity. Avoid full-scene reconstruction where a domain event can drive a focused update.

Keyboard, pointer, and touch controls should be adapters over the same commands. Creator tools must remain usable with keyboard navigation and readable without relying on color alone.

### Local And Hosted Boundaries

Keep the engine, local authoring, validation, and import/export usable without a hosted service. Treat accounts, cloud storage, share links, collaboration, billing, moderation, and provider-backed AI as a separate application boundary.

Never ship provider secrets to the browser. Hosted AI calls require a server-side proxy, per-user authorization, usage limits, cost telemetry, timeouts, cancellation, and abuse controls. Keep the AI provider behind an interface so product behavior does not depend on one vendor's response shape.

### Security And Content Safety

Treat every imported pack and every AI result as untrusted input. Sanitize rendered text, restrict asset types and URLs, defend archive extraction against path traversal and decompression abuse, cap file and project sizes, and fail closed on executable content.

Track asset origin, author, license, and AI-generation status. Before public publishing, implement reporting, unpublish/takedown, moderation state, blocklists where appropriate, and an operator audit trail. Establish terms, privacy handling, age assumptions, and a copyright process before accepting public user content or payment.

## Development Roadmap And Gates

The dates are less important than the exit criteria. Do not advance a phase because a checklist looks busy; advance when the user outcome is demonstrated.

### Phase 0: Make The Foundation Safe To Extend

Completed in the initial Phase 0 implementation:

- Git was initialized on `main` with the original PoC as a baseline commit.
- Content-pack v1, its JSON Schema, shared schema/semantic validation, CLI validation, and valid/invalid fixtures were added.
- Entry scenario, player definition, tile symbols, and the reach-tile win condition moved from runtime assumptions into pack data.
- Typed commands, ordered domain events, seeded randomness, versioned save/restore, and replay were added without changing the visible play loop.
- Save and replay JSON Schemas plus deterministic, corruption, and compatibility tests were added.

Build next:

1. Add continuous checks for content validation, tests, and the production build.
2. Split larger packs behind the same v1 catalog contract and add migration tooling when the format changes.
3. Establish asset provenance and an explicit project/content license decision before external distribution.

Exit gate:

- the current default pack migrates through the versioned format;
- invalid packs never reach the renderer and receive actionable diagnostics;
- the same pack validates in tests, tools, editor code, and runtime;
- a recorded headless run is deterministic;
- core tests cover movement, collision, combat, enemy turns, items, objectives, win/loss, save/load, and malformed content.

### Phase 1: Prove The Creator Loop

Build next:

1. A project home with “new from template” and “open/import.”
2. Focused editors for one player, enemy, item, map, and objective workflow.
3. A persistent validation panel with repairs linked to the relevant field.
4. One-action playtest and return-to-edit flow.
5. Undo/redo and crash-safe local drafts.
6. Lossless project import/export.
7. One polished starter template and a first-creation tutorial.
8. An optional AI action that uses existing editor commands to propose one enemy or item change, with diff, validation, approval, and undo.

Exit gate:

- at least five target users can make a distinct playable scenario without developer intervention;
- median time from new project to first successful playtest is at most 15 minutes;
- at least 80% of observed testers finish the core flow;
- no test session loses project data;
- every AI edit can be understood, rejected, or undone.

### Phase 2: Private Alpha And Sharing

Build only after Phase 1 evidence:

- stable project IDs and local version history;
- hosted project storage as an optional convenience;
- publish, unpublish, and read-only share links;
- a lightweight player landing page and creator attribution;
- consent-aware funnel, reliability, and AI-cost telemetry;
- account recovery, deletion/export, moderation, and operator controls;
- structured feedback attached to a project version or playtest.

Exit gate for an invited cohort of at least 20 target creators:

- at least eight publish or export a creation;
- at least 30% of activated creators return within seven days to edit or create again;
- shared games receive real plays from people other than their authors;
- support issues and AI cost per activated creator are measurable;
- critical publish, privacy, moderation, and data-recovery paths are tested.

### Phase 3: Paid Beta

The free product should retain local creation, playtesting, import/export, and basic public play. Charge for recurring service value such as:

- hosted private projects and larger storage;
- managed AI usage or premium generation limits;
- longer version history and recovery;
- collaboration and team permissions;
- higher publishing, analytics, or customization limits;
- curated commercial asset or template packs with clear licenses.

Support bring-your-own-provider credentials only if they can remain local and understandable to the customer. Do not use export lock-in, data recovery, or essential bug fixes as monetization pressure.

Before calling the product commercially validated, observe repeated use and willingness to pay. A useful early gate is at least five unrelated paying customers who have each completed the create -> playtest -> keep/share loop. Revenue without creator activation is not sufficient evidence.

### Phase 4: Ecosystem, Only After Retention

Collaboration, remix graphs, creator profiles, template discovery, marketplace revenue share, and trusted extension APIs may become defensible advantages. Build them only after creators repeatedly finish and share projects. A marketplace with too few good creations creates moderation and operational cost without user value.

## Metrics That Guide Decisions

The north-star product event is an activated creator: someone who makes at least one valid change, successfully playtests it, and then keeps, exports, or publishes that project.

Track the funnel without collecting unnecessary personal data:

- project started;
- first valid content change;
- first successful playtest;
- first AI proposal accepted, rejected, or reverted;
- project exported or published;
- shared game opened and played;
- creator returned to revise or create again.

Watch these measures:

- median time to first successful playtest;
- completion and drop-off rate at each creation step;
- validation-error recovery rate;
- project data-loss and crash rate;
- D1 and D7 activated-creator retention;
- external play sessions per shared creation;
- AI proposal acceptance and revert rates;
- AI and hosting cost per activated and paying creator;
- free-to-paid conversion and paid retention.

Raw prompts sent, assets generated, page views, and total projects are diagnostic counts, not success by themselves.

## Quality Bar

A feature is not complete merely because the happy path renders once.

- Domain rules require headless unit tests.
- Content-format changes require schema fixtures, migration tests, and round-trip tests.
- Editor operations require undo/redo and persistence coverage.
- Import/export requires hostile-input and lossless round-trip tests.
- Creator-critical flows require browser-level tests.
- Publishing and billing require authorization and failure-path tests.
- New UI must handle loading, empty, invalid, offline, and recovery states.
- User-supplied strings must not be inserted as trusted HTML.
- Performance work should measure editor responsiveness, playtest startup, and bundle/loading cost on ordinary hardware.
- A changed creation workflow must be tested by actually editing content and playing the result, not only by running the build.

Prefer a small number of polished, composable primitives over many unfinished systems. Do not add multiplayer, 3D, procedural world generation, native mobile apps, a public marketplace, or arbitrary scripting before the Phase 1 creator loop passes its gate.

## First Implementation Order

The content-pack v1 contract, removal of fixed entry assumptions, and deterministic command/event/save/replay engine have landed. Unless current evidence reveals a more urgent data-loss or security defect, continue with:

1. Editor domain operations with undo/redo.
2. Project home, focused forms, validation panel, and map placement.
3. Instant playtest and return-to-edit.
4. Lossless import/export and local recovery.
5. Polish the starter scenario and onboarding through user observation.
6. Add one safe AI-assisted creation workflow on top of editor operations.
7. Add optional hosted publishing and measure the activation funnel.

Do not begin by expanding combat depth, generating many assets, or adding a large chat interface. Those can make the demo look busier without proving that people can finish creations.

## Codex Working Rules

Before changing code:

- read this file, `README.md`, `package.json`, and the files governing the affected layer;
- inspect the actual workspace state and do not assume Git exists or the worktree is clean;
- identify which phase and exit criterion the change advances;
- preserve unrelated user work and do not initialize, commit, publish, or deploy unless requested.

While changing code:

- keep `src/core` free of Phaser, DOM, storage, network, and editor-framework dependencies;
- make content changes through the canonical source under `public/content`, never by editing `dist`;
- extend the shared schema and validator before relying on new content fields;
- reuse the same editor operations for human and AI actions;
- preserve backwards compatibility or provide an explicit migration;
- add tests proportional to the risk;
- keep error messages actionable for a non-programmer;
- avoid unrelated rewrites and speculative abstractions.

Baseline verification is:

```sh
npm test
npm run build
```

Add relevant schema, integration, browser, import/export, or security checks as those surfaces appear. Report bundle warnings and other degraded checks; do not hide them by weakening thresholds without measurement.

When choosing between tasks, ask in order:

1. Does this help a target creator reach a shareable playable result faster?
2. Does it make a creator's project safer, clearer, more portable, or more recoverable?
3. Does it improve the quality of the thing they can make, not just the tool's feature count?
4. Does it produce evidence about activation, retention, willingness to pay, reliability, or cost?

If the answer to all four is no, keep the task out of the near-term roadmap.

## Commercial V1 Definition Of Done

Open Rogue reaches commercial v1 only when all of the following are true:

- a new creator can reach a playable scenario in 15 minutes without code;
- player, enemy, item, map, and objective edits are supported by one coherent workflow;
- manual and AI-assisted edits share validation, preview, approval, and undo;
- projects use a versioned, documented, portable format with lossless import/export;
- the engine is deterministic and important runs can be saved and reproduced;
- at least one starter template is polished enough that users want to remix and share it;
- published content has secure hosting, ownership/provenance records, moderation, and deletion/export paths;
- creation, playtesting, publishing, AI cost, and paid conversion are observable with privacy-respecting metrics;
- real target users demonstrate both repeat creation and willingness to pay.

Until then, call Open Rogue a prototype or alpha honestly. Commercial success is the goal, but evidence from completed creations and returning creators determines whether the product is becoming commercially viable.
