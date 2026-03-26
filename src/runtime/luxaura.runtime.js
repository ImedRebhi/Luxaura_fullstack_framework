/*!
 * Luxaura Runtime v3.0.0
 *
 * Single source of truth — this file IS ui-kit/luxaura.min.js
 *
 * Public API on window.__Lux__:
 *   .define(name, def)          — register a component
 *   .launch(name, sel, inputs)  — mount a scene into the DOM
 *   .when(el, nodeName, event, fn) — bind events (CSP-safe delegation)
 *   .bind(el, ctx)              — two-way binding for Field nodes
 *   .navigate(url)              — client-side navigation
 *   .flash.ok/warn/fail/info    — notifications
 *   .theme.set/get/toggle       — dark/light theme
 *   .stash.local/session        — storage wrappers
 *   .reach.fetch/send           — external HTTP
 *   .vault                      — secure server tunnel
 *   .gate.enter/leave/whoami    — auth
 *
 * Component definition shape:
 *   {
 *     inputs:  ['prop1', ...],
 *     signals: { key: defaultValue, ... },
 *     render:  function(ctx) { return htmlString; },
 *     mounted: function(el, ctx) { ... }
 *   }
 */
(function(global) {
  'use strict';

  // ─── Utilities ─────────────────────────────────────────────────────────────

  var _uid = 0;
  function nextUid() { return String(++_uid); }

  function deepClone(o) {
    try { return JSON.parse(JSON.stringify(o)); }
    catch(_) { return o; }
  }

  function debounce(fn, ms) {
    var timer;
    return function() {
      var args = arguments, self = this;
      clearTimeout(timer);
      timer = setTimeout(function() { fn.apply(self, args); }, ms);
    };
  }

  function createEl(tag, className) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    return el;
  }

  // ─── Session token (CSRF protection) ───────────────────────────────────────

  function getToken() {
    var tok = null;
    try { tok = sessionStorage.getItem('__lux_tok__'); } catch(_) {}
    if (!tok) {
      var buf = new Uint8Array(16);
      crypto.getRandomValues(buf);
      tok = Array.from(buf).map(function(b) { return b.toString(16).padStart(2,'0'); }).join('');
      try { sessionStorage.setItem('__lux_tok__', tok); } catch(_) {}
    }
    return tok;
  }

  // ─── Signal Store ──────────────────────────────────────────────────────────
  // Reactive data store. When any signal changes, queues a re-render.

  function SignalStore(initial, onChanged) {
    this._data      = deepClone(initial || {});
    this._listeners = onChanged ? [onChanged] : [];
  }

  SignalStore.prototype.get = function(key) {
    return this._data[key];
  };

  SignalStore.prototype.set = function(key, value) {
    this._data[key] = value;
    this._notify();
  };

  SignalStore.prototype._notify = function() {
    var d = this._data;
    this._listeners.forEach(function(fn) { fn(d); });
  };

  // ─── DOM Reconciler ────────────────────────────────────────────────────────
  // Patches the existing DOM to match new HTML — avoids full re-mounts.
  // Uses a <template> element to parse HTML (CSP-safe, no eval).

  function reconcile(container, newHTML) {
    var tpl = document.createElement('template');
    tpl.innerHTML = newHTML;
    patchChildren(container, tpl.content);
  }

  function patchChildren(oldParent, newParent) {
    var oldNodes = Array.from(oldParent.childNodes);
    var newNodes = Array.from(newParent.childNodes);
    var max = Math.max(oldNodes.length, newNodes.length);

    for (var i = 0; i < max; i++) {
      var o = oldNodes[i];
      var n = newNodes[i];

      if (!o && n)  { oldParent.appendChild(n.cloneNode(true)); continue; }
      if (o && !n)  { oldParent.removeChild(o); continue; }

      if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) {
        oldParent.replaceChild(n.cloneNode(true), o); continue;
      }

      if (o.nodeType === 3 /* TEXT_NODE */) {
        if (o.textContent !== n.textContent) o.textContent = n.textContent;
        continue;
      }

      if (o.nodeType === 1 /* ELEMENT_NODE */) {
        // Sync attributes
        var oldAttrs = Array.from(o.attributes);
        var newAttrs = Array.from(n.attributes);
        oldAttrs.forEach(function(a) { if (!n.hasAttribute(a.name)) o.removeAttribute(a.name); });
        newAttrs.forEach(function(a) { if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value); });
        patchChildren(o, n);
      }
    }
  }

  // ─── Vault Tunnel ──────────────────────────────────────────────────────────
  // Calls server-side vault actions via POST to /__lux_vault__.
  // CSRF-protected. Returns a Promise.

  var vault = new Proxy({}, {
    get: function(_, action) {
      return function() {
        var args = Array.from(arguments);
        return fetch('/__lux_vault__', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Lux-Token': getToken()
          },
          body: JSON.stringify({ action: action, args: args })
        }).then(function(r) {
          if (!r.ok) throw new Error('Vault action "' + action + '" failed: HTTP ' + r.status);
          return r.json();
        }).then(function(data) {
          if (data && data.ok !== undefined) return data.result !== undefined ? data.result : data;
          return data;
        });
      };
    }
  });

  // ─── Navigator ─────────────────────────────────────────────────────────────

  var nav = {
    params: {},
    query: {},
    navigate: function(url) {
      history.pushState({}, '', url);
      window.dispatchEvent(new PopStateEvent('popstate'));
      this.scrollToHash();
    },
    scrollToHash: function() {
      var hash = window.location.hash || '';
      if (!hash || hash.length < 2) return;
      var id = hash.slice(1);
      var target = document.getElementById(id);
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    _parseQuery: function(search) {
      var q = {};
      new URLSearchParams(search).forEach(function(v, k) { q[k] = v; });
      return q;
    },
    _boot: function() {
      var self = this;
      this.query = this._parseQuery(location.search);
      window.addEventListener('popstate', function() {
        self.query = self._parseQuery(location.search);
        self.scrollToHash();
      });
      window.addEventListener('hashchange', function() {
        self.scrollToHash();
      });
    }
  };

  var ribbonMenu = {
    _mobile: false,
    syncAll: function() {
      var ribbons = document.querySelectorAll('.lux-ribbon');
      for (var i = 0; i < ribbons.length; i++) this.syncRibbon(ribbons[i]);
    },
    syncRibbon: function(ribbon) {
      if (!ribbon) return;

      var children = Array.from(ribbon.children || []);
      if (children.length < 2) {
        ribbon.removeAttribute('data-lux-ribbon-ready');
        return;
      }

      var brand = children[0];
      var panel = ribbon.querySelector(':scope > .lux-ribbon-panel');
      if (!panel) {
        panel = children[children.length - 1];
        if (!panel || panel === brand) return;
        panel.classList.add('lux-ribbon-panel');
      }

      var toggle = ribbon.querySelector(':scope > .lux-ribbon-toggle');
      if (!toggle) {
        toggle = createEl('button', 'lux-ribbon-toggle');
        toggle.type = 'button';
        toggle.setAttribute('aria-label', 'Toggle navigation');
        toggle.innerHTML = '<span></span><span></span><span></span>';
        ribbon.insertBefore(toggle, panel);
      }

      if (!ribbon.id) ribbon.id = 'lux-ribbon-' + nextUid();
      panel.id = panel.id || (ribbon.id + '-panel');
      toggle.setAttribute('aria-controls', panel.id);
      ribbon.setAttribute('data-lux-ribbon-ready', 'true');

      if (!toggle.__luxBound) {
        toggle.addEventListener('click', function() {
          if (!ribbonMenu._mobile) return;
          ribbonMenu.setOpen(ribbon, ribbon.getAttribute('data-lux-open') !== 'true');
        });

        panel.addEventListener('click', function(e) {
          if (!ribbonMenu._mobile) return;
          var link = e.target.closest('a, button');
          if (!link) return;
          if (link === toggle) return;
          ribbonMenu.setOpen(ribbon, false);
        });

        toggle.__luxBound = true;
      }

      if (!this._mobile) {
        this.setOpen(ribbon, false);
      } else if (ribbon.getAttribute('data-lux-open') !== 'true') {
        this.setOpen(ribbon, false);
      } else {
        this.setOpen(ribbon, true);
      }
    },
    setOpen: function(ribbon, open) {
      var toggle = ribbon.querySelector(':scope > .lux-ribbon-toggle');
      var panel = ribbon.querySelector(':scope > .lux-ribbon-panel');
      if (!toggle || !panel) return;

      ribbon.setAttribute('data-lux-open', open ? 'true' : 'false');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');

      if (this._mobile) {
        panel.hidden = !open;
      } else {
        panel.hidden = false;
      }
    }
  };

  // ─── Physics Engine ────────────────────────────────────────────────────────
  // Auto-responsive behaviour without media queries.

  var physics = {
    _boot: function() {
      this._adapt();
      window.addEventListener('resize', debounce(this._adapt.bind(this), 100));
    },
    _adapt: function() {
      var width = window.innerWidth;
      var mobile = width < 768;
      var screen = mobile ? 'mobile' : (width < 1100 ? 'tablet' : 'desktop');
      ribbonMenu._mobile = mobile;
      document.documentElement.setAttribute('data-lux-screen', screen);
      var targets = document.querySelectorAll('.lux-trigger, .lux-field, .lux-toggle');
      for (var i = 0; i < targets.length; i++) {
        targets[i].style.minHeight = mobile ? '44px' : '';
        targets[i].style.minWidth  = mobile ? '44px' : '';
      }
      ribbonMenu.syncAll();
    }
  };

  // ─── Flash Notifications ───────────────────────────────────────────────────
  // flash.ok / flash.warn / flash.fail / flash.info

  var _flashDock = null;
  function flashDock() {
    if (!_flashDock) {
      _flashDock = document.createElement('div');
      _flashDock.className = 'lux-flash-dock';
      document.body.appendChild(_flashDock);
    }
    return _flashDock;
  }

  var flash = {
    _show: function(msg, kind, ms) {
      ms = ms || 3500;
      var el = document.createElement('div');
      el.className = 'lux-flash' + (kind ? ' ' + kind : '');
      el.textContent = msg;
      flashDock().appendChild(el);
      setTimeout(function() {
        el.style.opacity   = '0';
        el.style.transform = 'translateX(20px)';
        el.style.transition = 'opacity .3s, transform .3s';
        setTimeout(function() { if (el.parentNode) el.parentNode.removeChild(el); }, 300);
      }, ms);
    },
    ok:   function(msg, ms) { this._show(msg, 'ok',   ms); },
    warn: function(msg, ms) { this._show(msg, 'warn', ms); },
    fail: function(msg, ms) { this._show(msg, 'fail', ms); },
    info: function(msg, ms) { this._show(msg, 'info', ms); }
  };

  // ─── Stash (storage) ───────────────────────────────────────────────────────

  var stash = {
    local: {
      read:  function(k) { try { return localStorage.getItem(k); } catch(_) { return null; } },
      write: function(k, v) { try { localStorage.setItem(k, v); } catch(_) {} },
      drop:  function(k) { try { localStorage.removeItem(k); } catch(_) {} }
    },
    session: {
      read:  function(k) { try { return sessionStorage.getItem(k); } catch(_) { return null; } },
      write: function(k, v) { try { sessionStorage.setItem(k, v); } catch(_) {} },
      drop:  function(k) { try { sessionStorage.removeItem(k); } catch(_) {} }
    }
  };

  // ─── Reach (HTTP) ──────────────────────────────────────────────────────────

  var reach = {
    fetch: function(url, opts) {
      return window.fetch(url, opts || {}).then(function(r) { return r.json(); });
    },
    send: function(url, body, opts) {
      opts = opts || {};
      return window.fetch(url, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {}),
        body: JSON.stringify(body)
      }).then(function(r) { return r.json(); });
    }
  };

  // ─── Gate (auth) ───────────────────────────────────────────────────────────

  var gate = {
    enter:  function(creds)  { return vault.login(creds); },
    leave:  function()       { return vault.logout(); },
    whoami: function()       { return vault.currentUser(); }
  };

  // ─── Theme ─────────────────────────────────────────────────────────────────

  var theme = {
    set: function(t) {
      document.documentElement.setAttribute('data-theme', t);
      stash.local.write('lux-theme', t);
    },
    get: function() { return stash.local.read('lux-theme') || 'dark'; },
    toggle: function() { this.set(this.get() === 'dark' ? 'light' : 'dark'); }
  };

  // ─── Context (Scene instance) ──────────────────────────────────────────────
  // One Context per mounted component.

  function Context(def, inputs) {
    var self      = this;
    this._uid     = nextUid();
    this._def     = def;
    this._inputDefaults = deepClone(def.inputDefaults || {});
    this._inputs  = inputs || {};
    this._signals = new SignalStore(deepClone(def.signals || {}), function() { self._queue(); });
    this._el      = null;
    this._pending = false;
    this._children = {};

    // Public API available inside render() and mounted()
    this.vault   = vault;
    this.nav     = nav;
    this.reach   = reach;
    this.gate    = gate;
    this.stash   = stash;
    this.flash   = flash;
    this.theme   = theme;
  }

  // get: reads inputs first, then signals
  Context.prototype.get = function(key) {
    if (Object.prototype.hasOwnProperty.call(this._inputs, key)) return this._inputs[key];
    if (Object.prototype.hasOwnProperty.call(this._inputDefaults, key)) return this._inputDefaults[key];
    return this._signals.get(key);
  };

  // signal: writes a reactive signal → triggers re-render
  Context.prototype.signal = function(key, value) {
    this._signals.set(key, value);
  };

  // Queue a re-render on the next animation frame (batches rapid changes)
  Context.prototype._queue = function() {
    if (this._pending) return;
    this._pending = true;
    var self = this;
    requestAnimationFrame(function() {
      self._pending = false;
      self._update();
    });
  };

  Context.prototype._update = function() {
    if (!this._el) return;
    try {
      var html = this._def.render(this);
      reconcile(this._el, html);
      Lux._mountChildren(this._el, this);
      ribbonMenu.syncAll();
      nav.scrollToHash();
    } catch(e) {
      console.error('[Luxaura] Render error in "' + (this._def._name || '?') + '":', e.message);
    }
  };

  Context.prototype.launch = function(selector) {
    var el = typeof selector === 'string' ? document.querySelector(selector) : selector;
    if (!el) throw new Error('[Luxaura] launch(): target not found: "' + selector + '"');
    this._el = el;
    try {
      var html = this._def.render(this);
      if (el.innerHTML !== html) {
        reconcile(el, html);
      }
    } catch(e) {
      el.innerHTML = '<pre style="color:red;padding:1rem">[Luxaura] Render error: ' + e.message + '</pre>';
      console.error('[Luxaura] Render error:', e);
      return this;
    }
    el.__luxCtx__ = this;
    Lux._mountChildren(el, this);
    ribbonMenu.syncAll();
    nav.scrollToHash();
    if (typeof this._def.mounted === 'function') {
      try {
        this._def.mounted(el, this);
      } catch(e) {
        console.error('[Luxaura] mounted() error in "' + (this._def._name || '?') + '":', e.message);
      }
    }
    return this;
  };

  // ─── Registry ──────────────────────────────────────────────────────────────

  var _registry = {};

  // ─── Core Luxaura API ──────────────────────────────────────────────────────

  var Lux = {
    version: '3.0.0',

    // Register a component definition
    define: function(name, def) {
      if (!def || typeof def.render !== 'function') {
        console.error('[Luxaura] define("' + name + '"): definition must have a render function.');
        return this;
      }
      def._name = name;
      _registry[name] = def;
      return this;
    },

    // Mount a named scene into a DOM selector
    launch: function(name, selector, inputs) {
      var def = _registry[name];
      if (!def) {
        var msg = '[Luxaura] launch(): component "' + name + '" not defined. '
                + 'Registered components: [' + Object.keys(_registry).join(', ') + ']';
        console.error(msg);
        var el = document.querySelector(selector);
        if (el) el.innerHTML = '<pre style="color:red;padding:1rem">' + msg + '</pre>';
        return null;
      }
      return new Context(def, inputs || {}).launch(selector);
    },

    renderComponent: function(name, inputs, parentCtx, nodeKey) {
      var def = _registry[name];
      if (!def) {
        return '<div data-lux-key="' + nodeKey + '"><pre style="color:red;padding:1rem">[Luxaura] Component "' + name + '" not defined.</pre></div>';
      }

      var child = parentCtx && parentCtx._children ? parentCtx._children[nodeKey] : null;
      if (!child || child._def !== def) {
        child = new Context(def, inputs || {});
        if (parentCtx && parentCtx._children) parentCtx._children[nodeKey] = child;
      } else {
        child._inputs = inputs || {};
      }

      return '<div class="lux-component-host" data-lux-component="' + name + '" data-lux-key="' + nodeKey + '">' + def.render(child) + '</div>';
    },

    _mountChildren: function(container, parentCtx) {
      if (!container || !parentCtx) return;
      var hosts = Array.from(container.querySelectorAll('[data-lux-component]'));
      hosts.forEach(function(host) {
        var nodeKey = host.getAttribute('data-lux-key');
        var name = host.getAttribute('data-lux-component');
        var child = parentCtx._children && parentCtx._children[nodeKey];
        var def = _registry[name];
        if (!def || !child) return;

        var needsMount = child._el !== host;
        child._el = host;
        host.__luxCtx__ = child;

        if (needsMount && typeof child._def.mounted === 'function') {
          try {
            child._def.mounted(host, child);
          } catch (e) {
            console.error('[Luxaura] mounted() error in nested component "' + (child._def._name || '?') + '":', e.message);
          }
        }

        Lux._mountChildren(host, child);
      });
    },

    // Bind a "when" event to rendered nodes by node name
    // Uses event delegation — CSP-safe, no inline handlers
    when: function(container, nodeKey, eventName, handler) {
      container.addEventListener(eventName, function(e) {
        var target = e.target.closest('[data-lux-key="' + nodeKey + '"]');
        if (!target) return;
        var ctx = container.__luxCtx__ || null;
        if (typeof handler !== 'function') return;
        var result = handler(ctx, e);
        if (result && typeof result.then === 'function') {
          result.catch(function(err) {
            console.error('[Luxaura] Error in node ' + nodeKey + '.' + eventName + ' handler:', err.message || err);
          });
        }
      });
    },

    // Two-way field binding: updates ctx.signal(key) on input events
    bind: function(container, ctx) {
      container.addEventListener('input', function(e) {
        var key = e.target.getAttribute('data-lux-bind');
        if (key && ctx) ctx.signal(key, e.target.value);
      });
    },

    // Shorthand navigate
    navigate: function(url) { nav.navigate(url); },

    // Sub-APIs
    flash:   flash,
    theme:   theme,
    stash:   stash,
    reach:   reach,
    vault:   vault,
    gate:    gate,
    nav:     nav,

    _boot: function() {
      nav._boot();
      physics._boot();
      ribbonMenu.syncAll();
      // Apply saved theme before first paint
      var saved = stash.local.read('lux-theme');
      if (saved) document.documentElement.setAttribute('data-theme', saved);
    }
  };

  // Boot when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() { Lux._boot(); });
  } else {
    Lux._boot();
  }

  global.__Lux__ = Lux;

})(window);
