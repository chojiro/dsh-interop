import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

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
const dependencyRequire = createRequire(join(root, 'packages', 'workspace-sync', 'package.json'))
const schemaPackage = dependencyRequire.resolve('@deepseek-ai/schemastery/package.json')
const schemaDirectory = dirname(schemaPackage)
const cosmokitDirectory = dirname(dependencyRequire.resolve('@deepseek-ai/cosmokit/package.json', {
  paths: [schemaDirectory],
}))
mkdirSync(join(destination, 'dsh', 'schemastery', 'lib'), { recursive: true })
mkdirSync(join(destination, 'dsh', 'cosmokit', 'lib'), { recursive: true })
cpSync(join(schemaDirectory, 'LICENSE'), join(destination, 'dsh', 'schemastery', 'LICENSE'))
if (existsSync(join(schemaDirectory, 'CONDUCT.md'))) {
  cpSync(join(schemaDirectory, 'CONDUCT.md'), join(destination, 'dsh', 'schemastery', 'CONDUCT.md'))
}
cpSync(join(cosmokitDirectory, 'LICENSE'), join(destination, 'dsh', 'cosmokit', 'LICENSE'))
writeFileSync(join(destination, 'dsh', 'schemastery', 'lib', 'index.mjs'),
  readFileSync(join(schemaDirectory, 'lib', 'index.mjs'), 'utf8')
    .replaceAll('"@deepseek-ai/cosmokit"', '"../../cosmokit/lib/index.js"'))
cpSync(join(cosmokitDirectory, 'lib', 'index.js'), join(destination, 'dsh', 'cosmokit', 'lib', 'index.js'))
const launcher = readFileSync(join(root, 'packages', 'history-core', 'index.js'), 'utf8')
  .replaceAll("'@agent-interop/core'", "'../core/index.js'")
writeFileSync(join(destination, 'history-core', 'index.js'), launcher)
if (!existsSync(join(destination, 'history-core', 'src', 'history.mjs'))) {
  throw new Error('The bundled history worker is missing')
}
console.log('Built the dependency-free workspace-history runtime bundle.')
