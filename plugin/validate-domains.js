/**
 * `validate-domains` — checks a project against the agentic-friendly doctrine.
 *
 * Pure Node (no DSH imports) so it is unit-testable on its own. Validates:
 *   1. Every domain package has a valid `metadata.json`.
 *   2. Required metadata fields: name, version, deployment.mode
 *      (local = local process, network = networked service, embedded = library/package
 *      imported in-process; §22),
 *      exports ({ commands, queries, events }), dependencies (optional).
 *   3. Standard directory shape at the domain ROOT: `api/` required (the only
 *      cross-boundary surface); `entities/`, `repositories/`, `infrastructure/`,
 *      `tests/` recommended. No `app/` wrapper.
 *   4. Declared cross-domain dependencies resolve to real domains.
 *
 * Pass `{ fix: true }` to unfold a legacy `app/` wrapper into the canonical
 * root layout (moves app/{api,entities,...} -> ./, rewrites `from app.` imports).
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { basename, join } from 'node:path'

const DEPLOYMENT_MODES = ['local', 'network', 'embedded']
const REQUIRED_DIRS = ['api']
const RECOMMENDED_DIRS = ['tests']
const OPTIONAL_DIRS = ['entities', 'repositories', 'infrastructure']
const SHAPE_DIRS = [...REQUIRED_DIRS, ...OPTIONAL_DIRS, ...RECOMMENDED_DIRS]
const FIX_MOVE = ['api', 'entities', 'repositories', 'infrastructure', 'tests', 'main.py', 'conftest.py', 'metadata.json']
const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '__pycache__', '.venv', 'venv'])

export function validateDomains(root, opts = {}) {
  const fixActions = []
  const domainDirs = discoverDomains(root)

  if (opts.fix) {
    for (const dir of domainDirs) {
      const actions = fixAppWrapper(dir)
      for (const a of actions) fixActions.push(`${basename(dir)}: ${a}`)
    }
  }

  const out = []
  out.push('validate-domains report')
  out.push(`root: ${root}`)
  out.push(`domains found: ${domainDirs.length}`)
  if (fixActions.length > 0) {
    out.push('')
    out.push('fix actions:')
    for (const a of fixActions) out.push(`  · ${a}`)
  }
  out.push('')

  if (domainDirs.length === 0) {
    out.push(
      'No domain packages found. Expected a `domains/<name>/` tree (each with a `metadata.json`), '
      + 'or `metadata.json` files under the project root.',
    )
    return out.join('\n')
  }

  const results = []
  const knownNames = new Set()

  // First pass: parse + validate each domain's metadata and shape.
  for (const dir of domainDirs) {
    const res = { dir, metaName: null, issues: [], deps: [] }
    const metaPath = join(dir, 'metadata.json')
    let meta = null

    if (!existsSync(metaPath)) {
      res.issues.push({ level: 'error', msg: 'missing metadata.json' })
    } else {
      try {
        meta = JSON.parse(readFileSync(metaPath, 'utf8'))
      } catch (err) {
        res.issues.push({ level: 'error', msg: `metadata.json is not valid JSON (${err.message})` })
      }
    }

    if (meta) {
      validateMetadata(meta, res)
      if (res.metaName) knownNames.add(res.metaName)
      if (meta.dependencies !== undefined) res.deps = extractDependencyNames(meta.dependencies)
    }

    validateShape(dir, res)

    results.push(res)
  }

  // Second pass: every declared dependency must resolve to a discovered domain.
  for (const res of results) {
    for (const dep of res.deps) {
      if (!knownNames.has(dep)) {
        res.issues.push({ level: 'error', msg: `dependency "${dep}" is not declared by any discovered domain` })
      }
    }
  }

  let errors = 0
  let warns = 0
  for (const res of results) {
    const label = res.metaName ?? basename(res.dir)
    const errs = res.issues.filter((i) => i.level === 'error')
    const wrns = res.issues.filter((i) => i.level === 'warn')
    errors += errs.length
    warns += wrns.length

    if (errs.length === 0 && wrns.length === 0) {
      out.push(`PASS  ${label}`)
    } else if (errs.length === 0) {
      out.push(`WARN  ${label}  (${wrns.length} warning(s))`)
      for (const i of res.issues) {
        out.push(`  ⚠ [warn] ${i.msg}`)
      }
    } else {
      out.push(`FAIL  ${label}  (${errs.length} error(s), ${wrns.length} warning(s))`)
      for (const i of res.issues) {
        out.push(`  ${i.level === 'error' ? '✖' : '⚠'} [${i.level}] ${i.msg}`)
      }
    }
    out.push('')
  }

  out.push(`summary: ${results.length} domain(s), ${errors} error(s), ${warns} warning(s)`)
  return out.join('\n')
}

function validateMetadata(meta, res) {
  const dirName = basename(res.dir)

  if (typeof meta.name !== 'string' || meta.name === '') {
    res.issues.push({ level: 'error', msg: 'metadata.json: "name" is required and must be a non-empty string' })
  } else {
    res.metaName = meta.name
    if (meta.name !== dirName) {
      res.issues.push({ level: 'warn', msg: `metadata.name "${meta.name}" does not match directory name "${dirName}"` })
    }
  }

  if (typeof meta.version !== 'string' || meta.version === '') {
    res.issues.push({ level: 'error', msg: 'metadata.json: "version" is required and must be a non-empty string' })
  }

  const mode = meta.deployment === undefined || meta.deployment === null ? undefined : meta.deployment.mode
  if (mode === undefined) {
    res.issues.push({ level: 'error', msg: 'metadata.json: "deployment.mode" is required' })
  } else if (!DEPLOYMENT_MODES.includes(mode)) {
    res.issues.push({ level: 'error', msg: `metadata.json: deployment.mode "${mode}" is not one of ${DEPLOYMENT_MODES.join(', ')}` })
  }

  if (meta.exports === undefined) {
    res.issues.push({ level: 'error', msg: 'metadata.json: "exports" is required' })
  } else if (typeof meta.exports !== 'object' || meta.exports === null || Array.isArray(meta.exports)) {
    res.issues.push({ level: 'error', msg: 'metadata.json: "exports" must be an object ({ commands, queries, events })' })
  } else {
    for (const key of ['commands', 'queries', 'events']) {
      const value = meta.exports[key]
      if (value !== undefined && !Array.isArray(value)) {
        res.issues.push({ level: 'error', msg: `metadata.json: exports.${key} must be an array of strings` })
      }
    }
  }
}

function validateShape(dir, res) {
  for (const d of SHAPE_DIRS) {
    const p = join(dir, d)
    const legacy = join(dir, 'app', d)
    if (d === 'api') {
      if (!existsSync(p)) {
        if (existsSync(legacy)) {
          res.issues.push({
            level: 'error',
            msg: 'missing api/ at the domain root — found app/api/ instead. Canonical layout is '
              + '`<domain>/{api,entities,repositories,infrastructure,tests}/` with NO app/ wrapper. '
              + 'Re-run with --fix to unfold it.',
          })
        } else {
          res.issues.push({
            level: 'error',
            msg: 'missing required api/ at the domain root (the only cross-boundary surface). '
              + 'Canonical layout: `<domain>/{api,entities,repositories,infrastructure,tests}/metadata.json` '
              + '— no app/ wrapper.',
          })
        }
      }
    } else if (!existsSync(p)) {
      if (existsSync(legacy)) {
        res.issues.push({ level: 'warn', msg: `missing ${d}/ at the domain root — found app/${d}/ instead (run --fix to unfold)` })
      } else if (RECOMMENDED_DIRS.includes(d)) {
        res.issues.push({ level: 'warn', msg: `missing recommended ${d}/ directory` })
      }
    }
  }
}

function extractDependencyNames(deps) {
  const names = []
  if (Array.isArray(deps)) {
    for (const d of deps) {
      if (typeof d === 'string') names.push(d)
      else if (d && typeof d === 'object' && typeof d.domain === 'string') names.push(d.domain)
    }
  } else if (deps && typeof deps === 'object') {
    names.push(...Object.keys(deps))
  }
  return names
}

/**
 * Unfold a legacy `app/` wrapper into the canonical root layout.
 * Moves any of FIX_MOVE found under `<dir>/app/` up to `<dir>/`, rewrites
 * `from app.` / `import app.` prefixes, and removes the now-empty app/ dir.
 * Returns a list of human-readable actions.
 */
function fixAppWrapper(dir) {
  const appDir = join(dir, 'app')
  const actions = []
  if (!existsSync(appDir) || !statSync(appDir).isDirectory()) return actions

  for (const name of FIX_MOVE) {
    const src = join(appDir, name)
    const dst = join(dir, name)
    if (!existsSync(src)) continue
    if (existsSync(dst)) {
      actions.push(`skip app/${name} (already present at root)`)
      continue
    }
    renameSync(src, dst)
    actions.push(`moved app/${name} -> ${name}`)
  }

  const rewritten = rewriteAppImports(dir)
  if (rewritten > 0) actions.push(`rewrote ${rewritten} "from app." import(s)`)

  const left = existsSync(appDir) ? readdirSync(appDir) : []
  if (left.length === 0) {
    rmSync(appDir, { recursive: true, force: true })
    actions.push('removed empty app/')
  } else {
    actions.push(`left non-standard entries under app/: ${left.join(', ')}`)
  }
  return actions
}

function rewriteAppImports(dir) {
  let count = 0
  walkFiles(dir, (file) => {
    if (!file.endsWith('.py')) return
    const text = readFileSync(file, 'utf8')
    const next = text.replace(/\b(from|import)\s+app\./g, '$1 ')
    if (next !== text) {
      writeFileSync(file, next)
      count += 1
    }
  })
  return count
}

function walkFiles(dir, visit) {
  if (!existsSync(dir)) return
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (EXCLUDED_DIRS.has(e.name)) continue
      walkFiles(join(dir, e.name), visit)
    } else if (e.isFile()) {
      visit(join(dir, e.name))
    }
  }
}

function discoverDomains(root) {
  const domainsDir = join(root, 'domains')
  if (existsSync(domainsDir) && statSync(domainsDir).isDirectory()) {
    return readdirSync(domainsDir)
      .map((name) => join(domainsDir, name))
      .filter((p) => statSync(p).isDirectory())
  }
  const found = []
  walkForMetadata(root, found, 0)
  return found
}

function walkForMetadata(dir, out, depth) {
  if (depth > 4 || !existsSync(dir)) return
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    if (!e.isDirectory() || EXCLUDED_DIRS.has(e.name)) continue
    const full = join(dir, e.name)
    if (existsSync(join(full, 'metadata.json'))) {
      out.push(full)
    } else {
      walkForMetadata(full, out, depth + 1)
    }
  }
}
