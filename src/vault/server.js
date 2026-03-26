'use strict';

/**
 * Luxaura Vault Server v3
 *
 * Serves depot/public as static files.
 * Handles /__lux_vault__ POST requests (secure server actions).
 * Broadcasts HMR events over WebSocket.
 * Optionally proxies /api/* to external backend (headless mode).
 */

const express = require('express');
const http    = require('http');
const WS      = require('ws');
const path    = require('path');
const fs      = require('fs');

class VaultServer {
  constructor(opts) {
    opts = opts || {};
    this.port      = opts.port || 3000;
    this.rootDir   = opts.rootDir || process.cwd();
    this.publicDir = path.join(this.rootDir, 'depot', 'public');
    this.vaultDir  = path.join(this.rootDir, 'depot', 'vault');
    this._config   = this._loadConfig();
    this._actions  = {};   // registered vault action functions
    this._app      = express();
    this._http     = http.createServer(this._app);
    this._wss      = new WS.Server({ server: this._http });
    this._clients  = new Set();
  }

  // ─── Config ─────────────────────────────────────────────────────────────────

  _loadConfig() {
    const cfgPath = path.join(this.rootDir, 'luxaura.config');
    if (!fs.existsSync(cfgPath)) return {};
    const cfg = {};
    try {
      fs.readFileSync(cfgPath, 'utf8').split('\n').forEach(line => {
        const t = line.trim();
        if (!t || t.startsWith('#')) return;
        const m = t.match(/^([\w.]+)\s*:\s*(.+)$/);
        if (!m) return;
        const keys = m[1].split('.');
        let obj = cfg;
        for (let i = 0; i < keys.length - 1; i++) {
          obj[keys[i]] = obj[keys[i]] || {};
          obj = obj[keys[i]];
        }
        obj[keys[keys.length - 1]] = m[2].trim();
      });
    } catch(e) {
      console.warn('[Vault] Could not read luxaura.config:', e.message);
    }
    return cfg;
  }

  // ─── Load vault modules from depot/vault/ ───────────────────────────────────

  loadVaultModules() {
    if (!fs.existsSync(this.vaultDir)) return;
    const files = fs.readdirSync(this.vaultDir).filter(f => f.endsWith('.js'));
    for (const file of files) {
      const filePath = path.join(this.vaultDir, file);
      try {
        // Clear require cache so hot-reload works
        delete require.cache[require.resolve(filePath)];
        const mod = require(filePath);
        for (const [key, fn] of Object.entries(mod)) {
          if (typeof fn === 'function') {
            this._actions[key] = fn;
          }
        }
      } catch(e) {
        console.error(`[Vault] Failed to load ${file}: ${e.message}`);
        console.error(`  → Check depot/vault/${file} for syntax errors`);
      }
    }

    // Also load from services/ directory
    const servicesDir = path.join(this.rootDir, 'services');
    if (fs.existsSync(servicesDir)) {
      const serviceFiles = fs.readdirSync(servicesDir).filter(f => f.endsWith('.js'));
      for (const file of serviceFiles) {
        const filePath = path.join(servicesDir, file);
        try {
          delete require.cache[require.resolve(filePath)];
          const mod = require(filePath);
          for (const [key, fn] of Object.entries(mod)) {
            if (typeof fn === 'function') {
              this._actions[key] = fn;
            }
          }
        } catch(e) {
          console.error(`[Vault] Failed to load service ${file}: ${e.message}`);
        }
      }
    }
  }

  registerAction(name, fn) {
    this._actions[name] = fn;
  }

  // ─── Middleware ──────────────────────────────────────────────────────────────

  _setup() {
    this._app.use(express.json({ limit: '10mb' }));

    // Security headers
    this._app.use((req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      next();
    });

    // Static files from depot/public/
    this._app.use(express.static(this.publicDir));

    // ── Vault endpoint ────────────────────────────────────────────────────────
    this._app.post('/__lux_vault__', async (req, res) => {
      // CSRF check
      const token = req.headers['x-lux-token'];
      if (!token || typeof token !== 'string' || token.length < 8) {
        return res.status(403).json({ error: 'Missing or invalid X-Lux-Token header' });
      }

      const { action, args } = req.body;

      if (!action || typeof action !== 'string') {
        return res.status(400).json({ error: 'Request body must include an "action" string' });
      }

      const fn = this._actions[action];
      if (!fn) {
        const available = Object.keys(this._actions);
        return res.status(404).json({
          error: `Vault action "${action}" not found`,
          available: available.length ? available : ['(none loaded yet)'],
          hint: 'Define this action in a .lux vault block or services/*.js file'
        });
      }

      // Sanitize string inputs
      const safeArgs = (args || []).map(a =>
        typeof a === 'string' ? a.replace(/[<>]/g, '') : a
      );

      try {
        const result = await fn(...safeArgs);
        res.json({ ok: true, result });
      } catch(e) {
        console.error(`[Vault] Error in action "${action}":`, e.message);
        res.status(500).json({ error: `Vault action "${action}" threw: ${e.message}` });
      }
    });

    // Headless proxy
    if (this._config.mode === 'headless') {
      const target = this._config['proxy.target'] || this._config.proxy;
      if (target) {
        try {
          const { createProxyMiddleware } = require('http-proxy-middleware');
          this._app.use('/api', createProxyMiddleware({
            target, changeOrigin: true,
            pathRewrite: { '^/api': '' },
          }));
        } catch(e) {
          console.warn('[Vault] Proxy setup failed (http-proxy-middleware missing?):', e.message);
        }
      }
    }

    // SPA fallback — serve index.html for all unmatched routes
    this._app.get('*', (req, res) => {
      const idx = path.join(this.publicDir, 'index.html');
      if (fs.existsSync(idx)) {
        res.sendFile(idx);
      } else {
        res.status(404).send(
          '<pre style="font-family:monospace;padding:2rem">' +
          '[Luxaura] No index.html found in depot/public/\n\n' +
          'Run:  luxaura forge\n' +
          'Or:   luxaura ignite\n' +
          '</pre>'
        );
      }
    });
  }

  // ─── WebSocket (HMR) ────────────────────────────────────────────────────────

  _setupWS() {
    this._wss.on('connection', ws => {
      this._clients.add(ws);
      ws.send(JSON.stringify({ type: 'connected', version: '3.0' }));
      ws.on('close', () => this._clients.delete(ws));
      ws.on('error', () => this._clients.delete(ws));
    });
  }

  triggerHMR(changedFile) {
    const msg = JSON.stringify({ type: 'hmr', file: changedFile, ts: Date.now() });
    for (const ws of this._clients) {
      if (ws.readyState === WS.OPEN) ws.send(msg);
    }
  }

  // ─── Start / Stop ───────────────────────────────────────────────────────────

  start() {
    this._setup();
    this._setupWS();
    this.loadVaultModules();
    return new Promise((resolve, reject) => {
      this._http.listen(this.port, () => resolve(this.port))
               .on('error', err => {
                 if (err.code === 'EADDRINUSE') {
                   reject(new Error(`Port ${this.port} is already in use. Use --port to choose another.`));
                 } else {
                   reject(err);
                 }
               });
    });
  }

  stop() {
    return new Promise(resolve => this._http.close(resolve));
  }
}

module.exports = { VaultServer };
