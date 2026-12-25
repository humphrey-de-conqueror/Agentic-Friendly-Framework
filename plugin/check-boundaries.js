/**
 * `check-boundaries` — enforces the doctrine's #1 boundary rule by reading
 * actual source imports, not just metadata.
 *
 * Rule (§2): cross-domain communication MUST go through the target domain's
 * `api/` only. A domain that imports another domain's `entities/`,
 * `repositories/`, `infrastructure/`, or `main` is a violation.
 *
 * Pure Node (no DSH imports). Detects:
 *   - Python: `from <domain>.<internal> import …`, `import <domain>.<internal>`
 *   - TS/JS:  `from '<domain>/<internal>'`, `require('<domain>/<internal>')`,
 *             and relative paths that resolve into another domain's internals.
 *
 * Domain discovery matches `validate-domains`: a `domains/<name>/` tree first,
 * else any folder holding a `metadata.json`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '__pycache__', '.venv', 'venv', '.next', 'coverage', 'target',
])
const SOURCE_EXT = new Set(['.py', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])

// MCP servers are adapters (§17): they live on top of a domain's api/ and get
// the same rule — an adapter that imports a domain's internals is a violation.
const ADAPTER_DIR_NAMES = ['mcp', 'mcp-server', 'mcp_server']

export function checkBoundaries(root) {
  const domains = discoverDomains(root)
  const byName = new Map(domains.map((d) => [d.name, d.dir]))
  const names = new Set(byName.keys())

  const out = []
  out.push('check-boundaries report')
  out.push(`root: ${root}`)
  out.push(`domains: ${[...names].join(', ') || '(none)'}`)
  out.push('')

  const adapterDirs = ADAPTER_DIR_NAMES
    .map((n) => join(root, n))
    .filter((p) => existsSync(p) && statSync(p).isDirectory())

  if (domains.length === 0 && adapterDirs.length === 0) {
    out.push('No domain packages found; nothing to check.')
    return out.join('\n')
  }

  const violations = []

  for (const d of domains) {
    for (const file of collectSourceFiles(d.dir)) {
      for (const spec of extractImports(file)) {
        const v = classify({ spec, file, selfName: d.name, byName })
        if (v) violations.push({ domain: d.name, file: relPath(root, file), ...v })
      }
    }
  }

  // Adapters (MCP servers) may touch any domain's api/ but never its internals.
  for (const dir of adapterDirs) {
    const label = relPath(root, dir)
    for (const file of collectSourceFiles(dir)) {
      for (const spec of extractImports(file)) {
        const v = classify({ spec, file, selfName: null, byName })
        if (v) violations.push({ domain: `${label} (adapter)`, file: relPath(root, file), ...v })
      }
    }
  }

  if (adapterDirs.length > 0) {
    out.push(`adapters: ${adapterDirs.map((d) => relPath(root, d)).join(', ')}`)
    out.push('')
  }

  if (violations.length === 0) {
    out.push('PASS  no cross-domain internal imports')
  } else {
    for (const v of violations) {
      out.push(`FAIL  ${v.domain}  ${v.file}`)
      out.push(`  ✖ [boundary] ${v.detail}`)
    }
  }
  out.push('')
  out.push(`summary: ${domains.length} domain(s), ${adapterDirs.length} adapter(s), ${violations.length} boundary violation(s)`)
  return out.join('\n')
}

function classify({ spec, file, selfName, byName }) {
  if (!spec) return null

  // Relative path imports (./ ../) — resolve and check the target location.
  if (spec.startsWith('.')) {
    return insideOtherDomain(resolve(dirname(file), spec), selfName, byName)
  }

  // Bare module specifiers: `analytics.repositories…` / `analytics/api/…`.
  let segs = spec.split(/[./\\]+/).filter(Boolean)
  // Drop an orchestration/repo/package prefix:
  //   - services/<d>, domains/<d>, src/<d>, lib/<d>
  //   - src-layout packages: <project_pkg>.<domain>.<internal>
  if (segs.length >= 2 && byName.has(segs[1]) && (['services', 'domains', 'src', 'lib'].includes(segs[0]) || !byName.has(segs[0]))) {
    segs = segs.slice(1)
  }
  const first = segs[0]
  if (!first || !byName.has(first) || first === selfName) return null
  const next = segs[1]
  if (next === 'api') return null
  return {
    detail: `imports "${first}" (another domain) without going through its api/ — `
      + `reached "${first}/${next || '…'}"`,
  }
}

function insideOtherDomain(abs, selfName, byName) {
  for (const [name, dir] of byName) {
    if (name === selfName) continue
    if (abs === dir || abs.startsWith(dir + sep)) {
      const rel = abs === dir ? '' : abs.slice(dir.length + 1)
      const first = rel.split(/[\\/]/)[0]
      if (first !== 'api') {
        return { detail: `relative import reaches "${name}/${first || ''}" (internal of another domain)` }
      }
      return null
    }
  }
  return null
}

function collectSourceFiles(dir) {
  const out = []
  walk(dir, out)
  return out
}

function walk(dir, out) {
  if (!existsSync(dir)) return
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (EXCLUDED_DIRS.has(e.name)) continue
      walk(full, out)
    } else if (e.isFile() && SOURCE_EXT.has(extnameLower(e.name))) {
      out.push(full)
    }
  }
}

function extnameLower(name) {
  const i = name.lastIndexOf('.')
  return i === -1 ? '' : name.slice(i).toLowerCase()
}

function extractImports(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const specs = []
  if (file.endsWith('.py')) {
    const re = /^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import|import\s+([A-Za-z_][\w.]*(?:\s*,\s*[A-Za-z_][\w.]*)*))/gm
    let m
    while ((m = re.exec(text))) {
      if (m[1]) specs.push(m[1])
      else if (m[2]) for (const part of m[2].split(',')) specs.push(part.trim())
    }
  } else {
    const re = /(?:from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"])/g
    let m
    while ((m = re.exec(text))) {
      const spec = m[1] || m[2] || m[3]
      if (spec) specs.push(spec)
    }
  }
  return specs
}

function relPath(root, file) {
  if (file.startsWith(root + sep)) return file.slice(root.length + 1)
  return file
}

function discoverDomains(root) {
  const domainsDir = join(root, 'domains')
  if (existsSync(domainsDir) && statSync(domainsDir).isDirectory()) {
    return readdirSync(domainsDir)
      .map((name) => join(domainsDir, name))
      .filter((p) => statSync(p).isDirectory())
      .map((dir) => ({ name: domainName(dir), dir }))
  }
  const found = []
  walkForMetadata(root, found, 0)
  return found.map((dir) => ({ name: domainName(dir), dir }))
}

function domainName(dir) {
  const metaPath = join(dir, 'metadata.json')
  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
      if (typeof meta.name === 'string' && meta.name) return meta.name
    } catch {
      // fall through to the directory name
    }
  }
  return basename(dir)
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
