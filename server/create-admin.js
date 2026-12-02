import { randomBytes, scryptSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import mysql from 'mysql2/promise';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(projectRoot, '.env.server');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}

function ask(question) {
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout
  });

  return new Promise((resolve) => {
    prompt.question(question, (answer) => {
      prompt.close();
      resolve(answer);
    });
  });
}
function askSecret(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Run npm run create-admin in an interactive terminal so the password can be entered privately.');
  }
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error) => {
      process.stdin.off('data', onData);
      process.stdin.setRawMode(false);
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = characters => {
      for (const character of characters) {
        if (character === '\u0003') return finish(new Error('Admin setup cancelled.'));
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u007f' || character === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += character;
      }
    };
    process.stdin.on('data', onData);
  });
}

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || 'smart_dine',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || ''
});

try {
  const name = (await ask('Admin name: ')).trim();
  const email = (await ask('Admin email: ')).trim().toLowerCase();
  if (!name || name.length > 50) throw new Error('Admin name must be between 1 and 50 characters.');
  if (!email || email.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address (up to 100 characters).');
  }
  const password = await askSecret('Password (minimum 12 characters): ');
  const confirmation = await askSecret('Confirm password: ');
  if (password.length < 12) throw new Error('Admin password must be at least 12 characters.');
  if (password !== confirmation) throw new Error('Passwords do not match.');

  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  await pool.execute(
    'INSERT INTO Admin (Admin_Name, Email, Password_Hash) VALUES (?, ?, ?)',
    [name, email, `scrypt$${salt}$${hash}`]
  );
  console.log(`Administrator created for ${email}.`);
} catch (error) {
  console.error(error.message || 'Could not create administrator.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
