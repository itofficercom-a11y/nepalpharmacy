import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireAuth } from './src/middleware/auth.ts';
import { posAndSalesRouter } from './src/server/routes/posAndSales.ts';
import { inventoryAndPurchasesRouter } from './src/server/routes/inventoryAndPurchases.ts';
import { partiesAndFinanceRouter } from './src/server/routes/partiesAndFinance.ts';
import { staffAndSettingsRouter } from './src/server/routes/staffAndSettings.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Auth, Staff, QR Payments & Settings (handles its own auth on protected routes)
app.use('/api', staffAndSettingsRouter);

// Protected ERP Modules
app.use('/api/sales', requireAuth, posAndSalesRouter);
app.use('/api', requireAuth, inventoryAndPurchasesRouter);
app.use('/api', requireAuth, partiesAndFinanceRouter);

// Catch-all for unknown /api routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nepal Pharmacy ERP listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
