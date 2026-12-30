import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import type { ResearchCase, Tree } from '../shared/types.js';
import { registerUser } from '../server/accounts.js';
import { groupCase } from '../src/case-view.js';
import { createBackup, decrypt, encrypt, fileSha256, pullBackups, pullableBackupPath, pullableBackups, rotate, signS3, verifyBackup } from '../server/backup.js';
import { closeDb } from '../server/db.js';
import { artifactShareable, buildDossier, HIDDEN_NAME, redactTree } from '../server/dossier.js';
import { emptyResearchCase, getResearchCase } from '../server/research-store.js';
import { createShare, listShares, revokeShare, rotateShare, shareExposure, shareForToken } from '../server/shares.js';
import { LOCKED_MESSAGE, backupTokenValid, importSnapshot, putMedia, syncTokenValid } from '../server/sync.js';
import { deletePerson, getTree } from '../server/tree-store.js';
import { runInWorkspace, userWorkspaceDir } from '../server/workspace.js';

let dataDir = '';
const saved = { DATA_DIR: process.env.DATA_DIR, SYNC_TOKEN_SHA256: process.env.SYNC_TOKEN_SHA256, BACKUP_PULL_TOKEN_SHA256: process.env.BACKUP_PULL_TOKEN_SHA256 };
beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-roots-sync-'));
  process.env.DATA_DIR = dataDir;
});
afterEach(() => {
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const NOW = new Date('2020-06-01T00:00:00Z');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201ab5cd5b90000000049454e44ae426082', 'hex');
const pngName = createHash('sha256').update(PNG).digest('hex') + '.png';

/** Synthetic family: a great-grandmother with a scan, her son, and a living granddaughter. */
function fixture(): { tree: Tree; case: ResearchCase } {
  const tree: Tree = {
    people: [
      { id: 't-a', name: 'Марфа Тестова', sex: 'female', birth: { year: 1901 }, death: { year: 1980 }, provenance: 'told', createdAt: '2030-01-01T00:00:00Z' },
      { id: 't-b', name: 'Пётр Тестов', sex: 'male', birth: { year: 1925 }, provenance: 'told', createdAt: '2030-01-01T00:00:00Z' },
      { id: 't-c', name: 'Вера Тестова', sex: 'female', birth: { year: 1990 }, provenance: 'told', createdAt: '2030-01-01T00:00:00Z' },
    ],
    relations: [
      { id: 'r1', type: 'parent', fromId: 't-a', toId: 't-b', provenance: 'told' },
      { id: 'r2', type: 'parent', fromId: 't-b', toId: 't-c', provenance: 'told' },
    ],
  };
  const base = emptyResearchCase('2030-01-01T00:00:00Z');
  const person = (id: string, treePersonId: string, label: string, livingStatus: 'living' | 'deceased' | 'unknown', extra = {}) => ({
    id, treePersonId, preferredLabel: label, livingStatus, names: [{ asWritten: label }], placesAsWritten: [], historicalJurisdictions: [], candidateStatus: 'identified' as const,
    sourceArtifactIds: [], createdAt: '2030-01-01T00:00:00Z', updatedAt: '2030-01-01T00:00:00Z', ...extra,
  });
  const artifact = (id: string, personIds: string[], extra = {}) => ({
    id, capturedAt: '2030-01-01', sourceTitle: 'Документ ' + id, sourceType: 'test', personIds, namesAsWritten: [], summary: 'Сводка ' + id,
    provenanceLevel: 'known' as const, directness: 'direct' as const, originality: 'original' as const, independenceGroup: 'G-' + id, legibility: 'clear' as const, relatedClaimIds: [], status: 'analyzed' as const, ...extra,
  });
  return {
    tree,
    case: {
      ...base,
      people: [
        person('P-1', 't-a', 'Марфа Тестова', 'deceased', { birthEstimate: '1901 (запись); [≠] 1903 (семья)', sourceArtifactIds: ['A-1'] }),
        person('P-2', 't-b', 'Пётр Тестов', 'unknown', { notes: 'Отец: Вера Тестова знает подробности' }),
        person('P-3', 't-c', 'Вера Тестова', 'living'),
      ],
      artifacts: [
        artifact('A-1', ['P-1'], { archivalReference: 'Ф. 1, оп. 2, д. 3', sourceUrlOrPath: 'https://archive.example/1', media: { file: pngName, contentType: 'image/png', sha256: pngName.split('.')[0], bytes: PNG.length } }),
        artifact('A-2', ['P-2', 'P-3'], { summary: 'Письмо, где упомянута Вера Тестова' }),
      ],
      claims: [
        { id: 'C-1', claimText: 'Марфа родилась в 1901', subjectPersonIds: ['P-1'], claimType: 'birth', artifactIds: ['A-1'], supportingIndependenceGroups: ['G-A-1'], contradictingArtifactIds: [], contradictsClaimIds: [], status: 'unresolved', confidence: 'moderate', rationale: 'Две даты', nextAction: 'Найти метрику', createdAt: '', updatedAt: '' },
        { id: 'C-2', claimText: 'Пётр — отец Веры', subjectPersonIds: ['P-2', 'P-3'], claimType: 'parent', artifactIds: ['A-2'], supportingIndependenceGroups: [], contradictingArtifactIds: [], contradictsClaimIds: [], status: 'single-source', confidence: 'moderate', rationale: '', createdAt: '', updatedAt: '' },
      ],
      relationships: [
        { id: 'R-1', personAId: 'P-1', relationshipType: 'parent', personBId: 'P-2', basis: 'biological', claimIds: [], supportingArtifactIds: [], contradictingArtifactIds: [], independenceGroups: [], status: 'single-source', confidence: 'moderate', rationale: '', createdAt: '', updatedAt: '' },
        { id: 'R-2', personAId: 'P-2', relationshipType: 'parent', personBId: 'P-3', basis: 'biological', claimIds: [], supportingArtifactIds: [], contradictingArtifactIds: [], independenceGroups: [], status: 'single-source', confidence: 'moderate', rationale: '', createdAt: '', updatedAt: '' },
      ],
      tasks: [
        { id: 'T-1', kind: 'check-yourself', personIds: ['P-1'], text: 'Открыть метрику', status: 'open' },
        { id: 'T-2', kind: 'question-for-family', personIds: ['P-2', 'P-3'], text: 'Спросить Веру', status: 'open' },
      ],
    },
  };
}

test('dossier gathers names, conflicting dates, documents, relations, tasks and open questions', () => {
  const { tree, case: researchCase } = fixture();
  const dossier = buildDossier(researchCase, tree, 't-a', { mediaUrl: id => '/m/' + id, now: NOW })!;
  assert.deepEqual(dossier.birth, ['1901 (запись)', '[≠] 1903 (семья)']);
  assert.equal(dossier.artifacts[0].archivalReference, 'Ф. 1, оп. 2, д. 3');
  assert.equal(dossier.artifacts[0].url, 'https://archive.example/1');
  assert.equal(dossier.artifacts[0].mediaUrl, '/m/A-1');
  assert.deepEqual(dossier.relations.map(r => [r.label, r.otherName, r.otherTreePersonId]), [['ребёнок', 'Пётр Тестов', 't-b']]);
  assert.deepEqual(dossier.tasks.map(t => t.id), ['T-1']);
  assert.deepEqual(dossier.openQuestions.map(q => q.claimId), ['C-1']);
});

test('share redaction sends only structured facts about people who are not living, and no scans', () => {
  const { tree, case: researchCase } = fixture();
  const shown = redactTree(tree, researchCase, NOW);
  assert.equal(shown.people.find(p => p.id === 't-c')!.name, HIDDEN_NAME);
  assert.equal(shown.people.find(p => p.id === 't-c')!.birth, undefined);
  assert.equal(shown.people.find(p => p.id === 't-a')!.name, 'Марфа Тестова');
  assert.equal(buildDossier(researchCase, tree, 't-c', { redactLiving: true, now: NOW })!.redacted, true);
  const peter = buildDossier(researchCase, tree, 't-b', { redactLiving: true, now: NOW })!;
  assert.equal(peter.redacted, true, 'born 1925 without a death record counts as possibly living');
  const marfa = buildDossier(researchCase, tree, 't-a', { redactLiving: true, now: NOW, mediaUrl: () => null })!;
  assert.equal(marfa.relations[0].otherName, HIDDEN_NAME);
  assert.equal(marfa.restricted, true);
  assert.deepEqual([marfa.birth, marfa.death], [['1901'], ['1980']]);
  assert.deepEqual([marfa.claims, marfa.artifacts, marfa.tasks, marfa.openQuestions, marfa.searches.recent], [[], [], [], [], []]);
  assert.equal(artifactShareable(researchCase, 'A-1', true), false);
  assert.equal(artifactShareable(researchCase, 'A-1', false), true);
});

test('share redaction leaks no living name through free text, short forms or unlinked documents', () => {
  const { tree, case: researchCase } = fixture();
  tree.people[0].note = 'Внучка Верочка';
  researchCase.people[0].notes = 'Верочка помнит';
  researchCase.people[0].names.push({ asWritten: 'бабушка Веры' });
  researchCase.people[0].placesAsWritten = ['дом В. П. Тестовой'];
  researchCase.claims[0].claimText = 'Со слов Веры';
  researchCase.artifacts[0].summary = 'Фото с Верой';
  researchCase.tasks![0].text = 'Спросить у Веры';
  const sent = JSON.stringify([redactTree(tree, researchCase, NOW), buildDossier(researchCase, tree, 't-a', { redactLiving: true, now: NOW })]);
  assert.doesNotMatch(sent, /Вер|В\. П\./);
});

test('a death estimate without a date or a death word does not make a person deceased', () => {
  const { tree, case: researchCase } = fixture();
  researchCase.people[2].livingStatus = 'unknown';
  for (const estimate of ['не сообщены', 'жив в 2019', 'не умер']) {
    researchCase.people[2].deathEstimate = estimate;
    researchCase.people[2].notes = 'отец умер';
    assert.equal(redactTree(tree, researchCase, NOW).people[2].name, HIDDEN_NAME, estimate);
  }
});

test('share links: token shown once, stored hashed, revoke and rotate stop the old token', async () => {
  const user = await registerUser({ email: 'owner@example.test', password: 'correct horse battery' });
  assert.equal(createShare(user.id, { includeMedia: true }).link.includeMedia, false, 'scans need living people shown');
  const { link, token } = createShare(user.id, { label: 'для семьи', showLiving: true, includeMedia: true });
  assert.equal(shareForToken(token)?.id, link.id);
  assert.equal(shareForToken(token)?.showLiving, true);
  assert.equal(shareForToken('x'.repeat(43)), null);
  const raw = fs.readFileSync(path.join(dataDir, 'roots.sqlite'));
  assert.equal(raw.includes(Buffer.from(token)), false);
  const rotated = rotateShare(user.id, link.id);
  assert.equal(shareForToken(token), null);
  assert.equal(shareForToken(rotated.token)?.includeMedia, true);
  revokeShare(user.id, rotated.link.id);
  assert.equal(shareForToken(rotated.token), null);
  const other = await registerUser({ email: 'other@example.test', password: 'correct horse battery' });
  const own = createShare(user.id, {});
  assert.equal(own.link.showLiving, false);
  assert.throws(() => revokeShare(other.id, own.link.id), /не найдена/);
  assert.throws(() => rotateShare(other.id, own.link.id), /не найдена/);
  assert.deepEqual(listShares(other.id), []);
  revokeShare(user.id, own.link.id);
  for (const item of listShares(user.id)) if (!item.revokedAt) revokeShare(user.id, item.id);
  assert.equal(listShares(user.id).every(item => item.revokedAt), true);
});

test('sync token is checked against its SHA-256 only', () => {
  const token = 'a'.repeat(48);
  process.env.SYNC_TOKEN_SHA256 = createHash('sha256').update(token).digest('hex');
  assert.equal(syncTokenValid('Bearer ' + token), true);
  assert.equal(syncTokenValid('Bearer ' + 'b'.repeat(48)), false);
  assert.equal(syncTokenValid(undefined), false);
  delete process.env.SYNC_TOKEN_SHA256;
  assert.equal(syncTokenValid('Bearer ' + token), false);
});

test('sync import is idempotent, checks versions, locks edits and keeps a backup of server data', async () => {
  const user = await registerUser({ email: 'owner@example.test', password: 'correct horse battery' });
  const { tree, case: researchCase } = fixture();
  await runInWorkspace(user.id, () => {
    assert.throws(() => importSnapshot({ source: 'os', version: 'v1', baseVersion: null, case: researchCase, tree }), /Сначала загрузите файлы/);
    assert.throws(() => putMedia(pngName, Buffer.from('other')), /не совпадает/);
    assert.equal(putMedia(pngName, PNG).created, true);
    assert.equal(putMedia(pngName, PNG).created, false);

    fs.writeFileSync(path.join(userWorkspaceDir(user.id), 'tree.json'), JSON.stringify({ people: [], relations: [], history: [] }));
    assert.throws(() => importSnapshot({ source: 'os', version: 'v1', baseVersion: null, case: researchCase, tree }), /уже есть древо/);
    const first = importSnapshot({ source: 'os', version: 'v1', baseVersion: null, case: researchCase, tree, replaceExisting: true });
    assert.equal(first.status, 'imported');
    assert.ok(first.backup);
    assert.equal(getResearchCase().people.length, 3);
    assert.equal(getTree().people.length, 3);

    assert.equal(importSnapshot({ source: 'os', version: 'v1', baseVersion: 'v1', case: researchCase, tree }).status, 'unchanged');
    assert.throws(() => deletePerson('t-a'), new RegExp(LOCKED_MESSAGE.slice(0, 20)));

    const changed = { ...researchCase, tasks: [] };
    assert.throws(() => importSnapshot({ source: 'os', version: 'v2', baseVersion: 'v0', case: changed, tree }), /версия v1/);
    assert.equal(importSnapshot({ source: 'os', version: 'v2', baseVersion: 'v1', case: changed, tree }).status, 'imported');

    fs.appendFileSync(path.join(userWorkspaceDir(user.id), 'tree.json'), ' ');
    assert.throws(() => importSnapshot({ source: 'os', version: 'v3', baseVersion: 'v2', case: researchCase, tree }), /изменились/);
  });
});

test('backup archives the database and every workspace, verifies by restoring, encrypts and rotates', async () => {
  const user = await registerUser({ email: 'owner@example.test', password: 'correct horse battery' });
  const { tree, case: researchCase } = fixture();
  runInWorkspace(user.id, () => {
    putMedia(pngName, PNG);
    importSnapshot({ source: 'os', version: 'v1', baseVersion: null, case: researchCase, tree });
  });
  const backupDir = path.join(dataDir, '..', path.basename(dataDir) + '-backups');
  try {
    const plain = await createBackup({ dataDir, backupDir, now: new Date('2030-06-01T03:00:00Z') });
    const check = verifyBackup(plain.file);
    assert.deepEqual([check.users, check.trees, check.people, check.media], [1, 1, 3, 1]);

    const secret = await createBackup({ dataDir, backupDir, passphrase: 'long test passphrase', now: new Date('2030-06-02T03:00:00Z') });
    assert.match(secret.file, /\.enc$/);
    assert.equal(fs.readFileSync(secret.file).includes(Buffer.from('Марфа')), false);
    assert.throws(() => verifyBackup(secret.file), /BACKUP_PASSPHRASE/);
    assert.equal(verifyBackup(secret.file, 'long test passphrase').people, 3);
    assert.throws(() => verifyBackup(secret.file, 'wrong passphrase'));

    for (const day of ['2030-01-15', '2030-02-15', '2030-03-15', '2030-05-30', '2030-05-31']) fs.writeFileSync(path.join(backupDir, 'roots-' + day + 'T03-00-00Z.tar.gz'), 'x');
    const removed = rotate(backupDir, 2, 3);
    assert.deepEqual(removed.sort(), ['roots-2030-01-15T03-00-00Z.tar.gz', 'roots-2030-02-15T03-00-00Z.tar.gz', 'roots-2030-05-30T03-00-00Z.tar.gz']);
  } finally {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
  assert.equal(decrypt(encrypt(Buffer.from('abc'), 'pass phrase 1'), 'pass phrase 1').toString(), 'abc');
});

test('share exposure counts only active links and what they reveal', async () => {
  const user = await registerUser({ email: 'owner@example.test', password: 'correct horse battery' });
  assert.deepEqual(shareExposure(user.id), { active: 0, showLiving: 0, includeMedia: 0 });
  createShare(user.id, {});
  const full = createShare(user.id, { showLiving: true, includeMedia: true });
  assert.deepEqual(shareExposure(user.id), { active: 2, showLiving: 1, includeMedia: 1 });
  revokeShare(user.id, full.link.id);
  assert.deepEqual(shareExposure(user.id), { active: 1, showLiving: 0, includeMedia: 0 });
});

test('backup pull token is separate from the sync token and checked by hash', () => {
  const token = 'p'.repeat(43);
  process.env.SYNC_TOKEN_SHA256 = createHash('sha256').update(token).digest('hex');
  delete process.env.BACKUP_PULL_TOKEN_SHA256;
  assert.equal(backupTokenValid('Bearer ' + token), false);
  process.env.BACKUP_PULL_TOKEN_SHA256 = createHash('sha256').update(token).digest('hex');
  assert.equal(backupTokenValid('Bearer ' + token), true);
  assert.equal(backupTokenValid('Bearer ' + 'q'.repeat(43)), false);
});

test('backup pull copies only encrypted archives, checks hash and restore, and skips what it has', async () => {
  const user = await registerUser({ email: 'owner@example.test', password: 'correct horse battery' });
  const { tree, case: researchCase } = fixture();
  runInWorkspace(user.id, () => {
    putMedia(pngName, PNG);
    importSnapshot({ source: 'os', version: 'v1', baseVersion: null, case: researchCase, tree });
  });
  const backupDir = path.join(dataDir, '..', path.basename(dataDir) + '-backups');
  const dest = path.join(dataDir, '..', path.basename(dataDir) + '-pulled');
  const passphrase = 'long test passphrase';
  try {
    await createBackup({ dataDir, backupDir, now: new Date('2030-06-01T03:00:00Z') });
    await createBackup({ dataDir, backupDir, passphrase, now: new Date('2030-06-02T03:00:00Z') });
    assert.deepEqual(pullableBackups(backupDir).map(item => item.name), ['roots-2030-06-02T03-00-00Z.tar.gz.enc']);
    assert.equal(pullableBackupPath(backupDir, 'roots-2030-06-01T03-00-00Z.tar.gz'), null);
    assert.equal(pullableBackupPath(backupDir, '../roots-2030-06-02T03-00-00Z.tar.gz.enc'), null);

    let tamper = false;
    const requests: string[] = [];
    const fakeServer = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push(url.pathname);
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer token');
      if (url.pathname === '/api/backups') return Response.json({ backups: pullableBackups(backupDir) });
      const file = pullableBackupPath(backupDir, decodeURIComponent(url.pathname.split('/').pop()!));
      if (!file) return new Response('', { status: 404 });
      const bytes = fs.readFileSync(file);
      if (tamper) bytes[bytes.length - 1] ^= 1;
      return new Response(bytes, { headers: { 'x-content-sha256': fileSha256(file) } });
    }) as typeof fetch;

    const first = await pullBackups({ url: 'https://roots.example.test/', token: 'token', dest, passphrase, fetchImpl: fakeServer });
    assert.deepEqual(first.downloaded, ['roots-2030-06-02T03-00-00Z.tar.gz.enc']);
    assert.deepEqual([first.latest?.users, first.latest?.trees, first.latest?.people, first.latest?.media], [1, 1, 3, 1]);

    requests.length = 0;
    const again = await pullBackups({ url: 'https://roots.example.test', token: 'token', dest, passphrase, fetchImpl: fakeServer });
    assert.deepEqual(again.downloaded, []);
    assert.deepEqual(requests, ['/api/backups']);

    await createBackup({ dataDir, backupDir, passphrase, now: new Date('2030-06-03T03:00:00Z') });
    tamper = true;
    await assert.rejects(pullBackups({ url: 'https://roots.example.test', token: 'token', dest, passphrase, fetchImpl: fakeServer }), /повреждённым/);
    assert.deepEqual(fs.readdirSync(dest), ['roots-2030-06-02T03-00-00Z.tar.gz.enc']);
    await assert.rejects(pullBackups({ url: 'https://roots.example.test', token: 'token', dest, passphrase: 'wrong passphrase', fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => { tamper = false; return fakeServer(input, init); }) as typeof fetch }));
    assert.deepEqual(fs.readdirSync(dest), ['roots-2030-06-02T03-00-00Z.tar.gz.enc']);
  } finally {
    fs.rmSync(backupDir, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
  }
});

test('S3 signature matches the AWS Signature Version 4 example', () => {
  const headers = signS3({
    method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'), headers: { range: 'bytes=0-9' },
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', date: new Date('2013-05-24T00:00:00Z'),
  });
  assert.match(headers.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

test('the whole-case view keeps candidates out of the tree and folds a merged duplicate into its person', () => {
  const { tree, case: researchCase } = fixture();
  const [base] = researchCase.people;
  researchCase.people.push(
    { ...base, id: 'P-9', treePersonId: undefined, preferredLabel: 'Однофамилец Тестов', candidateStatus: 'separate', sourceArtifactIds: ['A-2'] },
    { ...base, id: 'P-8', treePersonId: undefined, preferredLabel: 'Дубль Марфы', mergedIntoId: 'P-1', sourceArtifactIds: ['A-2'] },
  );
  const { inTree, offTree } = groupCase(researchCase, new Set(tree.people.map(person => person.id)));
  assert.deepEqual(offTree.map(entry => entry.person.id), ['P-9']);
  assert.deepEqual(offTree[0].artifacts.map(item => item.id), ['A-2']);
  const marfa = inTree.find(entry => entry.person.id === 'P-1')!;
  assert.deepEqual(marfa.merged.map(item => item.id), ['P-8']);
  assert.deepEqual(marfa.artifacts.map(item => item.id), ['A-1', 'A-2']);
});
