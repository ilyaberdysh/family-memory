import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { setPassword } from '../server/accounts.js';

/**
 * Password reset until email delivery exists. Run inside the container:
 *   npm run user:password -- user@example.com
 * The script reads the new password from stdin and signs the user out everywhere.
 */
const email = process.argv[2];
if (!email) {
  console.error('Usage: npm run user:password -- <email>');
  process.exit(1);
}
const input = createInterface({ input: process.stdin, output: process.stdout });
const password = await input.question('Новый пароль: ');
input.close();
try {
  await setPassword(email, password.trim());
  console.log('Пароль изменён, все сессии пользователя закрыты.');
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
