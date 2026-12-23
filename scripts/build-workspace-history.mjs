import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const destination = join(root, 'packages', 'workspace-history', 'vendor')
rmSync(destination, { recursive: true, force: true })
mkdirSync(join(destination, 'core'), { recursive: true })
mkdirSync(join(destination, 'history-core', 'src'), { recursive: true })
for (const name of ['index.js', 'config.js', 'errors.js', 'catalog.js', 'locations.js', 'dsh-settings.js', 'workspaces.js']) {
  cpSync(join(root, 'packages', 'core', name), join(destination, 'core', name))
}
for (const name of ['LICENSE', 'README.md']) cpSync(join(root, 'packages', 'core', name), join(destination, 'core', name))
for (const name of ['LICENSE', 'README.md']) cpSync(join(root, 'packages', 'history-core', name), join(destination, 'history-core', name))
for (const entry of readdirSync(join(root, 'packages', 'history-core', 'src'))) {
  if (!entry.endsWith('.mjs')) continue
  const source = readFileSync(join(root, 'packages', 'history-core', 'src', entry), 'utf8')
    .replaceAll("'@agent-interop/core'", "'../../core/index.js'")
  writeFileSync(join(destination, 'history-core', 'src', entry), source)
}
const launcher = readFileSync(join(root, 'packages', 'history-core', 'index.js'), 'utf8')
  .replaceAll("'@agent-interop/core'", "'../core/index.js'")
writeFileSync(join(destination, 'history-core', 'index.js'), launcher)
if (!existsSync(join(destination, 'history-core', 'src', 'history.mjs'))) {
  throw new Error('The bundled history worker is missing')
}
console.log('Built the dependency-free workspace-history runtime bundle.')
