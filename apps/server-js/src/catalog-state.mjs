import fs from 'node:fs';
import path from 'node:path';
import {randomBytes, scryptSync, timingSafeEqual} from 'node:crypto';

export function openCatalogState(file, {autoRegister = true} = {}) {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    saved = {accounts: [], profiles: []};
  }
  const accounts = new Map(saved.accounts);
  const profiles = new Map(saved.profiles);
  const namesById = new Map([...accounts].map(([key, record]) => [record.id, key]));

  function write(map, key, value) {
    const previous = map.get(key);
    map.set(key, value);
    const directory = path.dirname(file);
    let staging;
    try {
      fs.mkdirSync(directory, {recursive: true, mode: 0o700});
      staging = fs.mkdtempSync(path.join(directory, '.account-'));
      const next = path.join(staging, 'state.json');
      fs.writeFileSync(next, JSON.stringify({accounts: [...accounts], profiles: [...profiles]}) + '\n',
        {mode: 0o600, flush: true});
      fs.renameSync(next, file);
    } catch (error) {
      if (previous === undefined) map.delete(key);
      else map.set(key, previous);
      throw error;
    } finally {
      if (staging) fs.rmSync(staging, {recursive: true, force: true});
    }
  }

  function authenticate({username, password, username_raw: rawId}) {
    const name = username.trim();
    if (!password || password.length > 20) return null;
    const key = namesById.get(String(rawId)) ?? name.toLowerCase();
    let record = accounts.get(key);
    if (record) {
      const expected = Buffer.from(record.hash, 'hex');
      const received = scryptSync(password, Buffer.from(record.salt, 'hex'), expected.length);
      if (!timingSafeEqual(received, expected)) return null;
    } else {
      if (!autoRegister || !name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) return null;
      let id;
      do { id = ((randomBytes(8).readBigUInt64BE() & 0x3fffffffffffffffn) | 0x4000000000000000n).toString(); }
      while (namesById.has(id));
      const salt = randomBytes(16);
      record = {id, name, salt: salt.toString('hex'), hash: scryptSync(password, salt, 32).toString('hex')};
      write(accounts, key, record);
      namesById.set(id, key);
    }
    return {name: record.name, playerId: BigInt(record.id)};
  }

  return {
    authenticate,
    accountNameForId: id => accounts.get(namesById.get(String(id)))?.name,
    storage: {
      getItem: key => profiles.get(key) ?? null,
      setItem(key, value) { write(profiles, key, value); },
    },
  };
}
