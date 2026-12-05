import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function connectDatabase(config) {
  const remote = Boolean(config.databaseUrl);
  let url = config.databaseUrl?.replace(/^libsql:\/\//i, 'https://');
  if (!remote) {
    if (config.database === ':memory:') url = ':memory:';
    else {
      const filename = resolve(config.database);
      await mkdir(dirname(filename), { recursive: true });
      url = pathToFileURL(filename).href;
    }
  }
  const { createClient } = remote ? await import('@libsql/client/web') : await import('@libsql/client');
  const client = createClient({ url, authToken: config.databaseToken, intMode: 'number' });
  const scope = new AsyncLocalStorage();
  const connection = () => scope.getStore() || client;

  function prepare(sql) {
    async function execute(args) {
      const bindings = args.length === 1 && args[0] && args[0].constructor === Object ? args[0] : args;
      return connection().execute({ sql, args: bindings });
    }
    return {
      get: async (...args) => (await execute(args)).rows[0],
      all: async (...args) => (await execute(args)).rows,
      run: async (...args) => {
        const result = await execute(args);
        return { changes: result.rowsAffected, lastInsertRowid: result.lastInsertRowid };
      },
    };
  }

  async function transaction(operation) {
    if (scope.getStore()) return operation();
    const tx = await client.transaction('write');
    try {
      const result = await scope.run(tx, operation);
      await tx.commit();
      return result;
    } catch (error) {
      if (!tx.closed) await tx.rollback().catch(() => {});
      throw error;
    } finally {
      tx.close();
    }
  }

  if (!remote) await client.executeMultiple('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  return { prepare, transaction, exec: sql => client.executeMultiple(sql), close: () => client.close() };
}
