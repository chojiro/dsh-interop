import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const packages = join(root, 'packages')
const manifests = new Map()
for (const directory of readdirSync(packages, { withFileTypes: true })) {
  if (!directory.isDirectory()) continue
  const path = join(packages, directory.name, 'package.json')
  manifests.set(directory.name, JSON.parse(readFileSync(path, 'utf8')))
}
const problems = []
for (const [directory, manifest] of manifests) {
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      if (spec.includes('workspace:') || spec.startsWith('file:') || spec.startsWith('link:')) {
        problems.push(`${directory}: ${name} uses a local-only specifier (${spec})`)
      }
      if (name.startsWith('@agent-interop/')) {
        const dependency = manifests.get(name.slice('@agent-interop/'.length))
        if (!dependency) problems.push(`${directory}: ${name} is not in this workspace`)
        else if (!/^\d+\.\d+\.\d+$/.test(spec) || spec !== dependency.version) {
          problems.push(`${directory}: ${name} must pin the exact released ${dependency.version}, not ${spec}`)
        }
      }
    }
  }
  if (directory !== 'workspace-history' && directory !== 'workspace-sync' && manifest.dsh?.bundle) {
    problems.push(`${directory}: a shared library or standalone tool declares a DSH bundle`)
  }
  if (directory === 'workspace-history' && Object.keys(manifest.dependencies ?? {}).some(name => name.startsWith('@agent-interop/') || name === '@deepseek-ai/schemastery')) {
    problems.push('workspace-history: the installed bundle must carry its history runtime without registry dependencies')
  }
}
if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
} else {
  console.log(`Checked ${manifests.size} package manifests: all AgentInterop dependencies are exact releases.`)
}
