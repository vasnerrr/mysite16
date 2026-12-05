import express from 'express';
import { waitUntil } from '@vercel/functions';
import { createApp } from './server.mjs';
import { getConfig } from './telegram.mjs';

let application;

function appInstance() {
  if (!application) {
    const config = getConfig();
    if (!/^(?:libsql|https):\/\//i.test(config.databaseUrl ?? '') || !config.databaseToken) {
      throw new Error('Укажите TURSO_DATABASE_URL и TURSO_AUTH_TOKEN.');
    }
    if (!/^[A-Za-z0-9_-]{24,256}$/.test(config.cronSecret ?? '')) throw new Error('Укажите CRON_SECRET.');
    application = createApp({ ...config, serverless: true }).catch(error => {
      application = undefined;
      throw error;
    });
  }
  return application;
}

const app = express();
app.disable('x-powered-by');

app.use(async (request, response) => {
  try {
    const { handler, sendNotifications } = await appInstance();
    const handled = handler(request, response);
    if (request.method === 'POST' || request.method === 'PUT') {
      waitUntil(handled.then(async () => {
        if (response.statusCode >= 200 && response.statusCode < 300) {
          await sendNotifications({ reminders: false });
        }
      }).catch(error => console.error('Очередь уведомлений:', error.code || error.name)));
    }
    await handled;
  } catch (error) {
    console.error('Запуск SIENT SEARCH:', error.code || error.name);
    if (response.headersSent) return;
    response.setHeader('cache-control', 'no-store');
    response.status(503).json({ error: 'Мини‑апп временно недоступен. Проверьте настройки сервера.' });
  }
});

export default app;
