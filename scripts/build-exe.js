import { execFileSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { inject } from 'postject';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const BUNDLE_PATH = path.join(DIST_DIR, 'partab.cjs');
const SEA_CONFIG_PATH = path.join(DIST_DIR, 'sea-config.json');
const BLOB_PATH = path.join(DIST_DIR, 'partab.blob');
const EXE_NAME = process.platform === 'win32' ? 'partab.exe' : 'partab';
const EXE_PATH = path.join(DIST_DIR, EXE_NAME);

async function main() {
  await fsp.mkdir(DIST_DIR, { recursive: true });

  console.log('1/4 Bundling Partab into single CommonJS entry...');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'index.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: BUNDLE_PATH,
    define: {
      'import.meta.url': 'undefined',
    },
  });

  console.log('2/4 Generating Node SEA blob with embedded UI assets...');
  const seaConfig = {
    main: BUNDLE_PATH,
    output: BLOB_PATH,
    disableExperimentalSEAWarning: true,
    useCodeCache: true,
    assets: {
      'index.html': path.join(ROOT, 'public', 'index.html'),
      'styles.css': path.join(ROOT, 'public', 'styles.css'),
      'app.js': path.join(ROOT, 'public', 'app.js'),
    },
  };
  await fsp.writeFile(SEA_CONFIG_PATH, JSON.stringify(seaConfig, null, 2));
  execFileSync(process.execPath, ['--experimental-sea-config', SEA_CONFIG_PATH], { stdio: 'inherit' });

  console.log(`3/4 Creating standalone binary ${EXE_NAME}...`);
  await fsp.copyFile(process.execPath, EXE_PATH);

  const blobData = await fsp.readFile(BLOB_PATH);
  await inject(EXE_PATH, 'NODE_SEA_BLOB', blobData, {
    sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    machoSegmentName: process.platform === 'darwin' ? 'NODE_SEA' : undefined,
    overwrite: true,
  });

  console.log('4/4 Cleaning temporary build artifacts...');
  await Promise.all([
    fsp.rm(BUNDLE_PATH, { force: true }),
    fsp.rm(SEA_CONFIG_PATH, { force: true }),
    fsp.rm(BLOB_PATH, { force: true }),
  ]);

  const stat = await fsp.stat(EXE_PATH);
  console.log(`\n[OK] Standalone executable ready: ${EXE_PATH} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
