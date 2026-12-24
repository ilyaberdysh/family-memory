import 'dotenv/config';
import path from 'node:path';
import { createBackup, latestBackup, restoreBackup, s3FromEnv, verifyBackup } from '../server/backup.js';

/**
 * npm run backup — make one archive;
 * npm run backup:verify [file] — restore the newest (or given) archive into a temp folder and check it;
 * npm run backup:restore -- <file> <empty folder> — decrypt and unpack an archive for a real restore.
 */
const dataDir = path.resolve(process.env.DATA_DIR ?? 'data');
const backupDir = path.resolve(process.env.BACKUP_DIR ?? '/backups');
const passphrase = process.env.BACKUP_PASSPHRASE || undefined;
const command = process.argv[2] ?? 'create';

try {
  if (command === 'create') {
    const result = await createBackup({
      dataDir, backupDir, passphrase, s3: s3FromEnv(),
      keepDaily: Number(process.env.BACKUP_KEEP_DAILY ?? 14), keepMonthly: Number(process.env.BACKUP_KEEP_MONTHLY ?? 6),
    });
    console.log('[backup] ' + path.basename(result.file) + ', ' + Math.round(result.bytes / 1024) + ' КБ' + (result.uploaded ? ', копия: ' + result.uploaded : '') + (result.removed.length ? ', удалено старых: ' + result.removed.length : ''));
    const check = verifyBackup(result.file, passphrase);
    console.log('[backup] проверка: ' + check.files + ' файлов, пользователей ' + check.users + ', древ ' + check.trees + ', сканов ' + check.media);
  } else if (command === 'verify') {
    const file = process.argv[3] ? path.resolve(process.argv[3]) : latestBackup(backupDir);
    if (!file) throw new Error('В ' + backupDir + ' нет бэкапов.');
    const check = verifyBackup(file, passphrase);
    console.log('[backup] ' + check.file + ' от ' + check.createdAt + ': восстановлен во временную папку и проверен. Файлов ' + check.files + ', пользователей ' + check.users + ', древ ' + check.trees + ', людей ' + check.people + ', сканов ' + check.media + '.');
  } else if (command === 'restore') {
    const [file, target] = process.argv.slice(3);
    if (!file || !target) throw new Error('Нужно: npm run backup:restore -- <архив> <пустая папка>.');
    verifyBackup(path.resolve(file), passphrase);
    restoreBackup(path.resolve(file), path.resolve(target), passphrase);
    console.log('[backup] распаковано в ' + path.resolve(target) + '. Остановите сервис и замените roots.sqlite и users/ в DATA_DIR.');
  } else {
    throw new Error('Команды: create, verify [файл], restore <файл> <папка>.');
  }
} catch (error) {
  console.error('[backup] ошибка: ' + (error as Error).message);
  process.exit(1);
}
