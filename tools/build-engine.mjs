import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, copyFileSync} from 'node:fs';
import {dirname, join, delimiter} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const checkout = join(root,'upstream','patrician3-reimpl');
const revision = '21aecded407754423316ea0a4b94d34d9ed0e20c';
function run(command,args,options={}) {
  const result = spawnSync(command,args,{cwd:root,stdio:'inherit',...options});
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout?.trim();
}
if (!existsSync(checkout)) {
  mkdirSync(dirname(checkout),{recursive:true});
  run('git',['init',checkout]);
}
const head = spawnSync('git',['rev-parse','HEAD'],{cwd:checkout,encoding:'utf8'});
if (head.status !== 0) {
  run('git',['fetch','--depth=1','https://github.com/dockiay/patrician3-reimpl.git',revision],{cwd:checkout});
  run('git',['-c','core.autocrlf=false','checkout','--detach','FETCH_HEAD'],{cwd:checkout});
} else if (head.stdout.trim() !== revision) {
  throw new Error('Проверьте ревизию в upstream/patrician3-reimpl. Нужна ' + revision);
}
const uiPatch = join(root,'engine','game-ui.patch');
if (spawnSync('git',['apply','--reverse','--check',uiPatch],{cwd:checkout}).status !== 0)
  run('git',['apply',uiPatch],{cwd:checkout});
const labels = join(root,'engine','labels.rs');
const engineLabels = join(checkout,'reimpl','p3-mvp','src','ui_rt','labels.rs');
if (!existsSync(engineLabels) || !readFileSync(engineLabels).equals(readFileSync(labels)))
  copyFileSync(labels,engineLabels);
const env = {...process.env, RUST_MIN_STACK:'268435456', RUSTC_BOOTSTRAP:'1',
  RUSTFLAGS:'-C panic=unwind -C target-feature=+exception-handling,+simd128 -C link-arg=-zstack-size=16777216'};
const localCargo = join(root,'.build','cargo');
if (existsSync(join(localCargo,'bin'))) {
  env.CARGO_HOME = localCargo;
  env.RUSTUP_HOME = join(root,'.build','rustup');
  env.PATH = join(localCargo,'bin') + delimiter + process.env.PATH;
}
const options = {cwd:join(checkout,'reimpl'),env};
const version = process.platform === 'win32' ? '1.97.0-x86_64-pc-windows-gnu' : '1.97.0';
const components = spawnSync('rustup',['component','list','--installed','--toolchain',version],{...options,encoding:'utf8'});
if (!components.stdout?.includes('rust-src') || !components.stdout.includes('rust-std-wasm32-unknown-unknown'))
  run('rustup',['toolchain','install',version,'--profile','minimal','--component','rust-src','--target','wasm32-unknown-unknown'],options);
run('cargo',['+'+version,'build','--locked','-p','p3-web','--release','-Zbuild-std=std,panic_unwind',
  '--target','wasm32-unknown-unknown','--target-dir',join(root,'.build','target')],options);
run('rustc',['+'+version,'--edition=2021','--crate-type=cdylib','--target','wasm32-unknown-unknown',
  '-C','opt-level=z','-C','panic=abort','-C','strip=symbols',join(root,'tools','aim-jpeg.rs'),
  '-o',join(root,'tools','aim-jpeg.wasm')],options);
