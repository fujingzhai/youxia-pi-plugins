import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO = 'https://github.com/fujingzhai/youxia-pi-plugins'
// Pi 自己提供的包：只能写进 peerDependencies 且范围为 "*"，不能打进 dependencies。
const HOST = ['@earendil-works/pi-ai', '@earendil-works/pi-agent-core', '@earendil-works/pi-coding-agent', '@earendil-works/pi-tui', 'typebox']
const read = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
const rootReadme = read(join(root, 'README.md'))

// 只检查已纳入 Git 的独立包；本地未提交的原型不是公开插件。
const tracked = spawnSync('git', ['ls-files', '--', 'pi-*/package.json'], { cwd: root, encoding: 'utf8' })
assert.equal(tracked.status, 0, tracked.stderr || '无法读取 Git 插件清单')
const plugins = tracked.stdout.trim().split(/\r?\n/)
  .filter(path => /^pi-[^/]+\/package\.json$/.test(path))
  .map(path => path.split('/')[0]).sort()
assert(plugins.length > 0, '没有发现已纳入 Git 的插件')

assert(process.env.npm_execpath, '请通过 npm run check 执行')
function run(args, cwd = root, env = process.env) {
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) {
    process.stdout.write(result.stdout ?? '')
    process.stderr.write(result.stderr ?? '')
    throw new Error(`命令失败：node ${args.join(' ')}`)
  }
  return result.stdout
}

// 测试加载全局安装的 Pi。用 npm 的 JS 入口求目录，Windows 上也不依赖 shell。
const piRoot = process.env.PI_AGENT_ROOT ||
  join(run([process.env.npm_execpath, 'root', '-g']).trim(), '@earendil-works/pi-coding-agent')
assert(existsSync(join(piRoot, 'package.json')), `找不到 Pi：${piRoot}（先 npm install -g @earendil-works/pi-coding-agent）`)
const piVersion = JSON.parse(read(join(piRoot, 'package.json'))).version

for (const name of plugins) {
  const directory = join(root, name)
  const manifest = JSON.parse(read(join(directory, 'package.json')))
  assert.equal(manifest.name, name, `${name}: 包名须与目录同名`)
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/)
  assert.notEqual(manifest.private, true, `${name}: 独立插件不可标记为 private`)
  assert.equal(manifest.license, 'MIT', `${name}: 许可须为 MIT`)
  assert(existsSync(join(directory, 'LICENSE')), `${name}: 缺少 LICENSE`)
  assert(manifest.keywords?.includes('pi-package'), `${name}: 缺少 pi-package 关键词（pi.dev 插件库据此收录）`)
  assert.equal(manifest.repository?.url, `git+${REPO}.git`)
  assert.equal(manifest.repository?.directory, name, `${name}: repository.directory 须为 ${name}`)
  if (manifest.scripts?.build) {
    for (const task of ['build', 'typecheck', 'test:unit']) {
      if (manifest.scripts[task]) process.stdout.write(run([process.env.npm_execpath, 'run', task], directory))
    }
  }
  const extensions = manifest.pi?.extensions
  assert(Array.isArray(extensions) && extensions.length > 0, `${name}: 缺少 pi.extensions`)
  for (const entry of extensions) assert(existsSync(join(directory, entry)), `${name}: 入口 ${entry} 不存在`)
  for (const host of HOST) {
    assert(!manifest.dependencies?.[host], `${name}: ${host} 由 Pi 提供，不能写进 dependencies`)
    if (manifest.peerDependencies?.[host] !== undefined) assert.equal(manifest.peerDependencies[host], '*', `${name}: ${host} 的 peer 范围须为 "*"`)
  }

  const readme = read(join(directory, 'README.md'))
  const install = `pi install npm:${name}`
  for (const [where, text] of [['插件说明', readme], ['首页', rootReadme]]) {
    assert(text.includes(install), `${name}: ${where}缺少 ${install}`)
    assert(!text.includes(`git:github.com/fujingzhai/${name}`), `${name}: ${where}仍有旧仓库的 git 安装地址`)
  }
  for (const marker of ['### 检查更新', `pi update npm:${name}`, 'pi update --extensions', '固定版本']) {
    assert(readme.includes(marker), `${name}: 更新说明缺少 ${marker}`)
  }
  const row = rootReadme.match(new RegExp(`^\\| \\[${name}\\]\\(${name}\\) \\| ([^ |]+) \\|`, 'm'))
  assert(row && row[1] === manifest.version, `${name}: 首页版本表写的是 ${row?.[1] ?? '（缺）'}，包版本是 ${manifest.version}`)
  assert(rootReadme.includes(`npm:${name}@${manifest.version}`), `${name}: 首页的固定版本安装串未与版本同步`)

  // Pi 更新插件后读包根目录的 CHANGELOG.md，按 `## [版本]` 匹配 package.json 的 version。
  const changelog = read(join(directory, 'CHANGELOG.md'))
  assert(changelog.includes(`## [${manifest.version}]`), `${name}: CHANGELOG.md 缺少 ## [${manifest.version}]`)

  assert(existsSync(join(directory, 'test.mjs')), `${name}: 缺少 test.mjs`)
  process.stdout.write(run(['test.mjs'], directory, { ...process.env, PI_AGENT_ROOT: piRoot }))

  const packResult = JSON.parse(run([process.env.npm_execpath, 'pack', '--dry-run', '--json', '--ignore-scripts'], directory))
  const packed = Array.isArray(packResult) ? packResult[0] : packResult[name]
  const packedPaths = new Set(packed.files.map(file => file.path))
  for (const required of ['package.json', 'README.md', 'LICENSE', 'CHANGELOG.md', ...extensions]) {
    assert(packedPaths.has(required.replace(/^\.\//, '')), `${name}: 打包缺少 ${required}`)
  }
  if (name === 'pi-subscription-qoder') assert(packedPaths.has('dist/provider.js'), '缺少 Pi Roam 使用的入口')
  for (const file of packed.files) {
    assert(!/(^|\/)(?:node_modules|\.git|\.env)(?:\/|$)|(^|\/)test\.mjs$/.test(file.path), `${name}: 包含不应分发的文件 ${file.path}`)
    const content = read(join(directory, file.path))
    assert(!/\/Users\/|\/home\/[a-z][\w-]*\/|[A-Z]:\\Users\\/.test(content), `${name}/${file.path}: 含本机绝对路径`)
  }
  console.log(`✓ ${name}@${manifest.version}: 清单、文档、测试、打包通过`)
}
console.log(`\n${plugins.length} 个独立插件全部通过（Pi ${piVersion}）。`)
