import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Backups of DATA_DIR: a consistent SQLite copy (VACUUM INTO) plus every user folder,
 * packed as tar.gz with a manifest of SHA-256 sums. Optional AES-256-GCM encryption
 * and an optional copy to S3-compatible storage (Cloudflare R2, Backblaze B2 and others).
 */
export type BackupOptions = { dataDir: string; backupDir: string; keepDaily?: number; keepMonthly?: number; passphrase?: string; s3?: S3Target | null; now?: Date };
export type S3Target = { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string; prefix?: string };
export type Manifest = { createdAt: string; format: 1; files: { path: string; bytes: number; sha256: string }[] };
export type VerifyResult = { file: string; createdAt: string; files: number; users: number; trees: number; people: number; media: number };

const MAGIC = Buffer.from('ROOTSBK1');
const ENCRYPTED = /^roots-\d{4}-\d{2}-\d{2}T[\d-]+Z\.tar\.gz\.enc$/;
const NAME = /^roots-(\d{4})-(\d{2})-(\d{2})T[\d-]+Z\.tar\.gz(\.enc)?$/;
const sha256 = (value: Buffer) => createHash('sha256').update(value).digest('hex');

function walk(root: string, dir = root): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(root, full);
    return entry.isFile() && !entry.name.endsWith('.tmp') ? [path.relative(root, full)] : [];
  });
}

export function encrypt(plain: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, body, cipher.getAuthTag()]);
}

export function decrypt(data: Buffer, passphrase: string): Buffer {
  if (!data.subarray(0, 8).equals(MAGIC)) throw new Error('Это не зашифрованный бэкап Корней.');
  const salt = data.subarray(8, 24);
  const iv = data.subarray(24, 36);
  const tag = data.subarray(data.length - 16);
  const key = scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data.subarray(36, data.length - 16)), decipher.final()]);
}

export async function createBackup(options: BackupOptions): Promise<{ file: string; bytes: number; removed: string[]; uploaded?: string }> {
  const now = options.now ?? new Date();
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'roots-backup-'));
  try {
    const sqlite = path.join(options.dataDir, 'roots.sqlite');
    if (fs.existsSync(sqlite)) {
      const source = new DatabaseSync(sqlite);
      try {
        source.exec('VACUUM INTO ' + "'" + path.join(staging, 'roots.sqlite').replaceAll("'", "''") + "'");
      } finally {
        source.close();
      }
    }
    const users = path.join(options.dataDir, 'users');
    for (const rel of walk(users)) {
      const target = path.join(staging, 'users', rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(users, rel), target);
    }
    const manifest: Manifest = {
      createdAt: now.toISOString(), format: 1,
      files: walk(staging).map(rel => { const bytes = fs.readFileSync(path.join(staging, rel)); return { path: rel, bytes: bytes.length, sha256: sha256(bytes) }; }),
    };
    fs.writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2));

    fs.mkdirSync(options.backupDir, { recursive: true });
    const base = 'roots-' + now.toISOString().replace(/[:.]/g, '-').replace(/-(\d{3})Z$/, 'Z') + '.tar.gz';
    const tarFile = path.join(staging, '..', path.basename(staging) + '.tar.gz');
    execFileSync('tar', ['-czf', tarFile, '-C', staging, '.']);
    let bytes: Buffer = fs.readFileSync(tarFile);
    fs.rmSync(tarFile, { force: true });
    let name = base;
    if (options.passphrase) {
      bytes = encrypt(bytes, options.passphrase);
      name += '.enc';
    }
    const file = path.join(options.backupDir, name);
    fs.writeFileSync(file + '.tmp', bytes);
    fs.renameSync(file + '.tmp', file);

    let uploaded: string | undefined;
    if (options.s3) {
      if (!options.passphrase) throw new Error('Копию вне сервера отправляем только зашифрованной: задайте BACKUP_PASSPHRASE.');
      uploaded = await s3Put(options.s3, (options.s3.prefix ?? '') + name, bytes, now);
    }
    const removed = rotate(options.backupDir, options.keepDaily ?? 14, options.keepMonthly ?? 6);
    return { file, bytes: bytes.length, removed, uploaded };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/** Keeps the newest keepDaily archives and the newest archive of each of the last keepMonthly months. */
export function rotate(backupDir: string, keepDaily: number, keepMonthly: number): string[] {
  const all = fs.readdirSync(backupDir).filter(name => NAME.test(name)).sort().reverse();
  const keep = new Set(all.slice(0, keepDaily));
  const months = new Set<string>();
  for (const name of all) {
    const [, y, m] = NAME.exec(name)!;
    if (months.has(y + m)) continue;
    if (months.size >= keepMonthly) break;
    months.add(y + m);
    keep.add(name);
  }
  const removed = all.filter(name => !keep.has(name));
  for (const name of removed) fs.rmSync(path.join(backupDir, name), { force: true });
  return removed;
}

export function latestBackup(backupDir: string): string | null {
  const all = fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter(name => NAME.test(name)).sort() : [];
  return all.length ? path.join(backupDir, all[all.length - 1]) : null;
}

/** Restores an archive into a temporary folder and checks every file, the database and every user's data. */
export function verifyBackup(file: string, passphrase?: string): VerifyResult {
  let data: Buffer = fs.readFileSync(file);
  if (file.endsWith('.enc')) {
    if (!passphrase) throw new Error('Бэкап зашифрован: нужен BACKUP_PASSPHRASE.');
    data = decrypt(data, passphrase);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roots-restore-'));
  try {
    const archive = path.join(dir, 'archive.tar.gz');
    fs.writeFileSync(archive, data);
    const root = path.join(dir, 'restored');
    fs.mkdirSync(root);
    execFileSync('tar', ['-xzf', archive, '-C', root]);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) as Manifest;
    for (const entry of manifest.files) {
      const bytes = fs.readFileSync(path.join(root, entry.path));
      if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) throw new Error('Файл повреждён: ' + entry.path);
    }
    let users = 0;
    const sqlite = path.join(root, 'roots.sqlite');
    if (fs.existsSync(sqlite)) {
      const database = new DatabaseSync(sqlite, { readOnly: true });
      try {
        const check = database.prepare('PRAGMA integrity_check').get() as Record<string, string>;
        if (Object.values(check)[0] !== 'ok') throw new Error('SQLite: integrity_check не прошёл.');
        users = (database.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
      } finally {
        database.close();
      }
    }
    let trees = 0, people = 0, media = 0;
    const usersDir = path.join(root, 'users');
    for (const id of fs.existsSync(usersDir) ? fs.readdirSync(usersDir) : []) {
      const treeFile = path.join(usersDir, id, 'tree.json');
      if (fs.existsSync(treeFile)) {
        const tree = JSON.parse(fs.readFileSync(treeFile, 'utf8'));
        if (!Array.isArray(tree.people) || !Array.isArray(tree.relations)) throw new Error('tree.json повреждён у ' + id);
        trees += 1;
        people += tree.people.length;
      }
      const caseFile = path.join(usersDir, id, 'research-case.json');
      if (fs.existsSync(caseFile) && JSON.parse(fs.readFileSync(caseFile, 'utf8')).schemaVersion !== 1) throw new Error('research-case.json повреждён у ' + id);
      const mediaDir = path.join(usersDir, id, 'media');
      for (const name of fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir) : []) {
        if (sha256(fs.readFileSync(path.join(mediaDir, name))) !== name.split('.')[0]) throw new Error('Скан повреждён: ' + name);
        media += 1;
      }
    }
    return { file: path.basename(file), createdAt: manifest.createdAt, files: manifest.files.length, users, trees, people, media };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Unpacks an archive into an empty folder; decrypts .enc first. */
export function restoreBackup(file: string, target: string, passphrase?: string): void {
  if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error('Папка ' + target + ' не пустая.');
  let data: Buffer = fs.readFileSync(file);
  if (file.endsWith('.enc')) {
    if (!passphrase) throw new Error('Бэкап зашифрован: нужен BACKUP_PASSPHRASE.');
    data = decrypt(data, passphrase);
  }
  fs.mkdirSync(target, { recursive: true });
  const archive = path.join(os.tmpdir(), 'roots-restore-' + process.pid + '.tar.gz');
  try {
    fs.writeFileSync(archive, data);
    execFileSync('tar', ['-xzf', archive, '-C', target]);
  } finally {
    fs.rmSync(archive, { force: true });
  }
}

const hmac = (key: Buffer | string, value: string) => createHmac('sha256', key).update(value).digest();

/** AWS Signature V4 headers for one S3 request. Exported for the test against the AWS example. */
export function signS3(input: { method: string; url: URL; headers: Record<string, string>; payloadHash: string; accessKeyId: string; secretAccessKey: string; region: string; date: Date }): Record<string, string> {
  const amzDate = input.date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = { ...input.headers, host: input.url.host, 'x-amz-content-sha256': input.payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(headers).map(name => name.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), String(value).trim()]));
  const canonicalQuery = [...input.url.searchParams].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  const canonical = [input.method, input.url.pathname.split('/').map(part => encodeURIComponent(decodeURIComponent(part))).join('/'), canonicalQuery,
    names.map(name => name + ':' + lower[name] + '\n').join(''), names.join(';'), input.payloadHash].join('\n');
  const scope = day + '/' + input.region + '/s3/aws4_request';
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + input.secretAccessKey, day), input.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return { ...headers, authorization: 'AWS4-HMAC-SHA256 Credential=' + input.accessKeyId + '/' + scope + ', SignedHeaders=' + names.join(';') + ', Signature=' + signature };
}

async function s3Put(target: S3Target, key: string, body: Buffer, date: Date): Promise<string> {
  const url = new URL(target.endpoint.replace(/\/$/, '') + '/' + target.bucket + '/' + key);
  const headers = signS3({ method: 'PUT', url, headers: { 'content-type': 'application/octet-stream' }, payloadHash: sha256(body), accessKeyId: target.accessKeyId, secretAccessKey: target.secretAccessKey, region: target.region, date });
  delete headers.host;
  const response = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(body) });
  if (!response.ok) throw new Error('S3: ' + response.status + ' ' + (await response.text()).slice(0, 200));
  return target.bucket + '/' + key;
}

export function s3FromEnv(env = process.env): S3Target | null {
  const { BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID, BACKUP_S3_SECRET_ACCESS_KEY } = env;
  if (!BACKUP_S3_ENDPOINT || !BACKUP_S3_BUCKET || !BACKUP_S3_ACCESS_KEY_ID || !BACKUP_S3_SECRET_ACCESS_KEY) return null;
  return { endpoint: BACKUP_S3_ENDPOINT, bucket: BACKUP_S3_BUCKET, region: env.BACKUP_S3_REGION || 'auto', accessKeyId: BACKUP_S3_ACCESS_KEY_ID, secretAccessKey: BACKUP_S3_SECRET_ACCESS_KEY, prefix: env.BACKUP_S3_PREFIX ?? 'roots/' };
}

export type PullableBackup = { name: string; bytes: number };
export type PullResult = { downloaded: string[]; kept: number; removed: string[]; latest: VerifyResult | null };

/** Encrypted archives only: an unencrypted archive never leaves the server. */
export function pullableBackups(backupDir: string): PullableBackup[] {
  if (!fs.existsSync(backupDir)) return [];
  return fs.readdirSync(backupDir).filter(name => ENCRYPTED.test(name)).sort()
    .map(name => ({ name, bytes: fs.statSync(path.join(backupDir, name)).size }));
}

export function pullableBackupPath(backupDir: string, name: string): string | null {
  if (!ENCRYPTED.test(name)) return null;
  const file = path.join(backupDir, name);
  return fs.existsSync(file) ? file : null;
}

export function fileSha256(file: string): string {
  return sha256(fs.readFileSync(file));
}

/**
 * Copies new encrypted archives from a server to a folder on another machine,
 * checks each by hash and by a full restore into a temp folder, then rotates the folder.
 */
export async function pullBackups(options: { url: string; token: string; dest: string; passphrase: string; keepDaily?: number; keepMonthly?: number; fetchImpl?: typeof fetch }): Promise<PullResult> {
  const get = options.fetchImpl ?? fetch;
  const base = options.url.replace(/\/$/, '') + '/api/backups';
  const headers = { authorization: 'Bearer ' + options.token };
  const listResponse = await get(base, { headers });
  if (!listResponse.ok) throw new Error('Список бэкапов: ' + listResponse.status);
  const { backups } = await listResponse.json() as { backups: PullableBackup[] };
  fs.mkdirSync(options.dest, { recursive: true });
  const downloaded: string[] = [];
  for (const item of backups) {
    if (!ENCRYPTED.test(item.name)) throw new Error('Сервер прислал неожиданное имя: ' + item.name);
    const file = path.join(options.dest, item.name);
    if (fs.existsSync(file) && fs.statSync(file).size === item.bytes) continue;
    const response = await get(base + '/' + encodeURIComponent(item.name), { headers });
    if (!response.ok) throw new Error('Бэкап ' + item.name + ': ' + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    const expected = response.headers.get('x-content-sha256');
    if (!expected || sha256(bytes) !== expected || bytes.length !== item.bytes) throw new Error('Бэкап ' + item.name + ' пришёл повреждённым.');
    const incoming = path.join(options.dest, '.incoming-' + item.name);
    fs.writeFileSync(incoming, bytes);
    try {
      verifyBackup(incoming, options.passphrase);
    } catch (error) {
      fs.rmSync(incoming, { force: true });
      throw error;
    }
    fs.renameSync(incoming, file);
    downloaded.push(item.name);
  }
  const removed = rotate(options.dest, options.keepDaily ?? 14, options.keepMonthly ?? 6);
  const latest = latestBackup(options.dest);
  return { downloaded, kept: fs.readdirSync(options.dest).filter(name => NAME.test(name)).length, removed, latest: latest ? verifyBackup(latest, options.passphrase) : null };
}
