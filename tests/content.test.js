import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const {
  isValidVideoId,
  extractVideoIdFromHref,
  extractVideoId,
  createWatchLaterPayload,
  initExtension,
} = require('../src/content.js');

/**
 * Lightweight deterministic DOM + MutationObserver mock so tests run natively
 * in Bun with zero npm dependencies.
 */
function createMockEnv() {
  const observers = [];

  class MockEvent {
    constructor(type, opts = {}) {
      this.type = type;
      this.bubbles = Boolean(opts.bubbles);
      this.detail = opts.detail;
      this.defaultPrevented = false;
      this.propagationStopped = false;
      this.immediateStopped = false;
      this.target = null;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
    stopPropagation() {
      this.propagationStopped = true;
    }
    stopImmediatePropagation() {
      this.immediateStopped = true;
    }
  }

  class MockElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.listeners = new Map();
      this.hidden = false;
      this.type = '';
      this.title = '';
      this.className = '';
      this.data = null;
      this.classList = {
        add: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this.className = Array.from(set).join(' ');
        },
        remove: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this.className = Array.from(set).join(' ');
        },
        contains: (c) => this.className.split(/\s+/).includes(c),
      };
    }

    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1
        ? this.parentNode
        : null;
    }

    get firstElementChild() {
      return this.children[0] || null;
    }

    get lastElementChild() {
      return this.children[this.children.length - 1] || null;
    }

    get childElementCount() {
      return this.children.length;
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    setAttribute(name, value) {
      const val = String(value);
      if (name === 'class') this.className = val;
      this.attributes.set(name, val);
      notifyAttrObservers(this, name);
    }

    getAttribute(name) {
      if (name === 'class') return this.className || this.attributes.get(name) || null;
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    removeAttribute(name) {
      if (name === 'class') this.className = '';
      this.attributes.delete(name);
      notifyAttrObservers(this, name);
    }

    appendChild(child) {
      if (child.parentNode) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx !== -1) child.parentNode.children.splice(idx, 1);
      }
      child.parentNode = this;
      this.children.push(child);
      notifyChildObservers(this, [child]);
      return child;
    }

    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      const idx = this.children.indexOf(refNode);
      if (idx === -1) return this.appendChild(newNode);
      newNode.parentNode = this;
      this.children.splice(idx, 0, newNode);
      notifyChildObservers(this, [newNode]);
      return newNode;
    }

    cloneNode(deep) {
      const copy = new MockElement(this.tagName);
      copy.className = this.className;
      copy.type = this.type;
      copy.title = this.title;
      copy.hidden = this.hidden;
      copy.dataset = { ...this.dataset };
      copy.attributes = new Map(this.attributes);
      if (deep) {
        for (const ch of this.children) {
          copy.appendChild(ch.cloneNode(true));
        }
      }
      return copy;
    }

    matches(selector) {
      const parts = selector.split(',').map((s) => s.trim());
      for (const part of parts) {
        if (part.includes(' ')) {
          const tokens = part.split(/\s+/);
          if (!this.matchesSingle(tokens[tokens.length - 1])) continue;
          let anc = this.parentElement;
          let matched = false;
          while (anc) {
            if (anc.matchesSingle(tokens[0])) {
              matched = true;
              break;
            }
            anc = anc.parentElement;
          }
          if (matched) return true;
        } else if (this.matchesSingle(part)) {
          return true;
        }
      }
      return false;
    }

    matchesSingle(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        return this.className.split(/\s+/).includes(cls);
      }
      if (sel === 'a[href]') {
        return this.tagName === 'A' && this.getAttribute('href') !== null;
      }
      return this.tagName === sel.toUpperCase();
    }

    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelectorAll(selector) {
      const res = [];
      const walk = (el) => {
        for (const child of el.children) {
          if (child.matches(selector)) res.push(child);
          walk(child);
        }
      };
      walk(this);
      return res;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }

    addEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push({ fn, capture });
    }

    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      this.listeners.set(
        type,
        list.filter((l) => l.fn !== fn)
      );
    }

    dispatchEvent(event) {
      event.target = this;
      const chain = [];
      let cur = this;
      while (cur) {
        chain.push(cur);
        cur = cur.parentNode;
      }
      // Capture phase (root -> target)
      for (let i = chain.length - 1; i >= 0; i--) {
        const node = chain[i];
        const list = (node.listeners.get(event.type) || []).slice();
        for (const l of list) {
          if (l.capture || node === this) {
            l.fn.call(node, event);
            if (event.immediateStopped) return !event.defaultPrevented;
          }
        }
        if (event.propagationStopped) return !event.defaultPrevented;
      }
      return !event.defaultPrevented;
    }
  }

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.target = null;
      this.opts = null;
      this.active = false;
      observers.push(this);
    }
    observe(target, opts) {
      this.target = target;
      this.opts = opts || {};
      this.active = true;
    }
    disconnect() {
      this.active = false;
      this.target = null;
      this.opts = null;
    }
  }

  function isDescendantOrSelf(node, ancestor) {
    let cur = node;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function notifyChildObservers(parent, addedNodes) {
    for (const obs of observers) {
      if (!obs.active || !obs.opts.childList) continue;
      if (
        parent === obs.target ||
        (obs.opts.subtree && isDescendantOrSelf(parent, obs.target))
      ) {
        obs.cb([{ type: 'childList', target: parent, addedNodes }]);
      }
    }
  }

  function notifyAttrObservers(target, attrName) {
    for (const obs of observers) {
      if (!obs.active || !obs.opts.attributes) continue;
      if (target !== obs.target) continue;
      if (
        obs.opts.attributeFilter &&
        !obs.opts.attributeFilter.includes(attrName)
      ) {
        continue;
      }
      obs.cb([{ type: 'attributes', target, attributeName: attrName }]);
    }
  }

  const doc = new MockElement('#document');
  doc.nodeType = 9;
  doc.createElement = (tag) => new MockElement(tag);
  doc.createElementNS = (_ns, tag) => new MockElement(tag);

  const rafQueue = [];
  const win = {
    CustomEvent: MockEvent,
    MutationObserver: MockMutationObserver,
    requestAnimationFrame: (fn) => {
      rafQueue.push(fn);
      return rafQueue.length;
    },
    cancelAnimationFrame: () => {},
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
  };

  function flushRaf() {
    while (rafQueue.length > 0) {
      const fn = rafQueue.shift();
      fn();
    }
  }

  function createNotification(
    href,
    tag = 'ytd-notification-renderer',
    polymerData = null,
    wrappedMenu = false
  ) {
    const el = doc.createElement(tag);
    el.data = polymerData;
    if (href !== null) {
      const a = doc.createElement('a');
      a.setAttribute('href', href);
      el.appendChild(a);
    }
    const menu = doc.createElement('ytd-menu-renderer');
    const ellipsisBtn = doc.createElement('yt-icon-button');
    ellipsisBtn.setAttribute('id', 'button');
    menu.appendChild(ellipsisBtn);
    if (wrappedMenu) {
      const wrap = doc.createElement('div');
      wrap.setAttribute('id', 'menu');
      wrap.appendChild(menu);
      el.appendChild(wrap);
    } else {
      el.appendChild(menu);
    }
    return el;
  }

  // Build realistic YouTube shell
  const app = doc.createElement('ytd-app');
  const bell = doc.createElement('ytd-notification-topbar-button-renderer');
  const bellBtn = doc.createElement('button');
  bell.appendChild(bellBtn);
  const popup = doc.createElement('ytd-popup-container');
  const dropdown = doc.createElement('tp-yt-iron-dropdown');
  dropdown.setAttribute('aria-hidden', 'true');
  const multiPageMenu = doc.createElement('ytd-multi-page-menu-renderer');
  const sections = doc.createElement('div');
  dropdown.appendChild(multiPageMenu);
  multiPageMenu.appendChild(sections);
  popup.appendChild(dropdown);
  app.appendChild(bell);
  app.appendChild(popup);
  doc.appendChild(app);

  return {
    doc,
    win,
    app,
    bell,
    bellBtn,
    popup,
    dropdown,
    multiPageMenu,
    sections,
    MockEvent,
    observers,
    flushRaf,
    createNotification,
  };
}

describe('Video ID parsing', () => {
  test('validates 11-character base64url YouTube video IDs', () => {
    expect(isValidVideoId('dQw4w9WgXcQ')).toBe(true);
    expect(isValidVideoId('aB3-_9Xz012')).toBe(true);
    expect(isValidVideoId('short')).toBe(false);
    expect(isValidVideoId('waytoolong12')).toBe(false);
    expect(isValidVideoId('bad!char123')).toBe(false);
    expect(isValidVideoId(null)).toBe(false);
  });

  test('extracts IDs from watch, shorts, and live URLs (relative & absolute)', () => {
    expect(extractVideoIdFromHref('/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(
      extractVideoIdFromHref('/watch?feature=notif&v=dQw4w9WgXcQ&lc=Ugz123')
    ).toBe('dQw4w9WgXcQ');
    expect(
      extractVideoIdFromHref('https://www.youtube.com/watch?v=abcDEF123_-&t=42s')
    ).toBe('abcDEF123_-');
    expect(extractVideoIdFromHref('/shorts/xyz12345678')).toBe('xyz12345678');
    expect(extractVideoIdFromHref('/shorts/xyz12345678?feature=share')).toBe(
      'xyz12345678'
    );
    expect(extractVideoIdFromHref('/live/LiveID12345?si=abc')).toBe(
      'LiveID12345'
    );
  });

  test('returns null for non-video links and malformed IDs', () => {
    expect(extractVideoIdFromHref('/@channelname')).toBeNull();
    expect(extractVideoIdFromHref('/channel/UC1234567890')).toBeNull();
    expect(extractVideoIdFromHref('/post/Ugkx123456789')).toBeNull();
    expect(extractVideoIdFromHref('/watch?v=too_long_12345')).toBeNull();
    expect(extractVideoIdFromHref('')).toBeNull();
    expect(extractVideoIdFromHref(null)).toBeNull();
  });

  test('falls back to Polymer data when href is absent', () => {
    const env = createMockEnv();
    const watchNode = env.createNotification(null, 'ytd-notification-renderer', {
      navigationEndpoint: { watchEndpoint: { videoId: 'PolyWatch01' } },
    });
    const shortsNode = env.createNotification(null, 'ytd-notification-renderer', {
      navigationEndpoint: { reelWatchEndpoint: { videoId: 'PolyShort02' } },
    });
    expect(extractVideoId(watchNode)).toBe('PolyWatch01');
    expect(extractVideoId(shortsNode)).toBe('PolyShort02');
  });
});

describe('Watch Later yt-service-request payload', () => {
  test('builds ACTION_ADD_VIDEO and ACTION_REMOVE_VIDEO_BY_VIDEO_ID payloads', () => {
    const addPayload = createWatchLaterPayload('dQw4w9WgXcQ', false);
    expect(addPayload.commandMetadata.webCommandMetadata.apiUrl).toBe(
      '/youtubei/v1/browse/edit_playlist'
    );
    expect(addPayload.playlistEditEndpoint).toEqual({
      playlistId: 'WL',
      actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: 'dQw4w9WgXcQ' }],
    });

    const removePayload = createWatchLaterPayload('dQw4w9WgXcQ', true);
    expect(removePayload.playlistEditEndpoint).toEqual({
      playlistId: 'WL',
      actions: [
        {
          action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID',
          removedVideoId: 'dQw4w9WgXcQ',
        },
      ],
    });
  });
});

describe('Lazy observer lifecycle & Watch Later interaction', () => {
  test('keeps 0 MutationObservers active during normal browsing until bell is clicked', () => {
    const env = createMockEnv();
    const ctrl = initExtension(env.doc, env.win);

    expect(ctrl.isObserving()).toBe(false);
    expect(env.observers.filter((o) => o.active).length).toBe(0);

    // Random click elsewhere on page must not wake observer
    env.app.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    expect(ctrl.isObserving()).toBe(false);

    ctrl.destroy();
  });

  test('stacks button inside ytd-menu-renderer (direct & wrapped #menu), dispatches add/remove yt-action, handles Polymer recycling, and disconnects on close', () => {
    const env = createMockEnv();
    const dispatched = [];
    env.app.addEventListener('yt-action', (ev) => dispatched.push(ev.detail));

    const ctrl = initExtension(env.doc, env.win);

    // Click bell icon -> opens dropdown and loads notifications
    env.bellBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    expect(ctrl.isObserving()).toBe(true);

    env.dropdown.removeAttribute('aria-hidden');
    const nVideo = env.createNotification('/watch?v=VideoOne123');
    const nWrapped = env.createNotification(
      '/shorts/ShortTwo456',
      'ytd-notification-renderer',
      null,
      true
    );
    const nComment = env.createNotification(
      '/watch?v=VideoOne123&lc=UgzComment',
      'ytd-comment-notification-renderer'
    );
    const nCommunity = env.createNotification('/post/UgkxNoVideoHere');

    env.sections.appendChild(nVideo);
    env.sections.appendChild(nWrapped);
    env.sections.appendChild(nComment);
    env.sections.appendChild(nCommunity);
    env.flushRaf();

    // Observer should have narrowed from popup container down to multi-page menu
    expect(ctrl.getObservedTarget()).toBe(env.multiPageMenu);

    const btnVideo = nVideo.querySelector('.yt-nwl-btn');
    const btnWrapped = nWrapped.querySelector('.yt-nwl-btn');
    const btnComment = nComment.querySelector('.yt-nwl-btn');
    const btnCommunity = nCommunity.querySelector('.yt-nwl-btn');

    expect(btnVideo).not.toBeNull();
    expect(btnWrapped).not.toBeNull();
    expect(btnComment).not.toBeNull();
    expect(btnCommunity).toBeNull();

    // Stacked inside ytd-menu-renderer right after the 3-dot ellipsis button
    const videoMenu = nVideo.querySelector('ytd-menu-renderer');
    expect(btnVideo.parentElement).toBe(videoMenu);
    expect(videoMenu.children[0].tagName).toBe('YT-ICON-BUTTON');
    expect(videoMenu.children[1]).toBe(btnVideo);
    expect(videoMenu.classList.contains('yt-nwl-menu')).toBe(true);
    expect(nVideo.classList.contains('yt-nwl-row')).toBe(true);

    // Wrapped #menu container also receives helper class
    const wrappedMenu = nWrapped.querySelector('ytd-menu-renderer');
    expect(btnWrapped.parentElement).toBe(wrappedMenu);
    expect(wrappedMenu.classList.contains('yt-nwl-menu')).toBe(true);
    expect(wrappedMenu.parentElement.classList.contains('yt-nwl-menu-wrap')).toBe(true);

    // Click Watch Later button -> dispatches ACTION_ADD_VIDEO & syncs duplicate video row
    const clickEv = new env.MockEvent('click', { bubbles: true });
    btnVideo.dispatchEvent(clickEv);
    expect(clickEv.defaultPrevented).toBe(true);
    expect(clickEv.propagationStopped).toBe(true);
    expect(dispatched.length).toBe(1);
    expect(dispatched[0].actionName).toBe('yt-service-request');
    expect(dispatched[0].args[1].playlistEditEndpoint.actions[0]).toEqual({
      action: 'ACTION_ADD_VIDEO',
      addedVideoId: 'VideoOne123',
    });
    expect(btnVideo.dataset.added).toBe('1');
    expect(btnComment.dataset.added).toBe('1');

    // Click again -> removes from Watch Later
    btnVideo.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    expect(dispatched.length).toBe(2);
    expect(dispatched[1].args[1].playlistEditEndpoint.actions[0]).toEqual({
      action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID',
      removedVideoId: 'VideoOne123',
    });
    expect(btnVideo.dataset.added).toBeUndefined();
    expect(btnComment.dataset.added).toBeUndefined();

    // Polymer recycling on wrapped #menu notification: href changes without recreating element
    nWrapped.firstElementChild.setAttribute('href', '/watch?v=Recycled999');
    btnWrapped.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    expect(dispatched[2].args[1].playlistEditEndpoint.actions[0]).toEqual({
      action: 'ACTION_ADD_VIDEO',
      addedVideoId: 'Recycled999',
    });

    // Dismiss dropdown -> all MutationObservers immediately disconnect!
    env.dropdown.setAttribute('aria-hidden', 'true');
    expect(ctrl.isObserving()).toBe(false);
    expect(env.observers.filter((o) => o.active).length).toBe(0);

    // Re-open bell a second time (dropdown starts aria-hidden=true in capture phase,
    // then YouTube removes aria-hidden right after)
    env.bellBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    env.flushRaf();
    expect(ctrl.isObserving()).toBe(true);
    env.dropdown.removeAttribute('aria-hidden');
    env.flushRaf();
    expect(ctrl.isObserving()).toBe(true);

    // Close again -> disconnects cleanly
    env.dropdown.setAttribute('aria-hidden', 'true');
    expect(ctrl.isObserving()).toBe(false);

    ctrl.destroy();
  });
});

describe('Security & performance guarantees', () => {
  test('never uses innerHTML / outerHTML / insertAdjacentHTML / setInterval or CSS :has() in executable code', () => {
    const rawJs = readFileSync(
      resolve(import.meta.dir, '../src/content.js'),
      'utf8'
    );
    const codeOnly = rawJs
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(codeOnly).not.toContain('innerHTML');
    expect(codeOnly).not.toContain('outerHTML');
    expect(codeOnly).not.toContain('insertAdjacentHTML');
    expect(codeOnly).not.toContain('setInterval');

    const rawCss = readFileSync(
      resolve(import.meta.dir, '../src/content.css'),
      'utf8'
    );
    const cssOnly = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(cssOnly).not.toContain(':has(');
  });

  test('parses 100,000 URLs and enhances 500 notifications well under budget', () => {
    const t0 = performance.now();
    for (let i = 0; i < 100_000; i++) {
      extractVideoIdFromHref('/watch?v=dQw4w9WgXcQ&lc=Ugz123');
    }
    const parseMs = performance.now() - t0;

    const env = createMockEnv();
    const ctrl = initExtension(env.doc, env.win);
    env.bellBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    env.dropdown.removeAttribute('aria-hidden');

    const t1 = performance.now();
    for (let i = 0; i < 500; i++) {
      const id = String(i).padStart(11, 'a');
      env.sections.appendChild(env.createNotification(`/watch?v=${id}`));
    }
    env.flushRaf();
    const injectMs = performance.now() - t1;

    expect(env.sections.querySelectorAll('.yt-nwl-btn').length).toBe(500);
    expect(parseMs).toBeLessThan(200);
    expect(injectMs).toBeLessThan(200);

    ctrl.destroy();
  });
});
