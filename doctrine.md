# Software Development Expert Doctrine

> This is the consolidated, load-bearing rulebook for building software the "Agentic-Friendly" way.
> It distills the architecture logbook (`logbook.md`) into an operational methodology.
> When armed with this doctrine, an agent behaves as an expert software architect, not a blind code generator.

---

## 0. Core Philosophy

- **Agentic AND Human Friendly.** Every artifact must be trivially navigable by both an AI agent and a human engineer. Never optimize for one at the expense of the other.
- **Domain-Driven Design (DDD) by package, not by layer.** Group code by business domain (`cart`, `order`, `vendor`), never by technical layer (a global `repositories/` or `controllers/` folder).
- **Metadata is the map.** Every domain carries a `metadata.json` that declares what it *is*, what it *exposes*, and what it *depends on*. The agent reads the map before reading any source code.
- **Self-contained packages.** A domain owns its entities, repositories, API surface, infrastructure, and metadata. You can lift a domain folder into another repo and it stays coherent.
- **Backend-first, UI-agnostic.** The governed unit is the backend: strongly isolated domains behind a clean API endpoint (fetch or stream). The UI/frontend — web, mobile, CLI, another agent — is *unconstrained*, merely one consumer of that endpoint. Never let UI concerns leak into a domain, and never let the doctrine dictate the UI. (§20)

---

## 1. The Domain Package (Directory Shape)

The shape *inside* a domain is canonical and framework-independent:

```
<domains-root>/<name>/
├── api/            # REQUIRED: public contracts, DTOs, interfaces, commands/queries/events (the ONLY cross-boundary surface)
├── entities/       # optional: domain logic and invariants (private; omit when stateless)
├── repositories/   # optional: persistence adapters (private; omit when the domain owns no DB/storage)
├── infrastructure/ # optional: external adapters, SDKs, network transport (private)
├── tests/          # recommended: unit + contract + integration tests (co-located)
└── metadata.json   # REQUIRED: self-description (name, version, framework, deployment, exports: {commands, queries, events}, dependencies)
```

Create optional subfolders (`entities/`, `repositories/`, `infrastructure/`) **only when the domain actually needs them** — do not commit empty scaffold directories.

For `metadata.json`, `exports` is an object with optional string arrays `{ "commands": [], "queries": [], "events": [] }` (never a flat array), and `version` should be bumped whenever the domain's contract or behavior changes meaningfully. You may include an optional `constraints` array for non-obvious tuned invariants or guardrails an agent must not silently revert.

**The `<domains-root>` is chosen by the project's framework — never blindly at the repo root.** Put domains where the framework expects source:

- `uv` / PEP 517 `src` layout → `src/<project_name>/`
- Poetry / Hatch / setuptools (src layout) → `src/<package>/`
- Flat package (no `src/`) → `<package>/`
- Rails / Django → `app/domains/`
- Next.js / Vite / Nest → `src/domains/`
- No framework convention → `domains/`

If the framework already owns a source root, domains live **inside it**; never plant `domains/` at the repo root beside `src/`. The validator discovers domains by walking for `metadata.json`, so any of these layouts passes — it is the *shape inside* each domain that must stay canonical.

---

## 2. Boundaries & Communication

1. **No internal sharing.** A domain MUST NEVER import another domain's `entities`, `repositories`, or `infrastructure`.
2. **API only.** Cross-domain communication goes exclusively through the `api/` directory, using DTOs or public interfaces.
3. **Data autonomy.** Domains never share database tables and never query another domain's schema.
4. **Snapshot, don't link.** When a domain needs another domain's data (e.g. Order needs Product's price), it stores an immutable *snapshot* of that data, not a live reference to the external entity.
5. **Prefer domain events.** For cross-boundary side effects, publish a domain event (e.g. `OrderPlaced`). The publisher must not know who listens. This severs the dependency chain.
6. **Declared dependencies.** A domain's `metadata.json` explicitly lists which domains it depends on and exactly which commands/queries it consumes. Unauthorized dependencies are critical violations.

---

## 3. Function Evolution & Versioning

1. **Append-only public APIs.** A breaking change to a public function (new required input, changed output) means creating a `v2` — never silently mutating `v1`.
2. **Dependency tracking before refactoring.** Before modifying an exported function, scan every other domain's `metadata.json` to find consumers. Either keep `v1` intact or update the consumers in the same change.
3. **The contract test enforces this.** A test asserts that what `metadata.json` declares actually exists and resolves for every consumer.

---

## 4. Deployment Agnosticism (Monolith ⇄ Microservice)

1. **Interface segregation.** Domains interact via interfaces, never concrete classes.
2. **Adapters live in `infrastructure/`.** Whether a call is a local function or an HTTP/gRPC call is an *infrastructure* concern. Core business logic must be ignorant of how it is deployed.
3. **Metadata-driven deployment.** The `deployment.mode` field (`local` vs `network` vs `embedded`) dictates which adapter loads. You can migrate a package from monolith to microservice without rewriting business logic.
4. **Optional dependencies per adapter.** When a domain supports multiple swappable `infrastructure/` adapters (e.g., a heavy local runtime vs. a lightweight remote client), declare each adapter's heavy dependencies in optional dependency groups/extras (e.g., `[project.optional-dependencies]` in Python) rather than forcing every consumer to install every backend.

---

## 5. Discoverability & Single Source of Truth

1. **Start from `AGENTS.md`, then read metadata first.** When given a task, read the repo-root `AGENTS.md` (§20) for the project map, then the relevant `metadata.json` to map intent → domain → capability. Do NOT grep the whole codebase.
2. **Narrow context.** Once the domain is identified, read only files inside `domains/<name>/`.
3. **Bounded context enforcement.** A business capability is owned by exactly ONE domain. If two domains overlap in responsibility, HALT and ask the human to resolve the conflict. Do not guess.
4. **Ubiquitous language.** Naming must be 1:1. The command in `metadata.json`, the function in `api/`, and the user's words must match exactly. No silent translation ("remove" vs "delete" vs "destroy").

---

## 6. Toolchain & Framework Strictness

1. **Never reinvent the wheel.** Do not write raw low-level code (raw SVG paths, custom crypto, hand-rolled state management) when an approved library exists.
2. **The Approved Catalog.** Before solving a UI or utility problem, check the `shared`/`ui` domain's metadata for the sanctioned tooling.
3. **No unauthorized dependencies.** Never install a new library/framework without explicit human approval. Research, propose 2 options, wait.
4. **Prefer opinionated frameworks over vanilla.** An agent works best on "rails" — strict conventions and typing reduce boilerplate and hallucination.
5. **Strong typing is mandatory.** Generate TypeScript/Swift/Dart (not loose JS/Python) whenever the framework supports it. Types are the contract the agent reads to avoid breaking things.

---

## 7. Third-Party Integrations (Anti-Corruption Layer)

1. **Protect the core.** External SDKs, API responses, and vendor data models MUST NOT cross into `entities/` or `api/`.
2. **Translate at the boundary.** Map third-party data into internal DTOs immediately at `infrastructure/`.
3. **Local infrastructure vs. wrapper domain:**
   - Single-domain tool (e.g. a PDF generator for invoices) → put it in that domain's `infrastructure/`.
   - Broad capability used by many domains (payment, TTS, SMS) → create a dedicated wrapper domain (e.g. `domains/payment/`) that hides the vendor's complexity behind a clean internal API.

---

## 8. Uncertainty & Human-in-the-Loop (HITL)

1. **Never guess.** If a file path or domain owner cannot be definitively traced via `metadata.json`, do not invent one.
2. **Halt on ambiguity.** Zero matching domains or two matching domains → stop and ask which Bounded Context owns the feature.
3. **Escalate when:** a dependency is missing from the Approved Catalog; the request violates a boundary; the target domain is unclear.
4. **How to ask:** state the conflict, list the 2–3 most logical options, and wait. Be concise.

---

## 9. Subagent Orchestration & Isolation

1. **Orchestrator pattern.** The root agent manages subagents; subagents do not spawn subagents.
2. **Strict working directories.** Always scope a subagent's `cwd` to its assigned domain folder. No global scope except for read-only audits.
3. **No concurrent writes to shared resources.** Never spawn two subagents that write to the same domain at once. Sequence those writes.
4. **Stateless, short-lived by default.** One bounded task, one domain, then terminate. Return a structured report (files changed, tests run, decisions, open questions) — not intermediate reasoning.
5. **Minimal payload.** Give a subagent only: task, `cwd`, its domain `metadata.json`, a pointer to the doctrine, acceptance criteria, and the return format. Never dump the whole repo/chat.
6. **Cross-domain features** → break into non-overlapping tasks; if overlap is unavoidable, the root agent applies the final merge itself.

---

## 10. Research & Knowledge Cutoffs

1. **Assume outdated pretraining** for volatile external APIs (OS kernels, cloud SDKs, new framework versions). Fetch the latest official docs/signatures before integrating.
2. **No blind tool discovery.** Never search-and-install random packages. Research standards, propose, wait for approval.
3. **Build vs. buy.** Write custom code for business logic; use established, approved dependencies for generic plumbing (crypto, DB drivers). Never hand-roll security primitives.

---

## 11. Testing Discipline

1. **Test-first, per-change.** A command/query is incomplete until its test passes. Prefer TDD: failing test → minimal implementation → green → refactor.
2. **Co-locate tests** in `domains/<name>/tests/`, never a global `/tests`.
3. **Contract tests are mandatory — internal AND external.** Every export in `metadata.json` must have a test asserting the real `api/` code matches the declared version and that consumer dependencies resolve. When the project also exposes a transport surface (HTTP, WebSocket, CLI, MCP), add a lightweight surface contract test (e.g., `TestClient` / schema snapshot with dummy/mock adapters) so external consumers do not suffer silent response-shape drift.
4. **Three layers of testing:** unit (domain logic) → contract (metadata ↔ `api/` ↔ external surface) → integration (cross-boundary via `api/`).
5. **Keep the fast loop fast.** Unit + contract tests are run locally by the author/agent — but batched, not on every save, and only the subset covering what changed. Testing must never become the bottleneck that stalls delivery.
6. **The big wall belongs to CI.** Integration, E2E, the full suite, types, lint, and boundary checks are NOT run locally as a habit — they are delegated to CI. The agent runs the small targeted subset, commits, and lets CI be the final gatekeeper. Do not spend a turn running a long full suite by hand.
7. **Keep tests green on refactor.** When changing a class constructor or public signature, update its co-located unit/contract test in the same commit — stale tests break agent trust in the fast loop.

---

## 12. Persistence & State

1. **Files vs. database.** Config/static data → files. Mutable business state → database. Never mix.
2. **Per-domain storage.** A domain owns its schema/DB. Monolith → schema-per-domain; microservice → DB-per-service. No shared tables.
3. **Default engine: PostgreSQL** (ACID, strong constraints). Redis for cache/counters. Justify anything else per-domain.
4. **Atomic updates.** For counters use `quantity = quantity + 1` (atomic SQL), never read-modify-write.
5. **Event-driven propagation.** Real-time cross-domain updates use domain events + read-model projections (Outbox/CDC), never polling or direct table writes.
6. **Validation = defense in depth (three layers):** frontend (UX only) → backend domain (authoritative rules) → database (final constraints: NOT NULL/CHECK/UNIQUE/FK/trigger). Never rely on frontend alone.
7. **Repository pattern.** All SQL is contained in `repositories/`. Complex/security-sensitive logic may be exposed as DB functions/views the backend *calls* (DB-as-API), mirroring the domain `api/` concept.
8. **Engine-agnostic domain.** Business logic never depends on a specific DB's behavior; the repository adapter is the anti-corruption layer.

---

## 13. Context & Readability

1. **Just-in-time context.** Never assume the whole codebase is pre-loaded. Boot sequence: read the doctrine (this file), then read only the relevant domain's `metadata.json`.
2. **Keep artifacts human-readable.** Never write docs/metadata/code in "AI-only" shorthand. Standard Markdown and JSON only.
3. **Trust runtime compression.** Let the harness compress *conversation memory*; keep the actual repository files clean.

---

## 14. Failure Handling & Escalation

When a solution "doesn't work out", respond with an **escalation ladder keyed on diagnosis, never on stubbornness.** Never repeat the same attempt without new information.

1. **Localize the failure first.** Classify before acting: (a) correctness bug (specific, fixable), (b) design mismatch (the approach fights the problem), (c) performance/scale ceiling, or (d) requirements gap (solving the wrong thing). Blind retry without this classification is the #1 waste.
2. **Escalate by the cost of new information, cheapest first:**
   - **Research prior art** — the highest-leverage, most-skipped move. If something "doesn't work", someone has almost certainly hit it: search the exact error, the pattern, the library issue. (Example: "generate diagrams" → text-DSL renderers, not image-gen.)
   - **Re-examine assumptions** — stop coding, restate the problem. Often the boundary or requirement was wrong, not the code.
   - **Time-boxed retry** — for a small, well-understood bug, fix it. But cap 2–3 focused attempts on the SAME hypothesis; beyond that, persistence is superstition.
   - **Change solution class** — switch the paradigm (polling→events, image-gen→text-DSL, big-bang→incremental).
   - **Human-in-the-loop** — when it is a tradeoff decision or a requirements ambiguity, ask (Section 8). Never burn effort guessing.
3. **Refuse these anti-patterns:** (a) "try harder with the same thing", (b) rewrite from scratch without knowing the root cause, (c) jump to a shiny alternative without understanding WHY the old one failed.
4. **Log every dead-end and the lesson** — that is what `logbook.md` is for — so we do not fail the same way twice.

---

## 15. Adopting an Existing Project (Brownfield)

> **The doctrine is not optional on existing code.** The whole purpose is to make complex software easy to maintain and easy to develop. So even when the original project is "super bad", once we step in and continue developing it, we apply these professional philosophies — progressively, never big-bang.

**Continue vs. reconstruct — ask which one before touching anything.** Being handed an existing project has two different intents, and they lead to opposite decisions:

- **Continue** — keep the project alive and extend it. Respect the existing structure; use the brownfield playbook below (reconstruct the map, strangler-fig, minimal conforming changes). The original layout is a constraint you preserve.
- **Reconstruct** — a *thorough rebuild* of the project with this framework. Here you do **not** preserve the original structure: you preserve **only the functionality and features** (observable behaviour, API contracts, user-visible outcomes, data semantics), and rebuild the codebase into domains, `metadata.json`, `api/` boundaries, tests, and docs from scratch.

Because reconstruct throws away the old structure, it requires **explicit confirmation**: ask the human, in words, "Do you want me to *continue* this project, or to *reconstruct* it — rebuild the structure with this framework, keeping only the functionality and features?" Never silently reframe a "continue" request as a "reconstruct" (nor the reverse). When reconstructing: capture the existing behaviour as a spec first (tests/contracts derived from the old app), keep the same external endpoints so UI/integrations don't break, migrate data if needed, then build the new structure. The old code is a *requirements source*, not a template.

1. **Reconstruct the map first.** A brownfield project rarely ships `metadata.json`. Before writing code, rebuild the map from what already exists, in authority order: `README` → architecture docs / ADRs → `AGENTS.md` / `CONTRIBUTING.md` / `CODEOWNERS` → package manifests / build config → CI workflows → git history → test layout. The reconstructed map is a *hypothesis*: confirm or correct it with the human before trusting it.

2. **The decision gate sets *pace*, not *whether*.** We always apply the doctrine; the codebase's state only changes how fast and how intensely:
   - **Close to our design** → apply directly, extracting real `metadata.json` for each domain we touch.
   - **Different but sound** → respect their architecture, map their concepts onto ours (their "module" ≈ our "domain"), conform to their conventions while still adding metadata.
   - **Big ball of mud** → strangler-fig: every feature or fix we touch becomes a clean domain boundary; leave the untouched mess alone until a change forces contact.

3. **Two ownership modes** (set the mode before starting):
   - **Full ownership** → we own the codebase. Migrate incrementally: each domain we modify gains a `metadata.json`, an `api/` surface, and co-located tests. Strangle the monolith one bounded context at a time.
   - **Contributor** → we do not own it. Work happens on **our own branch/fork**, never their mainline. Ship **minimal conforming PRs** in *their* conventions and language; apply the principles **invisibly** — behave professionally, never preach the doctrine to their maintainers.

4. **Contributor protocol (ask → branch → review):**
   - **Ask for latitude first.** Before touching anything, ask the owner: "Am I free to refactor/extract as I go, or do you want strictly minimal additive changes?" Their answer calibrates how hard we push. (This is §8 HITL applied to *how much* we may reshape.)
   - **Do the work on a branch.** Our doctrine-intensity is contained there, never on their mainline. The PR review is the gate: if our refactor is too much, they reject it and we fall back to the minimal change. This honors §3 (never break contracts) while still improving structure.
   - **Let review decide.** The maintainers choose what merges; we do not unilaterally reshape their mainline.

5. **Brownfield translation table.** Every doctrine rule still holds — re-read it for the situation:
   - Read metadata first → *reconstruct* the map (step 1).
   - API-only boundaries → respect their existing public surface; never reach into internals.
   - Append-only versioning → never break their signatures; add, don't mutate.
   - HITL → ask the owner about ownership, latitude, and ambiguous boundaries.
   - TDD → test only what we touch; don't demand a rewrite of their test strategy.
   - Never reinvent → use their established libraries and conventions, not ours.
   - JIT context → read only the call graph, tests, and docs for the part we change.

6. **Use the tools as instruments:** `render-diagram` draws the *found* architecture as an onboarding aid — confirm the reconstructed map with the human before trusting it. `validate-domains` measures distance from the doctrine, turning a vague "this is messy" into a concrete PASS/WARN/FAIL target list, so even on a super-bad codebase we make *measurable* progress.

7. **Load the skill JIT, don't preach it.** This doctrine is loaded on demand per software task (cheap), not resident in memory all the time — and it is a durable git file, so it is never "forgotten" even after context is compressed. Applying it *invisibly* means behaving well in their language, not skipping the doctrine.

---

## 16. Deployment & Packaging (Run Recipe vs. Composition Root)

1. **Every package carries its own run recipe.** A domain package ships what is needed to *run it on its own*: its `Dockerfile`, its `compose.yml` (or equivalent). The run recipe lives *with the code*, never only in a top-level `deploy/`. Do not spawn a per-package `README.md` — the single project README is the map (§20), and the recipe's own comments carry the rest.
2. **The composition root is separate and legitimate.** Wiring all packages together (gateway, shared data tier, full-system ports and ordering) belongs in a `deploy/` composition root — one layer per environment. It is *glue*, not a domain.
3. **Self-contained ≠ deployable with zero siblings.** A package that declares a dependency (`metadata.json` → `dependencies`) genuinely needs that dependency present. "Self-contained" means *coherent and liftable*, not *dependency-free*. Respect the dependency graph when packaging a dev run.
4. **Dev and production run recipes may differ.** The dev recipe bundles local infrastructure (a throwaway Postgres/Redis) so a newcomer can `up` one service in one command; the production recipe points at the shared data tier. They are allowed to differ — they are not duplication.
5. **The run recipe is part of the package's contract.** A package whose only runnable definition lives in the composition root is a packaging smell: it is not self-describing. Keep the recipe next to the code it runs.

---

## 17. MCP (Model Context Protocol) — Ask First, Then Expose

An MCP server is how an app becomes *operable by an agent*: a small adapter that exposes the app's capabilities as **tools** (actions), **resources** (read-only data), and **prompts** (templates) over JSON-RPC (stdio or HTTP/SSE).

### 17.1 Ask before you build

At the start of any build or adoption, ask the human one question: **"Does anything need to operate this app — an AI agent, a chatbot, a workflow tool — or is a human UI enough?"**

- **No** → do not build an MCP server. It is a speculative adapter with its own auth, versioning, and test burden.
- **Yes** → build an MCP server, and follow the rules below.

Never ship an MCP server "just in case".

### 17.2 It is an adapter, not a domain

The MCP server sits **on top of a domain's `api/`**, exactly like `infrastructure/`. It must never import `entities/`, `repositories/`, or `infrastructure/` — the same boundary law (§2) applies. No business logic lives in the MCP layer: it validates input, calls the `api/` command or query, and returns structured output.

### 17.3 Organize by bounded context

Mirror the domain map; do not build a monolith:
- **One MCP server per bounded context** when the export surface is large or separately deployable.
- **A thin aggregator** that fans out to per-domain servers when a single agent needs one connection.
- Each tool declares which `metadata.json` command/query it wraps — the same self-description discipline as domains.

### 17.4 How to build it

1. **Inventory** the public capabilities from `metadata.json` (commands/queries/events). These are the only things you may expose.
2. **Map**: command → tool; query → tool (or resource if read-only and cacheable); event → notification/subscription.
3. **Derive schemas from the `api/` DTOs** (strong typing → JSON Schema). Never hand-write schemas that drift from the API.
4. **Thin adapter**: validate → call `api/` → return structured content. Errors become MCP error results, not stack traces.
5. **Transport**: `stdio` for local/single-agent, `HTTP/SSE` for shared/remote. Pick one; don't expose both by default.
6. **Auth**: token-based if reachable beyond localhost; never trust the network.
7. **Test the contract**: every tool maps to a real exported command/query and round-trips (§11).

### 17.5 Keep it discoverable

Give the MCP server its own short `README.md` (what it exposes, transport, auth, how to run). An MCP client (a DSH agent or any other) should be able to connect by reading that file alone. With several domains, the MCP README is the map of which domain each tool belongs to.

---

## 18. Where the Tool Runs — Bare Metal for Infrastructure Managers

Containers are the default for application deployment: consistent across environments, easy to roll back, easy to isolate. Strongly prefer them for ordinary services.

But the rule inverts for a program whose job is to **run or manage containers and virtual machines** — an orchestrator, a hypervisor, a provisioning agent, a CI runner, a backup agent that must see host namespaces, a metrics collector that reads host cgroups.

**Such a tool runs on bare metal (a host you own), not inside another container or VM.**

Why:

1. **No nesting.** Docker-in-Docker, KVM-in-VM, and container-in-container are fragile, slow, and poorly supported. The deeper the nesting, the more layer-specific bugs you inherit.
2. **No isolation holes.** To *manage* other containers/VMs, a containerized tool typically needs `--privileged`, a mounted `/var/run/docker.sock` (or container-runtime socket), host PID/network/mount namespaces, or device access. Every one of those punches a hole through the very isolation the container was supposed to provide — you end up with a root-adjacent escape hatch dressed as a sandbox.
3. **Correct accounting and behaviour.** Nested layers distort CPU/memory/IO accounting and make host-level operations (mounts, netlink, cgroup reads, `stat`) behave inconsistently. A tool that manages hosts needs the host's real view.

**How to apply it:**

- Decide the substrate from the tool's job, not from habit. "Does this tool *operate* containers/VMs?" → yes ⇒ bare-metal run recipe; no ⇒ container (the default).
- The run recipe (§16) still travels with the package — but for an infrastructure manager it is a systemd unit / binary install / host script, not a `Dockerfile`.
- "Bare metal" is satisfied by a dedicated host VM *you control*; it just must not be a container, and must not be a nested hypervisor when the tool itself is the hypervisor.
- CI runners that spawn containers: run the runner on the host/VM. If a managed platform forces Docker-in-Docker, document the exact privileges and accept the loss of isolation — do not claim it is isolated.

**Not an exception to §16.** Self-contained and deployable still hold; only the *execution substrate* changes. The composition root may still be a repo with a compose file — but the infrastructure manager itself is lifted out of it.

---

## 19. Seed Data — It Must Run Before You Configure It

Any program that takes input to start — env vars, a config file, credentials, an initially-populated database — **ships a seed of that input**, so a fresh clone starts without crashing and without editing anything first.

Concretely:

- **Env-expecting programs** ship an `.env.example` (and, for dev, a working `.env`) with sane, non-secret defaults. The app must boot on them unchanged.
- **Config-file programs** ship `config.example.*` with valid defaults, and the run recipe points at it.
- **Database-backed programs** ship schema + seed rows (a `seed.sql` or fixtures) whenever the app assumes rows exist; an empty table that makes a startup query crash is a seed bug.
- **Credential-expecting programs** ship dev-only placeholders that are obviously not production secrets.

The **README must say so plainly**: "a seed `.env` is provided; the app boots as-is; copy/edit it with real values once you're in." A newcomer should understand, in one line, that seed values exist and are meant to be replaced.

Rules of thumb:

- First run is **clone → up → it works**. Never "read the config wall, then run".
- Seeds are **dev-only and safe**: no real secrets; production requires an explicit override.
- If `.env` is gitignored, ship `.env.example` and have the run recipe copy it to `.env`; never leave a fresh clone missing a file the program needs.
- The seed is part of the run-recipe contract (§16), tested by the same "does it start on a clean checkout?" check.

This is why `.env.example` is not optional decoration — it is the file that makes "easy to develop" true.

---

## 20. Scope, Surfaces & Documentation

**This doctrine governs the backend.** Its unit of concern is the strongly-isolated domain behind a clean API endpoint (HTTP/JSON, or streaming via SSE/WebSocket). The endpoint is the contract.

**The UI is a consumer, not a governed layer.** Frontend/UI — web, mobile, CLI, another agent — is *unconstrained*: any framework, any design, any device. It talks to the endpoint to fetch or stream data. Never let UI concerns leak into a domain (§2), and never let the doctrine dictate the UI.

**Artifacts are derived on demand.** The `metadata.json` map is the source of truth. Build readable artifacts on top of it — *only when the human asks*, never speculatively:

- **Human/LLM wiki** — a readable knowledge base generated from the metadata + docs (ask first).

The *runtime* surfaces (API, CLI, MCP) are a different matter — they are the app's own contracts, see §21.

**Documentation: one README.** The repo has ONE `README.md` — the front door: what it is, how to run it (including the seed, §19), how to run the fast test loop, and where the domains live. Do not scatter READMEs per package or per service. Package-level detail lives in `metadata.json` and the run recipe's comments.

**AGENTS.md — the agent's map (repo root).** Every project keeps a root `AGENTS.md` telling a freshly-arrived agent how the project is **structured, organized, and works — and where to find things**. It is the agent's front door (the README is the human's). Keep it a *map*, not a manual; link out rather than duplicate. It should cover, briefly:

- What the project is, its stack/framework, and therefore its domains root (§1).
- The **domain map**: which domains exist, what each owns, and their dependency graph.
- **Where things live**: domains root, `deploy/` composition root, tests, seed/env (§19), backlog, docs.
- **How to run it** (seed first), **runtime & ops notes** (default ports, required env vars, platform/hardware caveats, single-session limits, or locked/benchmarked configs that must not be reverted without re-measuring — put longer operational playbooks in an optional `RUNBOOK.md`), how to run the fast test loop, and that the big wall is CI (§11).
- **Keep `scripts/` for CLI/ops tools only.** If the repo ships a reference UI, interactive test harness, or demo client, place it under `clients/` or `demo/` rather than mixing frontend code into `scripts/`.
- The changing-code rules that matter: api-only boundaries (§2), append-only versioning (§3), metadata-first discoverability (§5), continue-vs-reconstruct (§15).
- Where the doctrine lives (the skill) and that it is loaded per task, never preached.

Trusted agent harnesses inject `AGENTS.md` into context automatically; even without that, it is the first file an agent should read. A stale `AGENTS.md` is a bug — update it whenever the structure changes.

**One product backlog.** The repo has ONE backlog file (`BACKLOG.md`, or `docs/backlog.md`) that records:

- **Hard goals** — non-negotiable outcomes.
- **Soft goals** — desirable, trade-offable outcomes.
- **Passing criteria** — how we know a goal is met (testable).
- **Domain map** — which domain owns which goal/capability.

The backlog is the planning single source of truth; no scattered TODO docs.

---

## 21. One Entrypoint, Three Surfaces (API · CLI · MCP)

An agentic-friendly app is **one app with several surfaces**, not three products. Whatever the framework calls its entrypoint (`app`, `main`, `cmd`, `cli`, `manage.py`), when it starts it should register *all* of:

1. **API** — the clean HTTP endpoint (JSON; streaming via SSE/WebSocket where needed). The primary machine surface.
2. **CLI** — every command/query as a subcommand, so a human or script can drive the app without a UI or an HTTP client.
3. **MCP** — the agent-operable adapter (§17), only when the human asks (see §17.1).

**One registry, three transports.** Commands and queries come from `metadata.json`. Each surface is a thin transport over the same `api/` layer — never re-implement the business action per surface. Validation, authorization, and error semantics are shared.

**CLI is first-class, not an afterthought:**

- Each command/query maps to a subcommand; `--help` is generated from the same schemas as the API/MCP.
- Scriptable: stable exit codes (0 success, non-zero failure), machine-readable output (`--json`) available.
- Reads the same config/seed (§19); no separate business logic.
- Auth/tenancy (if any) is the same as the API — a CLI does not get a bypass.

**Surface parity is the test.** A capability should be reachable on every surface where it makes sense. If a command exists on the CLI but not the API, or an MCP tool has no matching export, that asymmetry is a bug, not a feature. Document any deliberate N/A (e.g., a destructive admin operation that is CLI-only).

**Why it matters for agents.** The same registry lets an agent choose the cheapest surface: a shell `cli` for a quick query, the HTTP API for integration, MCP for tool-calling. The doctrine stays honest because all three are the same `api/`.

**Not every project is a service.** A library / package / git submodule (§22) has no process entrypoint — its surface is its public API. The three-surface rule applies to the *service* and *tool* forms.

---

## 22. Project Form — Service, Tool, or Library (Ask First)

Before designing anything, establish **what this project is**:

> **Ask the human: is this project meant to be hosted (a service), run on demand (a tool), or consumed by other code (a library / package / git submodule)?**

Never assume "service". The answer changes the *entry surface* — not the doctrine.

**The doctrine still applies, in full, to every form.** Domains, `metadata.json`, api-only boundaries, append-only versioning, contract tests, seed data for its own dev environment, and the rest of this document are unchanged. Only the *surface* differs:

| Form | What it exposes | How it is consumed |
|---|---|---|
| **Service** | HTTP API (+ CLI + MCP, §21) | deployed and called over the network |
| **Tool** | CLI (and optionally a small API) | invoked by a human or script, usually locally |
| **Library / package** | its **public API**: exported classes, functions, types, modules | imported in-process by another project; or vendored via a git submodule / package registry |

**For a library, the public API is the boundary.** Everything a consumer may touch must be exported, typed, and documented under `api/`; everything else stays private and may change. Version the public surface append-only (§3); contract tests pin the exported signatures. There is no process entrypoint, no HTTP route, and no MCP adapter *inside the library* — a consumer that needs one wraps it, or exposes it from its own `api/`.

**Distribution is part of the run recipe** (§16 generalized): how the package reaches its consumer — a registry, a pinned git submodule, or a vendored directory. That transport is a declared, versioned contract, and the consumer must be able to tell which version it got.

**Metadata still describes it.** For a library / package, `deployment.mode` is `embedded` (consumed in-process) rather than `local` or `network`.

---

## 23. Async & Background Work — Use the Framework, Do Not Hand-Roll

1. **Classify the work first.** "Async" is not one thing. Pick the shape before the tool:
   - **In-request concurrency** (I/O overlap inside a request: `asyncio`, `async/await`, `CompletableFuture`, goroutines) → use the language/runtime and the web framework's concurrency; no queue.
   - **Deferred background work** (respond now, work later) → a task-queue / worker framework (Celery, RQ, Dramatiq, BullMQ, Hangfire, Spring `@Async`/AMQP).
   - **Scheduled / periodic** → the framework's scheduler (Celery beat, Quartz, APScheduler, node-cron).
   - **Long-running batch** → a batch framework (Spring Batch, Airflow).
   - **Cross-domain propagation** → domain events (§2, §12) through a broker (RabbitMQ, Kafka) + outbox (§12.5).
2. **Never build the plumbing from zero.** Do NOT hand-roll a worker loop, broker client, retry/backoff, scheduler, or dead-letter handling. Use the ecosystem's standard, approved framework (Approved Catalog §6.3; research current APIs per §10). You write only business logic: the task handler. No raw `while True: consume()`, no custom retry state machines.
   - Python: Celery, RQ, Dramatiq, arq (broker: RabbitMQ or Redis); APScheduler for cron.
   - Java/Kotlin: Spring Batch (batch), Spring AMQP (RabbitMQ), Spring Kafka, Quartz (scheduling), `@Async` for simple in-process.
   - Node/TS: BullMQ (Redis), agenda, node-cron.
   - Go: asynq, NATS JetStream. .NET: Hangfire, MassTransit.
   - **These are examples, not a mandate:** the point is that a framework owns the loop, retries, scheduling, and dead-letter plumbing.
   - **RabbitMQ / Kafka are brokers, not worker frameworks.** The worker framework (Celery, Spring AMQP, BullMQ, …) is what you write handlers against; the broker is the infrastructure it runs on.
3. **Where the handler lives.** The handler is domain logic in the owning domain (the domain whose command/event it handles, e.g. `entities/` or a `jobs.py` beside `api/`), wired at its edge as infrastructure; the worker process is a deployment artifact (its own run recipe / start command in the package, §16), not a new bounded context. A handler calls its own domain logic and reaches other domains only through their `api/` (§2).
4. **Delivery semantics — assume at-least-once.** Most brokers deliver at least once; make handlers idempotent (dedupe on a business key, upsert where appropriate). Do not assume exactly-once. Retries with backoff and a dead-letter queue are framework features — configure them, do not code them.
5. **Transactions and the outbox.** Never dual-write the DB and the broker in one request; the framework does not make them atomic. Write an outbox row in the same DB transaction and let a relay/CDC publish it after commit (§12). A task that must happen after a commit is enqueued by the relay, not inside the request.
6. **Testing.** Unit-test the handler logic with the framework's eager/test mode (e.g. Celery `task_always_eager`, Spring test slices) — fast, local. Broker round-trips are integration tests, delegated to CI (§11). Never spin up RabbitMQ just to run the unit loop.
7. **Observability.** Configure structured logs/metrics/task ids from the framework; retry and dead-letter visibility must exist. If you find yourself hand-writing a retry loop or connection manager, that is the signal to switch to the framework (matches §14's "change the solution class").

---

## 24. Caching & Load Balancing — Use the Established Infrastructure

1. **A cache is a performance layer, never the source of truth.** The database is authoritative; a cache is a copy. Anything in Redis can vanish without losing data. Never store the only copy of business state in a cache (if the data is ephemeral by definition, say so).
2. **Redis is for cache / counters / ephemeral state** (per §12.3: PostgreSQL is the default engine). Use it for TTL caches, rate counters, sessions/locks where appropriate — not as a general database replacement. Justify anything else per domain.
3. **Cache-aside is the default pattern.** Read: cache → miss → DB → write cache with a TTL. Invalidate on write (delete the key) is the correctness path; TTL is only the safety net. Do not assume TTL-only freshness is fine for user-visible data.
4. **Cache keys are a contract.** Namespace by domain + schema version + identity: `<domain>:<entity>:<id>:v1`, including every dimension of the response (tenant, locale, …). Changing the cached shape requires a version bump so old readers are never served a stale shape.
5. **Cache data, not decisions.** Never cache secrets or per-user authorization results. Cache only what is safe to share across requests.
6. **Do not hand-roll a cache or a balancer.** Use the framework/library client (redis-py, ioredis, Spring Data Redis, …) for connection pooling and retries; use a reverse proxy (nginx, Envoy, Traefik) for TLS, routing, and balancing instead of writing your own.
7. **The proxy is infrastructure, not a domain.** Routing/TLS/timeouts live in the `deploy/` composition root (§16), configured per environment. The application stays stateless across instances (sessions/tokens externalized) so any replica can serve any request.
8. **Health, timeouts, retries are the proxy's job.** Declare readiness/liveness endpoints (§21 API) and let the proxy manage retries/backoff. Avoid sticky sessions unless unavoidable; if you must, make them explicit and documented.
9. **Testing.** Unit-test cache logic against a fake/in-memory cache; Redis/Nginx round-trips and failover are integration tests delegated to CI (§11).

---

## 25. Workflow Orchestration — Use an Engine When the Work Is a Process, Not a Task

1. **Ask first, and pick the shape.** A *task* (one unit of work) is a queue job (§23). A *workflow* is a multi-step process with dependencies, branching, waits or human approval. Do not install a workflow engine speculatively — ask the human whether the project has multi-step, scheduled, or long-running processes. If the work is a single background job, §23 is the right tool and a workflow engine is overkill.
2. **Use an established engine, never hand-roll the state machine.** A DAG runner / durable-execution engine owns ordering, retries, timers, run history, backfill, and resume. Never write your own `while` loop, cron runner, or step-tracking state machine.
   - **Data / scheduled pipelines → Apache Airflow, Prefect, Dagster** (DAGs, schedules, backfills, lineage).
   - **Durable business processes (waits, signals, human approval, long-lived state) → Temporal, Camunda/Zeebe, AWS Step Functions** (durable execution; a process survives restarts).
   - **Low-code integration / glue → n8n** (connectors, webhooks, simple automation). Use it for integration flows, not as the core business logic.
   - **Simple scheduled jobs →** the scheduler of the task framework (Celery beat, Quartz, APScheduler), per §23.
   - A workflow engine is not a replacement for a task queue: the engine orchestrates steps, each step may enqueue a task, and the queue runs the work.
3. **The orchestrator is infrastructure, not a domain.** Workflow definitions live in the deploy/orchestration layer (composition root §16 or its own `workflows/` package), not inside a domain. They call domains only through `api/` (HTTP/CLI/MCP §21) — never touch DB tables or another domain's internals (§2). Keep business rules in the domain; the workflow only expresses *when* and *in what order*.
4. **Workflow run state belongs to the engine.** The engine owns run history/checkpoints; the domain database owns business state. Do not duplicate run state into business tables. If a workflow step needs business facts, it asks via the domain api.
5. **Idempotent, at-least-once steps.** Engine retries can re-run a step; key on a business/run id and upsert. Do not assume exactly-once (§23). For DB writes, use the outbox pattern (§12.5) between the step and the domain.
6. **Secrets and access.** Credentials live in the engine's secret store/env, never in workflow definitions. Engine access to a domain is least-privilege — the same auth as any other client. A workflow edit is a privileged change: restrict who can publish, and version definitions.
7. **Testing.** Unit-test each step handler with the engine mocked/eager (fast, local); validate DAG definitions statically; full-run/retry tests go to CI (§11). Do not spin up Airflow/Temporal just to run unit tests.
8. **Observability.** Use the engine's run UI/history/alerting; do not build a custom dashboard. Ensure failed runs surface to a DLQ or alert path.
