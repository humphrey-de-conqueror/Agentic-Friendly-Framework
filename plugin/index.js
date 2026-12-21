/**
 * Host half of the Agentic-Friendly Framework bundle.
 *
 * Registers:
 *   1. `software-dev-expert` — the consolidated doctrine as a runtime skill.
 *   2. `render-diagram` — a deterministic text-to-diagram renderer (Graphviz
 *      DOT, PlantUML, Mermaid) so an agent never burns an image model on a
 *      class / sequence / dependency diagram.
 *
 * The doctrine body is the repo-root `doctrine.md` (single canonical copy).
 * Local directory installs link the checkout and Node realpaths the module URL,
 * so `../doctrine.md` resolves to the repo root.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { validateDomains } from './validate-domains.js'
import { checkBoundaries } from './check-boundaries.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DEFAULT_PLANTUML_JAR = join(homedir(), '.local', 'share', 'agentic-friendly', 'plantuml.jar')

export const inject = ['skills', 'tools', 'workingDirectory']

// Single canonical doctrine: the repo-root `doctrine.md`. Node realpaths the
// module URL for linked installs, so `resolve(__dirname, '..')` is the repo root.
// Fall back to a bundled copy only for a future packed distribution.
function resolveDoctrine() {
  const root = resolve(__dirname, '..', 'doctrine.md')
  const bundled = join(__dirname, 'doctrine.md')
  return existsSync(root) ? root : bundled
}

export function apply(ctx) {
  const content = readFileSync(resolveDoctrine(), 'utf8')

  ctx.skills.register({
    name: 'software-dev-expert',
    description:
      'Software-development architecture doctrine: DDD-by-domain, metadata-driven discoverability, project form (ask first: service vs tool vs library — a library exposes its public API, not HTTP/CLI/MCP), framework-aware source root (domains under src/<pkg>/ for uv, etc.), boundary and versioning rules, backend-first/UI-agnostic scope, one entrypoint exposing API + CLI + MCP from one registry, deployment packaging (containers by default; bare metal for anything that manages containers/VMs; seed data so it boots on a fresh clone), on-demand wiki, one README + one product backlog + a root AGENTS.md map for agents, toolchain policy, async and background work (use a worker/queue framework — Celery, RQ, BullMQ, Spring Batch, Spring AMQP; RabbitMQ/Kafka are brokers, never hand-roll the loop; workflow orchestration via an established engine — Airflow/Prefect/Dagster for data pipelines, Temporal/Camunda/Step Functions for durable processes, n8n for glue — orchestrator is infrastructure over api/, ask first), caching and load balancing (Redis as a cache layer with versioned keys, cache-aside, DB is source of truth; nginx/Envoy/Traefik in the composition root, app stateless), fast-local/CI testing, and persistence strategy for agentic + human-friendly systems.',
    whenToUse:
      'Use when designing, building, reviewing, or refactoring software the agentic-friendly way: domain boundaries, project form (service vs tool vs library/package — ask first; libraries expose a public API of classes/functions/types, possibly distributed as a registry package or git submodule), framework-aware layout (domains under the framework source root), function versioning, metadata/discoverability, backend vs UI scope (UI is a consumer), one entrypoint registering API+CLI+MCP, deployment/packaging (incl. bare metal for infrastructure managers and seed data for a zero-config first run), documentation (one README + one backlog + a root AGENTS.md project map for agent onboarding) and on-demand wiki/MCP, toolchain selection, async and background work (deferred tasks, scheduled/cron, batch, event propagation — use the ecosystem framework, never hand-roll the worker loop/retries/DLQ), third-party integration, fast-local test loop vs CI, adopting an existing project (continue vs reconstruct — reconstruct preserves only functionality/features, not structure), persistence, caching/load balancing (Redis cache-aside + versioned keys, reverse proxy as infrastructure, never hand-rolled; DB is source of truth), workflow orchestration (ask first; DAG/durable-execution engine for multi-step processes, n8n for glue; orchestrator is infrastructure over api/), or failure-escalation decisions.',
    source: 'bundled',
    content,
  })

  ctx.tools.register(defineTool({
    name: 'render-diagram',
    description:
      'Render a software diagram from text to an SVG or PNG file in the workspace and return its saved path. '
      + 'Supports Graphviz DOT (dependency/architecture graphs), PlantUML (UML class, sequence, use-case, '
      + 'activity, component), and Mermaid (sequence, class, flowchart, state, ER). Deterministic and cheap — '
      + 'prefer this over generating a diagram image with an image model.',
    parameters: {
      source: {
        type: 'string',
        required: true,
        description:
          'The diagram source text: DOT graph syntax, PlantUML between @startuml and @enduml, or Mermaid syntax.',
      },
      type: {
        type: 'string',
        enum: ['dot', 'plantuml', 'mermaid'],
        description: 'Diagram language. Default dot.',
      },
      format: {
        type: 'string',
        enum: ['svg', 'png'],
        description: 'Output format. Default svg (vector; recommended).',
      },
      filename: {
        type: 'string',
        description: 'Output base name without extension. Default is a timestamped name; the file is written under <workspace>/diagrams/.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args, exec) {
      const type = args.type ?? 'dot'
      const format = args.format ?? 'svg'
      const cwd = exec.agent === undefined
        ? process.cwd()
        : await ctx.workingDirectory.ensure(exec.agent, exec.signal)
      const base = safeBase(args.filename) ?? `diagram-${Date.now()}`
      const outDir = join(cwd, 'diagrams')
      mkdirSync(outDir, { recursive: true })
      const outFile = renderDiagram(type, format, args.source, base, outDir)
      const bytes = statSync(outFile).size
      return `Rendered ${type} diagram → ${outFile} (${bytes} bytes, ${format}).`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'validate-domains',
    description:
      'Validate a project against the agentic-friendly doctrine. Verifies every domain package has a valid '
      + 'metadata.json (name, version, deployment.mode, exports, dependencies), the standard directory shape '
      + '(api/ required; entities, repositories, infrastructure, tests recommended), and that declared '
      + 'cross-domain dependencies resolve to real domains. Returns a pass/warn/fail report.',
    parameters: {
      path: {
        type: 'string',
        description: 'Project root directory to scan. Default: the workspace working directory.',
      },
      fix: {
        type: 'boolean',
        description:
          'If true, unfold a legacy `app/` wrapper into the canonical domain-root layout '
          + '(moves app/{api,entities,...} -> ./, rewrites `from app.` imports) before validating.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args, exec) {
      const cwd = exec.agent === undefined
        ? process.cwd()
        : await ctx.workingDirectory.ensure(exec.agent, exec.signal)
      const root = args.path && String(args.path).trim() ? resolve(args.path) : cwd
      return validateDomains(root, { fix: args.fix === true })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'check-boundaries',
    description:
      'Enforce the doctrine boundary rule by reading ACTUAL source imports (not just metadata): cross-domain '
      + 'communication must go through the target domain\'s api/ only. Fails if a domain imports another '
      + 'domain\'s entities/, repositories/, infrastructure/, or main. Python + TS/JS; returns violations.',
    parameters: {
      path: {
        type: 'string',
        description: 'Project root directory to scan. Default: the workspace working directory.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args, exec) {
      const cwd = exec.agent === undefined
        ? process.cwd()
        : await ctx.workingDirectory.ensure(exec.agent, exec.signal)
      const root = args.path && String(args.path).trim() ? resolve(args.path) : cwd
      return checkBoundaries(root)
    },
  }))
}

function renderDiagram(type, format, source, base, outDir) {
  switch (type) {
    case 'dot': return renderDot(format, source, base, outDir)
    case 'plantuml': return renderPlantuml(format, source, base, outDir)
    case 'mermaid': return renderMermaid(format, source, base, outDir)
    default: throw new Error(`unsupported diagram type "${type}"`)
  }
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000 })
  if (r.error) throw new Error(`${cmd} not found or failed to start: ${r.error.message}`)
  if (r.status !== 0) throw new Error(`${cmd} failed (exit ${r.status}): ${(r.stderr || r.stdout || '').trim()}`)
  return r
}

function renderDot(format, source, base, outDir) {
  const src = join(outDir, `${base}.dot`)
  const out = join(outDir, `${base}.${format}`)
  writeFileSync(src, source)
  run('dot', [`-T${format}`, '-o', out, src])
  return out
}

function renderPlantuml(format, source, base, outDir) {
  const jar = process.env.PLANTUML_JAR || (existsSync(DEFAULT_PLANTUML_JAR) ? DEFAULT_PLANTUML_JAR : null)
  const src = join(outDir, `${base}.puml`)
  writeFileSync(src, source)
  try {
    if (jar) {
      run('java', ['-Djava.awt.headless=true', '-jar', jar, `-t${format}`, '-o', outDir, src])
    } else {
      run('plantuml', [`-t${format}`, '-o', outDir, src])
    }
  } catch (err) {
    throw new Error(
      `PlantUML render failed (${err.message}). Install PlantUML with: `
      + 'curl -L -o ~/.local/share/agentic-friendly/plantuml.jar https://github.com/plantuml/plantuml/releases/latest/download/plantuml.jar',
    )
  }
  const out = join(outDir, `${base}.${format}`)
  if (!existsSync(out)) throw new Error(`plantuml produced no output at ${out}`)
  return out
}

function renderMermaid(format, source, base, outDir) {
  const src = join(outDir, `${base}.mmd`)
  const out = join(outDir, `${base}.${format}`)
  writeFileSync(src, source)
  try {
    run('mmdc', ['-i', src, '-o', out])
  } catch (err) {
    throw new Error(
      `Mermaid render failed (${err.message}). Install Mermaid CLI with: npm install -g @mermaid-js/mermaid-cli`,
    )
  }
  return out
}

function safeBase(value) {
  if (typeof value !== 'string' || value === '') return null
  const cleaned = value.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned === '' ? null : cleaned
}
