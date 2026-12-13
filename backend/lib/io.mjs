import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const CONFIG_DIR = path.join(ROOT_DIR, 'config');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const OHLCV_DIR = path.join(DATA_DIR, 'ohlcv');
export const STATE_DIR = path.join(DATA_DIR, 'state');

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJson(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function loadConfig(name) {
  return readJson(path.join(CONFIG_DIR, name), {});
}

export function getSecUserAgent() {
  const envUa = (process.env.SEC_USER_AGENT || '').trim();
  if (envUa && envUa.includes('@') && !envUa.includes('you@example.com')) return envUa;
  const appCfg = loadConfig('app_config.json');
  const cfgUa = String(appCfg.sec_user_agent || '').trim();
  if (cfgUa && cfgUa.includes('@') && !cfgUa.includes('you@example.com')) return cfgUa;
  return null;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
