import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { encodeReply } from '../src/codec.mjs';
import {
  CLEAR_ALL_REPLY_ID,
  DEFAULT_QUICK_REPLIES,
  DISMISS_REPLY_ID,
  MAX_CHAT_ID,
  PUSH_KEY,
} from '../src/config.mjs';
import { AI_SUGGEST_CHOICE_IDS, AI_SUGGEST_TRIGGER_ID } from '../src/llm-suggest.mjs';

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
    this.style = {};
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

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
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

  dispatch(type, evt = {}) {
    for (const fn of this.listeners.get(type) ?? []) {
      fn({ currentTarget: this, target: this, preventDefault: () => {}, stopPropagation: () => {}, ...evt });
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

function extractWidgetDefaultQuickReplies(html) {
  const match = html.match(/const\s+DEFAULT_QUICK_REPLIES\s*=\s*(\[[\s\S]*?\]);/);
  assert.ok(match, 'DEFAULT_QUICK_REPLIES array must exist in widget_wpp.html');
  return JSON.parse(JSON.stringify(vm.runInNewContext(`(${match[1]})`)));
}

function extractWidgetAiConstants(html) {
  const triggerMatch = html.match(/const\s+AI_SUGGEST_TRIGGER_ID\s*=\s*(\d+);/);
  const choicesMatch = html.match(/const\s+AI_SUGGEST_CHOICE_IDS\s*=\s*(\[[^\]]+\]);/);
  assert.ok(triggerMatch, 'AI_SUGGEST_TRIGGER_ID must exist in widget_wpp.html');
  assert.ok(choicesMatch, 'AI_SUGGEST_CHOICE_IDS must exist in widget_wpp.html');
  return {
    triggerId: Number(triggerMatch[1]),
    choiceIds: JSON.parse(JSON.stringify(vm.runInNewContext(`(${choicesMatch[1]})`))),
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

    assert.equal(mounted.bar.textContent, 'Aguardando dados do PhoneBox...');
    assert.equal(mounted.list.textContent, 'Aguardando dados do PhoneBox...');

    mounted.emitPush({
      whatsapp_recentes: {
        data: { status: 'connected', items: [] },
        at: 1_700_000_000_000,
      },
    });
    assert.equal(mounted.bar.className, 'pb-wpp-bar connected');
    assert.equal(mounted.bar.textContent, 'WhatsApp conectado');
    assert.equal(mounted.list.textContent, 'Nenhuma conversa recente.');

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

    mounted.emitPush({ whatsapp_recentes: { data: { status: 'reconnecting', items: [] } } });
    assert.equal(mounted.bar.className, 'pb-wpp-bar reconnecting');
    assert.equal(mounted.bar.textContent, 'Reconectando ao WhatsApp...');

    mounted.emitPush({ whatsapp_recentes: { data: { status: 'qr_required', items: [] } } });
    assert.equal(mounted.bar.className, 'pb-wpp-bar qr_required');
    assert.equal(mounted.bar.textContent, 'Pareie no terminal (QR Code)');

    mounted.emitPush({ whatsapp_recentes: { data: { status: 'logged_out', items: [] } } });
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

describe('widget consistency & action dispatch (Story 2.2)', () => {
  it('E02-REQ-09: enforces zero XSS sinks/wrappers, hyphenated shortcut IDs, and DEFAULT_QUICK_REPLIES parity with src/config.mjs', () => {
    const html = fs.readFileSync(WIDGET_PATH, 'utf8');

    assert.equal(/\binnerHTML\b/.test(html), false, 'innerHTML is forbidden');
    assert.equal(/\bouterHTML\b/.test(html), false, 'outerHTML is forbidden');
    assert.equal(/\binsertAdjacentHTML\b/.test(html), false, 'insertAdjacentHTML is forbidden');
    assert.equal(/\bdocument\.write\b/.test(html), false, 'document.write is forbidden');
    assert.equal(/<[a-z][^>]*\bon[a-z]+\s*=/i.test(html), false, 'inline on* attributes are forbidden');
    assert.equal(/<!doctype/i.test(html), false, '<!DOCTYPE> wrapper is forbidden');
    assert.equal(/<html[\s>]/i.test(html), false, '<html> wrapper is forbidden');
    assert.equal(/<head[\s>]/i.test(html), false, '<head> wrapper is forbidden');
    assert.equal(/<body[\s>]/i.test(html), false, '<body> wrapper is forbidden');
    assert.equal(/phonebox:data/.test(html), false, 'non-existent phonebox:data event is forbidden');
    assert.equal(/abrir_wpp|responder_wpp/.test(html), false, 'underscore shortcut IDs are forbidden');
    assert.equal(/8766/.test(html), false, 'port 8766 reference is forbidden');

    assert.equal(html.includes("'abrir-wpp'"), true);
    assert.equal(html.includes("'responder-wpp'"), true);
    assert.equal(html.includes(PUSH_KEY), true);
    assert.equal(html.includes(String(MAX_CHAT_ID)), true);

    const widgetReplies = extractWidgetDefaultQuickReplies(html);
    assert.deepEqual(widgetReplies, DEFAULT_QUICK_REPLIES);

    const widgetAi = extractWidgetAiConstants(html);
    assert.equal(widgetAi.triggerId, AI_SUGGEST_TRIGGER_ID);
    assert.deepEqual(widgetAi.choiceIds, AI_SUGGEST_CHOICE_IDS);

    const clearAllMatch = html.match(/const\s+CLEAR_ALL_REPLY_ID\s*=\s*(\d+);/);
    assert.ok(clearAllMatch, 'CLEAR_ALL_REPLY_ID must exist in widget_wpp.html');
    assert.equal(Number(clearAllMatch[1]), CLEAR_ALL_REPLY_ID);

    const dismissMatch = html.match(/const\s+DISMISS_REPLY_ID\s*=\s*(\d+);/);
    assert.ok(dismissMatch, 'DISMISS_REPLY_ID must exist in widget_wpp.html');
    assert.equal(Number(dismissMatch[1]), DISMISS_REPLY_ID);
  });

  it('E02-REQ-06 & E02-REQ-07: triggers abrir-wpp (chatId) and responder-wpp (chatId*100+replyId) with 1500ms visual debounce and reorder immunity', () => {
    const mounted = mountWidgetFragment();

    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          quickReplies: DEFAULT_QUICK_REPLIES,
          items: [
            {
              chatId: 12,
              name: 'João Silva',
              lastMessage: 'Revisa o PR?',
              unread: true,
              timestamp: 1_700_000_100_000,
              isGroup: false,
              hasPhone: true,
            },
            {
              chatId: 5,
              name: 'Maria',
              lastMessage: 'Oi!',
              unread: false,
              timestamp: 1_700_000_050_000,
              isGroup: false,
              hasPhone: false,
            },
          ],
        },
      },
    });

    const cards = mounted.list.queryAll((n) => n.className.startsWith('chat-card'));
    assert.equal(cards.length, 2);

    const openBtn12 = cards[0].queryAll((n) => n.className === 'chat-open')[0];
    openBtn12.click();
    assert.deepEqual(mounted.runCalls, [{ id: 'abrir-wpp', value: 12 }]);

    const replyBtns12 = cards[0].queryAll((n) => n.className === 'btn-reply');
    assert.equal(replyBtns12.length, 4);
    const firstReplyBtn = replyBtns12[0];

    firstReplyBtn.click();
    assert.equal(mounted.runCalls.length, 2);
    assert.deepEqual(mounted.runCalls[1], {
      id: 'responder-wpp',
      value: encodeReply(12, 1),
    });
    assert.equal(firstReplyBtn.disabled, true);
    assert.equal(firstReplyBtn.dataset.sending, '1');
    assert.equal(firstReplyBtn.textContent, 'Enviando...');
    assert.equal(mounted.timers.length, 1);
    assert.equal(mounted.timers[0].delay, 1500);

    // Double-tap while disabled does not send a duplicate command
    firstReplyBtn.click();
    assert.equal(mounted.runCalls.length, 2);

    // After 1500ms timer fires, button restores label and enabled state
    mounted.timers[0].fn();
    assert.equal(firstReplyBtn.disabled, false);
    assert.equal(firstReplyBtn.dataset.sending, undefined);
    assert.equal(firstReplyBtn.textContent, 'Já respondo');

    // Reorder immunity: new message shifts João to index 1, clicking João's reply still encodes chatId=12
    firstReplyBtn.click();
    const activeTimerBeforePush = mounted.timers[1];
    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          quickReplies: DEFAULT_QUICK_REPLIES,
          items: [
            {
              chatId: 19,
              name: 'Novo Topo',
              lastMessage: 'Cheguei no topo',
              unread: true,
              timestamp: 1_700_000_200_000,
              isGroup: false,
              hasPhone: true,
            },
            {
              chatId: 12,
              name: 'João Silva',
              lastMessage: 'Revisa o PR?',
              unread: true,
              timestamp: 1_700_000_100_000,
              isGroup: false,
              hasPhone: true,
            },
          ],
        },
      },
    });
    assert.equal(activeTimerBeforePush.cleared, true);
    const reorderedCards = mounted.list.queryAll((n) => n.className.startsWith('chat-card'));
    const joaoShiftedReplyBtn = reorderedCards[1].queryAll((n) => n.className === 'btn-reply')[1];
    joaoShiftedReplyBtn.click();
    assert.deepEqual(mounted.runCalls.at(-1), {
      id: 'responder-wpp',
      value: encodeReply(12, 2),
    });
  });

  it('E02-REQ-08: disables all quick-reply buttons when disconnected while keeping abrir-wpp enabled only when hasPhone is true', () => {
    const mounted = mountWidgetFragment();

    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'reconnecting',
          quickReplies: DEFAULT_QUICK_REPLIES,
          items: [
            {
              chatId: 12,
              name: 'João (com E.164)',
              lastMessage: 'Alô',
              unread: true,
              timestamp: 1_700_000_100_000,
              isGroup: false,
              hasPhone: true,
            },
            {
              chatId: 13,
              name: 'Contato LID sem phone',
              lastMessage: 'Oi',
              unread: true,
              timestamp: 1_700_000_090_000,
              isGroup: false,
              hasPhone: false,
            },
          ],
        },
      },
    });

    const cards = mounted.list.queryAll((n) => n.className.startsWith('chat-card'));
    const openWithPhone = cards[0].queryAll((n) => n.className === 'chat-open')[0];
    const openWithoutPhone = cards[1].queryAll((n) => n.className === 'chat-open')[0];
    const allReplies = mounted.list.queryAll((n) => n.className === 'btn-reply');

    assert.equal(openWithPhone.disabled, false);
    assert.equal(openWithoutPhone.disabled, true);
    assert.equal(allReplies.length, 8);
    assert.equal(allReplies.every((btn) => btn.disabled === true), true);

    allReplies[0].click();
    openWithoutPhone.click();
    assert.equal(mounted.runCalls.length, 0);

    openWithPhone.click();
    assert.deepEqual(mounted.runCalls, [{ id: 'abrir-wpp', value: 12 }]);
  });
});

describe('widget opt-in AI suggestions UI & XSS safety (Story 4.2)', () => {
  it('E04-REQ-06: hides ✨ Sugerir and aiSuggestions completely when aiEnabled is false or absent', () => {
    const mounted = mountWidgetFragment();

    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          aiEnabled: false,
          items: [
            {
              chatId: 4,
              name: 'Carlos',
              lastMessage: 'Tudo certo?',
              unread: true,
              timestamp: 1_700_000_100_000,
              isGroup: false,
              hasPhone: true,
              aiSuggestions: ['Não deve aparecer'],
            },
          ],
        },
      },
    });

    const suggestBtns = mounted.list.queryAll((n) => n.className.includes('btn-suggest'));
    const aiBoxes = mounted.list.queryAll((n) => n.className === 'ai-suggestions');
    assert.equal(suggestBtns.length, 0);
    assert.equal(aiBoxes.length, 0);
  });

  it('E04-REQ-06 & INV-4: shows ✨ Sugerir (90 -> Gerando...) when aiEnabled=true and renders 3 XSS-safe AI choices (91..93) via textContent', () => {
    const mounted = mountWidgetFragment();
    const xssSuggestion = '<img src=x onerror=alert(1)> Combinado!';

    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          aiEnabled: true,
          items: [
            {
              chatId: 12,
              name: 'João',
              lastMessage: 'Fechamos às 16h?',
              unread: true,
              timestamp: 1_700_000_100_000,
              isGroup: false,
              hasPhone: true,
            },
          ],
        },
      },
    });

    const suggestBtns = mounted.list.queryAll((n) => n.className.includes('btn-suggest'));
    assert.equal(suggestBtns.length, 1);
    assert.equal(suggestBtns[0].textContent, '✨ Sugerir');

    // Tap ✨ Sugerir -> encodes 12 * 100 + 90 = 1290 and locks with "Gerando..."
    suggestBtns[0].click();
    assert.deepEqual(mounted.runCalls, [
      { id: 'responder-wpp', value: encodeReply(12, AI_SUGGEST_TRIGGER_ID) },
    ]);
    assert.equal(suggestBtns[0].disabled, true);
    assert.equal(suggestBtns[0].dataset.generating, '1');
    assert.equal(suggestBtns[0].textContent, 'Gerando...');

    // Bridge pushes generated aiSuggestions (including malicious HTML string from LLM)
    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          aiEnabled: true,
          items: [
            {
              chatId: 12,
              name: 'João',
              lastMessage: 'Fechamos às 16h?',
              unread: true,
              timestamp: 1_700_000_100_000,
              isGroup: false,
              hasPhone: true,
              aiSuggestions: [xssSuggestion, 'Pode ser às 16h30?', 'Fechado, até já!'],
            },
          ],
        },
      },
    });

    // Zero <img> or <script> tags parsed from LLM output
    const dangerousNodes = mounted.list.queryAll(
      (n) => n.tagName === 'img' || n.tagName === 'script',
    );
    assert.equal(dangerousNodes.length, 0);

    const choiceBtns = mounted.list.queryAll((n) => n.className.includes('btn-ai-choice'));
    assert.equal(choiceBtns.length, 3);
    assert.equal(choiceBtns[0].textContent, xssSuggestion);
    assert.equal(choiceBtns[1].textContent, 'Pode ser às 16h30?');
    assert.equal(choiceBtns[2].textContent, 'Fechado, até já!');

    // Tap first AI choice -> encodes 12 * 100 + 91 = 1291 and shows "Enviando..."
    choiceBtns[0].click();
    assert.deepEqual(mounted.runCalls.at(-1), {
      id: 'responder-wpp',
      value: encodeReply(12, 91),
    });
    assert.equal(choiceBtns[0].disabled, true);
    assert.equal(choiceBtns[0].textContent, 'Enviando...');

    // Tap third AI choice -> encodes 12 * 100 + 93 = 1293
    choiceBtns[2].click();
    assert.deepEqual(mounted.runCalls.at(-1), {
      id: 'responder-wpp',
      value: encodeReply(12, 93),
    });
  });
});

describe('widget swipe-to-dismiss interaction (replyId 98)', () => {
  it('dispatches responder-wpp with chatId*100+98 on horizontal swipe >= 72px and ignores vertical scroll or short swipes', () => {
    const mounted = mountWidgetFragment();

    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          items: [
            {
              chatId: 15,
              name: 'Grupo Teste',
              lastMessage: 'Mensagem antiga',
              unread: false,
              timestamp: 1_700_000_100_000,
              isGroup: true,
              hasPhone: false,
            },
          ],
        },
      },
    });

    const card = mounted.list.queryAll((n) => n.className.startsWith('chat-card'))[0];

    // Vertical scroll must NOT dismiss
    card.dispatch('touchstart', { touches: [{ clientX: 150, clientY: 100 }] });
    card.dispatch('touchmove', { touches: [{ clientX: 140, clientY: 220 }] });
    card.dispatch('touchend');
    assert.equal(mounted.runCalls.length, 0);

    // Short horizontal drag (< 72px) snaps back without dismissing
    card.dispatch('touchstart', { touches: [{ clientX: 150, clientY: 100 }] });
    card.dispatch('touchmove', { touches: [{ clientX: 110, clientY: 102 }] });
    card.dispatch('touchend');
    assert.equal(mounted.runCalls.length, 0);

    // Full horizontal swipe left (-95px) dismisses chatId=15 via replyId=98 (1598)
    card.dispatch('touchstart', { touches: [{ clientX: 200, clientY: 100 }] });
    card.dispatch('touchmove', { touches: [{ clientX: 105, clientY: 104 }] });
    card.dispatch('touchend');
    assert.deepEqual(mounted.runCalls, [
      { id: 'responder-wpp', value: encodeReply(15, DISMISS_REPLY_ID) },
    ]);
  });

  it('shows Limpar button in header when items exist and dispatches replyId=97 (197) on tap', () => {
    const mounted = mountWidgetFragment();
    assert.equal(mounted.bar.queryAll((n) => n.className === 'btn-clear-all').length, 0);

    mounted.emitPush({
      whatsapp_recentes: {
        data: {
          status: 'connected',
          items: [
            {
              chatId: 8,
              name: 'Ana',
              lastMessage: 'Oi',
              unread: true,
              timestamp: 1_700_000_100_000,
              isGroup: false,
              hasPhone: true,
            },
          ],
        },
      },
    });

    const clearBtns = mounted.bar.queryAll((n) => n.className === 'btn-clear-all');
    assert.equal(clearBtns.length, 1);
    assert.equal(clearBtns[0].textContent, 'Limpar');

    clearBtns[0].click();
    assert.deepEqual(mounted.runCalls, [
      { id: 'responder-wpp', value: encodeReply(1, CLEAR_ALL_REPLY_ID) },
    ]);
    assert.equal(mounted.list.textContent, 'Nenhuma conversa recente.');
    assert.equal(mounted.bar.queryAll((n) => n.className === 'btn-clear-all').length, 0);
  });
});
