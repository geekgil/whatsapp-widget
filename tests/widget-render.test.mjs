import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WIDGET_PATH = path.resolve(__dirname, '../widget/widget_wpp.html');

class FakeNode {
  constructor(tagName, text = null) {
    this.tagName = tagName;
    this._text = text;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this.className = '';
    this.id = '';
    this.type = '';
    this.disabled = false;
    this.parentNode = null;
  }

  get textContent() {
    if (this.tagName === '#text') return this._text ?? '';
    return this.children.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    if (this.tagName === '#text') {
      this._text = val == null ? '' : String(val);
      return;
    }
    this.children = [];
    const str = val == null ? '' : String(val);
    if (str.length > 0) {
      this.appendChild(new FakeNode('#text', str));
    }
  }

  set innerHTML(_val) {
    throw new Error('innerHTML is forbidden by INV-4');
  }

  set outerHTML(_val) {
    throw new Error('outerHTML is forbidden by INV-4');
  }

  insertAdjacentHTML() {
    throw new Error('insertAdjacentHTML is forbidden by INV-4');
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  setAttribute(name, value) {
    if (String(name).toLowerCase().startsWith('on')) {
      throw new Error(`Inline event handler attribute forbidden: ${name}`);
    }
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  click() {
    if (this.disabled) return;
    for (const fn of this.listeners.get('click') ?? []) {
      fn({ currentTarget: this, target: this, preventDefault: () => {} });
    }
  }

  queryAll(predicate, acc = []) {
    if (predicate(this)) acc.push(this);
    for (const child of this.children) {
      if (child.tagName !== '#text') {
        child.queryAll(predicate, acc);
      }
    }
    return acc;
  }
}

export function mountWidgetFragment(options = {}) {
  const html = fs.readFileSync(WIDGET_PATH, 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(scriptMatch, 'widget_wpp.html must contain a <script> block');

  const root = new FakeNode('div');
  root.className = 'pb-wpp-root';
  const bar = new FakeNode('div');
  bar.id = 'pb-wpp-bar';
  bar.className = 'pb-wpp-bar';
  bar.setAttribute('aria-live', 'polite');
  const list = new FakeNode('div');
  list.id = 'pb-wpp-list';
  list.className = 'pb-wpp-list';
  root.appendChild(bar);
  root.appendChild(list);

  const byId = new Map([
    ['pb-wpp-bar', bar],
    ['pb-wpp-list', list],
  ]);

  const pushListeners = [];
  const runCalls = [];
  const timers = [];

  const phonebox = {
    data: options.initialData ? { push: options.initialData } : {},
    on(kind, fn) {
      if (kind === 'push') {
        pushListeners.push(fn);
        if (this.data.push !== undefined) {
          fn(this.data.push);
        }
      }
    },
    run(id, value) {
      runCalls.push({ id, value });
    },
  };

  const document = {
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => new FakeNode(String(tag).toLowerCase()),
    createTextNode: (text) => new FakeNode('#text', String(text)),
  };

  const setTimeoutStub =
    options.setTimeoutFn ??
    ((fn, delay) => {
      const handle = { fn, delay, cleared: false };
      timers.push(handle);
      return handle;
    });
  const clearTimeoutStub =
    options.clearTimeoutFn ??
    ((handle) => {
      if (handle) handle.cleared = true;
    });

  const windowObj = {
    phonebox,
    document,
    setTimeout: setTimeoutStub,
    clearTimeout: clearTimeoutStub,
  };

  const context = vm.createContext({
    window: windowObj,
    document,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Math,
    setTimeout: setTimeoutStub,
    clearTimeout: clearTimeoutStub,
  });

  vm.runInContext(scriptMatch[1], context, { filename: 'widget_wpp.html' });

  return {
    html,
    root,
    bar,
    list,
    runCalls,
    timers,
    emitPush(pushMap) {
      phonebox.data.push = pushMap;
      for (const fn of pushListeners) {
        fn(pushMap);
      }
    },
  };
}

describe('widget Custom HTML fragment & XSS-safe push rendering (Story 2.1)', () => {
  it('E02-REQ-01: omits document wrappers and declares overflow-y: auto and touch-action: pan-y on .pb-wpp-list', () => {
    const html = fs.readFileSync(WIDGET_PATH, 'utf8');
    assert.equal(/<!doctype/i.test(html), false);
    assert.equal(/<html[\s>]/i.test(html), false);
    assert.equal(/<head[\s>]/i.test(html), false);
    assert.equal(/<body[\s>]/i.test(html), false);

    const listRuleMatch = html.match(/\.pb-wpp-list\s*\{([^}]*)\}/);
    assert.ok(listRuleMatch, '.pb-wpp-list CSS rule must exist');
    assert.match(listRuleMatch[1], /overflow-y\s*:\s*auto/);
    assert.match(listRuleMatch[1], /touch-action\s*:\s*pan-y/);
  });

  it('E02-REQ-02, E02-REQ-03 & E02-REQ-04: subscribes to phonebox.on("push") and renders exact EXPERIENCE.md states', () => {
    const mounted = mountWidgetFragment();

    // Initial waiting state before any push envelope arrives
    assert.equal(mounted.bar.textContent, 'Aguardando dados do PhoneBox...');
    assert.equal(mounted.list.textContent, 'Aguardando dados do PhoneBox...');

    // Connected + empty items
    mounted.emitPush({
      whatsapp_recentes: {
        data: { status: 'connected', items: [] },
        at: 1_700_000_000_000,
      },
    });
    assert.equal(mounted.bar.className, 'pb-wpp-bar connected');
    assert.equal(mounted.bar.textContent, 'WhatsApp conectado');
    assert.equal(mounted.list.textContent, 'Nenhuma conversa recente.');

    // Connected with unread badge
    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          items: [
            {
              chatId: 12,
              name: 'João Silva',
              lastMessage: 'Consegue revisar o PR?',
              unread: true,
              timestamp: 1_700_000_100_000,
              isGroup: false,
              hasPhone: true,
            },
            {
              chatId: 11,
              name: 'Ana',
              lastMessage: 'Até mais!',
              unread: true,
              timestamp: 1_700_000_050_000,
              isGroup: false,
              hasPhone: true,
            },
          ],
        },
      },
    });
    assert.match(mounted.bar.textContent, /WhatsApp conectado/);
    assert.match(mounted.bar.textContent, /2 não lidas/);

    // Reconnecting
    mounted.emitPush({
      whatsapp_recentes: {
        data: { status: 'reconnecting', items: [] },
      },
    });
    assert.equal(mounted.bar.className, 'pb-wpp-bar reconnecting');
    assert.equal(mounted.bar.textContent, 'Reconectando ao WhatsApp...');

    // QR Required
    mounted.emitPush({
      whatsapp_recentes: {
        data: { status: 'qr_required', items: [] },
      },
    });
    assert.equal(mounted.bar.className, 'pb-wpp-bar qr_required');
    assert.equal(mounted.bar.textContent, 'Pareie no terminal (QR Code)');

    // Logged Out
    mounted.emitPush({
      whatsapp_recentes: {
        data: { status: 'logged_out', items: [] },
      },
    });
    assert.equal(mounted.bar.className, 'pb-wpp-bar logged_out');
    assert.equal(mounted.bar.textContent, 'Sessão desconectada. Reautentique no PC.');
  });

  it('E02-REQ-05 & INV-4: renders malicious HTML payloads literally via textContent without executing or parsing HTML', () => {
    const xssPayload = '<img src=x onerror="window.phonebox.run(\'responder-wpp\',101)">';
    const mounted = mountWidgetFragment();

    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          items: [
            {
              chatId: 7,
              name: xssPayload,
              lastMessage: `<script>alert(1)</script> ${xssPayload}`,
              unread: true,
              timestamp: 1_700_000_200_000,
              isGroup: false,
              hasPhone: true,
            },
          ],
        },
      },
    });

    const cards = mounted.list.queryAll((n) => n.className.startsWith('chat-card'));
    assert.equal(cards.length, 1);
    assert.equal(cards[0].dataset.chatId, '7');

    // Zero <img or <script elements created anywhere in the DOM tree
    const dangerousTags = mounted.list.queryAll(
      (n) => n.tagName === 'img' || n.tagName === 'script',
    );
    assert.equal(dangerousTags.length, 0);

    const nameNode = cards[0].queryAll((n) => n.className === 'name')[0];
    const msgNode = cards[0].queryAll((n) => n.className === 'msg')[0];
    assert.equal(nameNode.textContent, xssPayload);
    assert.equal(msgNode.textContent, `<script>alert(1)</script> ${xssPayload}`);
    assert.equal(mounted.runCalls.length, 0);
  });
});
