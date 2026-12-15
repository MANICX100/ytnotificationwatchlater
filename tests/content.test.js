import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const {
  isValidVideoId,
  isValidPlaylistId,
  isEligiblePlaylistId,
  extractPlaylistIdFromUrl,
  extractVideoIdFromHref,
  extractVideoId,
  getPercentWatchedFromData,
  getPercentWatchedFromElement,
  extractBrowsePlaylistItems,
  createWatchLaterPayload,
  createBatchRemovePayload,
  isWatchPanelEditable,
  isPlaylistPageEditable,
  initExtension,
} = require('../src/content.js');

/**
 * Lightweight deterministic DOM + MutationObserver mock so tests run natively
 * in Bun with zero npm dependencies.
 */
function createMockEnv(initialUrl = 'https://www.youtube.com/') {
  const observers = [];
  const winListeners = new Map();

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
      this.disabled = false;
      this.type = '';
      this.title = '';
      this.className = '';
      this.textContent = '';
      this.data = null;
      this.duration = 0;
      this.currentTime = 0;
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

    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx > 0 ? this.parentNode.children[idx - 1] : null;
    }

    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx !== -1 && idx + 1 < this.parentNode.children.length
        ? this.parentNode.children[idx + 1]
        : null;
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

    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx !== -1) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }

    hasAttribute(name) {
      return this.attributes.has(name);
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
      if (newNode.parentNode) {
        const oldIdx = newNode.parentNode.children.indexOf(newNode);
        if (oldIdx !== -1) newNode.parentNode.children.splice(oldIdx, 1);
      }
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
      copy.textContent = this.textContent;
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
      // Support tag#id, tag.cls, tag[attr], #id, .cls, tag
      let rest = sel;
      // Extract attribute bracket [attr] or [attr="val"]
      const attrMatch = rest.match(/\[([^\]=]+)(?:="([^"]*)")?\]/);
      if (attrMatch) {
        const attrName = attrMatch[1];
        const attrVal = attrMatch[2];
        if (!this.hasAttribute(attrName)) return false;
        if (attrVal !== undefined && this.getAttribute(attrName) !== attrVal) {
          return false;
        }
        rest = rest.replace(attrMatch[0], '');
      }
      if (!rest) return true;

      if (rest.startsWith('#')) {
        return this.getAttribute('id') === rest.slice(1);
      }
      if (rest.startsWith('.')) {
        const cls = rest.slice(1);
        return this.className.split(/\s+/).includes(cls);
      }
      if (rest.includes('.')) {
        const [tag, ...classes] = rest.split('.');
        if (tag && this.tagName !== tag.toUpperCase()) return false;
        const own = this.className.split(/\s+/);
        return classes.every((c) => own.includes(c));
      }
      return this.tagName === rest.toUpperCase();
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
      // Bubble phase (parent -> root)
      if (event.bubbles) {
        for (let i = 1; i < chain.length; i++) {
          const node = chain[i];
          const list = (node.listeners.get(event.type) || []).slice();
          for (const l of list) {
            if (!l.capture) {
              l.fn.call(node, event);
              if (event.immediateStopped) return !event.defaultPrevented;
            }
          }
          if (event.propagationStopped) return !event.defaultPrevented;
        }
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
  doc.cookie = '';
  doc.createElement = (tag) => new MockElement(tag);
  doc.createElementNS = (_ns, tag) => new MockElement(tag);

  const parsedInitial = new URL(initialUrl);
  const rafQueue = [];
  const win = {
    location: {
      href: parsedInitial.href,
      origin: parsedInitial.origin,
      pathname: parsedInitial.pathname,
      search: parsedInitial.search,
    },
    crypto: globalThis.crypto,
    CustomEvent: MockEvent,
    MutationObserver: MockMutationObserver,
    requestAnimationFrame: (fn) => {
      rafQueue.push(fn);
      return rafQueue.length;
    },
    cancelAnimationFrame: () => {},
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = winListeners.get(type);
      if (!list) return;
      winListeners.set(
        type,
        list.filter((l) => l !== fn)
      );
    },
    dispatchEvent: (ev) => {
      const list = (winListeners.get(ev.type) || []).slice();
      for (const fn of list) fn(ev);
    },
  };

  function setUrl(urlStr) {
    const u = new URL(urlStr);
    win.location.href = u.href;
    win.location.origin = u.origin;
    win.location.pathname = u.pathname;
    win.location.search = u.search;
  }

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

  function createWatchPanel(playlistId, isEditable, videos = []) {
    const panel = doc.createElement('ytd-playlist-panel-renderer');
    panel.setAttribute('id', 'playlist');
    panel.data = {
      playlistId,
      isEditable,
      contents: videos.map((v) => ({
        playlistPanelVideoRenderer: {
          videoId: v.videoId,
          playlistSetVideoId: v.setVideoId,
          thumbnailOverlays:
            v.percentWatched > 0
              ? [
                  {
                    thumbnailOverlayResumePlaybackRenderer: {
                      percentDurationWatched: v.percentWatched,
                    },
                  },
                ]
              : [],
        },
      })),
    };

    const header = doc.createElement('div');
    header.setAttribute('id', 'header-contents');
    const actions = doc.createElement('div');
    actions.setAttribute('id', 'playlist-actions');
    const startActions = doc.createElement('div');
    startActions.setAttribute('id', 'start-actions');
    const endActions = doc.createElement('div');
    endActions.setAttribute('id', 'end-actions');
    actions.appendChild(startActions);
    actions.appendChild(endActions);
    header.appendChild(actions);
    panel.appendChild(header);

    const itemsBox = doc.createElement('div');
    itemsBox.setAttribute('id', 'items');
    for (const v of videos) {
      const row = doc.createElement('ytd-playlist-panel-video-renderer');
      row.data = {
        videoId: v.videoId,
        playlistSetVideoId: v.setVideoId,
        thumbnailOverlays:
          v.percentWatched > 0
            ? [
                {
                  thumbnailOverlayResumePlaybackRenderer: {
                    percentDurationWatched: v.percentWatched,
                  },
                },
              ]
            : [],
      };
      const a = doc.createElement('a');
      a.setAttribute('href', `/watch?v=${v.videoId}&list=${playlistId}`);
      row.appendChild(a);
      itemsBox.appendChild(row);
    }
    panel.appendChild(itemsBox);
    return { panel, actions, startActions, endActions, itemsBox };
  }

  function createPlaylistPage(playlistId, isEditable, videos = [], modernHeader = true) {
    const browse = doc.createElement('ytd-browse');
    browse.setAttribute('page-subtype', 'playlist');
    browse.data = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              playlistVideoListRenderer: {
                                isEditable,
                                contents: [],
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };

    let header;
    let actionsAnchor;
    if (modernHeader) {
      header = doc.createElement('yt-page-header-view-model');
      actionsAnchor = doc.createElement('yt-flexible-actions-view-model');
      header.appendChild(actionsAnchor);
    } else {
      header = doc.createElement('ytd-playlist-header-renderer');
      actionsAnchor = doc.createElement('div');
      actionsAnchor.className = 'play-menu';
      header.appendChild(actionsAnchor);
    }
    browse.appendChild(header);

    const listEl = doc.createElement('ytd-playlist-video-list-renderer');
    listEl.data = { isEditable };
    for (const v of videos) {
      const row = doc.createElement('ytd-playlist-video-renderer');
      if (isEditable) row.setAttribute('is-editable', '');
      row.data = {
        videoId: v.videoId,
        setVideoId: v.setVideoId,
        thumbnailOverlays:
          v.percentWatched > 0
            ? [
                {
                  thumbnailOverlayResumePlaybackRenderer: {
                    percentDurationWatched: v.percentWatched,
                  },
                },
              ]
            : [],
      };
      listEl.appendChild(row);
    }
    browse.appendChild(listEl);
    return { browse, header, actionsAnchor, listEl };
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
    setUrl,
    flushRaf,
    createNotification,
    createWatchPanel,
    createPlaylistPage,
  };
}

describe('Video & Playlist ID parsing', () => {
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

  test('extracts and filters playlist IDs accurately', () => {
    expect(extractPlaylistIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=WL')).toBe('WL');
    expect(extractPlaylistIdFromUrl('https://www.youtube.com/playlist?list=PLabc123_-XYZ&si=foo')).toBe('PLabc123_-XYZ');
    expect(extractPlaylistIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();

    expect(isValidPlaylistId('WL')).toBe(true);
    expect(isEligiblePlaylistId('WL')).toBe(true);
    expect(isEligiblePlaylistId('PL1234567890abcdef')).toBe(true);
    expect(isEligiblePlaylistId('RDdQw4w9WgXcQ')).toBe(false); // Mix
    expect(isEligiblePlaylistId('LL')).toBe(false); // Liked videos
    expect(isEligiblePlaylistId('LM')).toBe(false); // Liked music
    expect(isEligiblePlaylistId('UU123456789')).toBe(false); // Uploads
    expect(isEligiblePlaylistId('OLAK5uy_abc')).toBe(false); // Album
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

describe('Payloads, browse parsing & watched detection', () => {
  test('builds Watch Later add/remove and batched playlist remove payloads', () => {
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

    const batchPayload = createBatchRemovePayload('VLPLmyPlaylist1', [
      { videoId: 'Vid00000001', setVideoId: 'SET_1' },
      { videoId: 'Vid00000002', setVideoId: '' },
    ]);
    expect(batchPayload.playlistEditEndpoint).toEqual({
      playlistId: 'PLmyPlaylist1',
      actions: [
        {
          action: 'ACTION_REMOVE_VIDEO',
          setVideoId: 'SET_1',
          removedVideoId: 'Vid00000001',
        },
        {
          action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID',
          removedVideoId: 'Vid00000002',
        },
      ],
    });
  });

  test('parses initial and continuation InnerTube /browse playlist pages', () => {
    const page1 = extractBrowsePlaylistItems({
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              playlistVideoListRenderer: {
                                isEditable: true,
                                contents: [
                                  {
                                    playlistVideoRenderer: {
                                      videoId: 'VidWatched1',
                                      setVideoId: 'SET_W1',
                                      thumbnailOverlays: [
                                        {
                                          thumbnailOverlayResumePlaybackRenderer: {
                                            percentDurationWatched: 100,
                                          },
                                        },
                                      ],
                                    },
                                  },
                                  {
                                    playlistVideoRenderer: {
                                      videoId: 'VidPartial2',
                                      setVideoId: 'SET_P2',
                                      thumbnailOverlays: [
                                        {
                                          thumbnailOverlayResumePlaybackRenderer: {
                                            percentDurationWatched: 45,
                                          },
                                        },
                                      ],
                                    },
                                  },
                                  {
                                    continuationItemRenderer: {
                                      continuationEndpoint: {
                                        continuationCommand: {
                                          token: 'NEXT_PAGE_TOKEN',
                                        },
                                      },
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    });

    expect(page1.isEditable).toBe(true);
    expect(page1.continuation).toBe('NEXT_PAGE_TOKEN');
    expect(page1.items).toEqual([
      { videoId: 'VidWatched1', setVideoId: 'SET_W1', percentWatched: 100 },
      { videoId: 'VidPartial2', setVideoId: 'SET_P2', percentWatched: 45 },
    ]);

    const page2 = extractBrowsePlaylistItems({
      onResponseReceivedActions: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              {
                playlistVideoRenderer: {
                  videoId: 'VidPageTwo3',
                  setVideoId: 'SET_3',
                  thumbnailOverlays: [
                    {
                      thumbnailOverlayResumePlaybackRenderer: {
                        percentDurationWatched: 95,
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    });
    expect(page2.continuation).toBeNull();
    expect(page2.items).toEqual([
      { videoId: 'VidPageTwo3', setVideoId: 'SET_3', percentWatched: 95 },
    ]);
  });

  test('detects watched percentage from Polymer data and DOM progress bar fallback', () => {
    expect(
      getPercentWatchedFromData({
        thumbnailOverlays: [
          { thumbnailOverlayResumePlaybackRenderer: { percentDurationWatched: 92 } },
        ],
      })
    ).toBe(92);

    const env = createMockEnv();
    const row = env.doc.createElement('ytd-playlist-panel-video-renderer');
    const overlay = env.doc.createElement('ytd-thumbnail-overlay-resume-playback-renderer');
    const bar = env.doc.createElement('div');
    bar.setAttribute('id', 'progress');
    bar.style.width = '100%';
    overlay.appendChild(bar);
    row.appendChild(overlay);
    expect(getPercentWatchedFromElement(row)).toBe(100);
    row.data = {
      thumbnailOverlays: [
        { thumbnailOverlayResumePlaybackRenderer: { percentDurationWatched: 25 } },
      ],
    };
    expect(getPercentWatchedFromElement(row)).toBe(100);
    bar.style.width = '100px';
    expect(getPercentWatchedFromElement(row)).toBe(25);
    bar.style.width = '10%';
    expect(getPercentWatchedFromElement(row)).toBe(25);
  });
});

describe('Lazy observer lifecycle & Notification Watch Later interaction', () => {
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

    // Re-open bell a second time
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

describe('Playlist Clear Watched & Clear All controls (Watch Later & Owned Playlists)', () => {
  test('keeps videos with the same temporary playlist ID separate during DOM fallback', async () => {
    const env = createMockEnv('https://www.youtube.com/watch?v=VidPlaying3&list=WL');
    const setVideoId = 'to_be_updated_by_client';
    const { panel, itemsBox } = env.createWatchPanel('WL', true, [
      { videoId: 'VidUnwatch2', setVideoId, percentWatched: 20 },
      { videoId: 'VidWatched1', setVideoId, percentWatched: 100 },
      { videoId: 'VidPageTwo3', setVideoId, percentWatched: 95 },
    ]);
    env.app.appendChild(panel);
    const removed = [];
    env.app.addEventListener('yt-action', (ev) => {
      for (const action of ev.detail.args[1].playlistEditEndpoint.actions) {
        removed.push(action.removedVideoId);
      }
    });
    const ctrl = initExtension(env.doc, env.win);
    env.flushRaf();
    const btn = ctrl.getPlaylistBar().querySelector('.yt-nwl-pl-btn');
    btn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    btn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    await Bun.sleep(0);
    ctrl.destroy();
    expect(removed).toEqual(['VidWatched1', 'VidPageTwo3']);
    const rows = itemsBox.querySelectorAll('ytd-playlist-panel-video-renderer');
    expect(rows.length).toBe(1);
    expect(rows[0].data.videoId).toBe('VidUnwatch2');
  });

  test('mounts on /watch?list=WL with 0 MutationObservers, clears watched-only then clears all via InnerTube + prunes DOM', async () => {
    const env = createMockEnv('https://www.youtube.com/watch?v=VidPlaying3&list=WL');
    env.doc.cookie = 'SAPISID=test_sapisid_value; __Secure-3PAPISID=test_3p';
    env.win.ytcfg = {
      get: (k) =>
        ({
          INNERTUBE_CONTEXT: { client: { clientName: 'WEB', visitorData: 'vis1' } },
          INNERTUBE_API_KEY: 'KEY123',
          SESSION_INDEX: 0,
        })[k],
    };

    // Simulate active <video> currently at 95% playback
    const videoEl = env.doc.createElement('video');
    videoEl.className = 'html5-main-video';
    videoEl.duration = 100;
    videoEl.currentTime = 95;
    env.app.appendChild(videoEl);

    const { panel, actions, endActions, itemsBox } = env.createWatchPanel('WL', true, [
      { videoId: 'VidWatched1', setVideoId: 'SET_1', percentWatched: 30 },
      { videoId: 'VidUnwatch2', setVideoId: 'SET_2', percentWatched: 25 },
      { videoId: 'VidPlaying3', setVideoId: 'SET_3', percentWatched: 0 },
    ]);
    // Playback advanced since both the panel data and the browse response.
    const rows = itemsBox.querySelectorAll('ytd-playlist-panel-video-renderer');
    for (const [index, width] of ['90%', '89.9%'].entries()) {
      const progress = env.doc.createElement('div');
      progress.className = 'ytThumbnailOverlayProgressBarHostWatchedProgressBarSegmentModern';
      progress.style.width = width;
      rows[index].appendChild(progress);
    }
    env.app.appendChild(panel);

    const fetchCalls = [];
    let currentServerItems = [
      { videoId: 'VidWatched1', setVideoId: 'SET_1', percentWatched: 20 },
      { videoId: 'VidUnwatch2', setVideoId: 'SET_2', percentWatched: 25 },
      { videoId: 'VidPlaying3', setVideoId: 'SET_3', percentWatched: 0 },
    ];

    env.win.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      fetchCalls.push({ url, headers: opts.headers, body });
      if (url.includes('/browse/edit_playlist')) {
        const removedSetIds = new Set(body.actions.map((a) => a.setVideoId));
        currentServerItems = currentServerItems.filter((x) => !removedSetIds.has(x.setVideoId));
        return { ok: true, json: async () => ({ status: 'STATUS_SUCCEEDED' }) };
      }
      // /browse VLWL
      return {
        ok: true,
        json: async () => ({
          contents: {
            twoColumnBrowseResultsRenderer: {
              tabs: [
                {
                  tabRenderer: {
                    content: {
                      sectionListRenderer: {
                        contents: [
                          {
                            itemSectionRenderer: {
                              contents: [
                                {
                                  playlistVideoListRenderer: {
                                    isEditable: true,
                                    contents: currentServerItems.map((it) => ({
                                      playlistVideoRenderer: {
                                        videoId: it.videoId,
                                        setVideoId: it.setVideoId,
                                        thumbnailOverlays:
                                          it.percentWatched > 0
                                            ? [
                                                {
                                                  thumbnailOverlayResumePlaybackRenderer: {
                                                    percentDurationWatched: it.percentWatched,
                                                  },
                                                },
                                              ]
                                            : [],
                                      },
                                    })),
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        }),
      };
    };

    const ctrl = initExtension(env.doc, env.win);
    env.flushRaf();

    // Strictly 0 MutationObservers active!
    expect(env.observers.filter((o) => o.active).length).toBe(0);

    const bar = ctrl.getPlaylistBar();
    expect(bar).not.toBeNull();
    expect(bar.parentElement).toBe(actions);
    expect(bar.nextSibling).toBe(endActions);

    const buttons = bar.querySelectorAll('.yt-nwl-pl-btn');
    expect(buttons.length).toBe(2);
    const [watchedBtn, allBtn] = buttons;

    // First click arms inline confirmation without making any network calls
    watchedBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    expect(watchedBtn.dataset.confirm).toBe('1');
    expect(fetchCalls.length).toBe(0);

    // Clear the visible 90% row and live 95% video, keeping the 89.9% row.
    watchedBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));

    const editCall1 = fetchCalls.find((c) => c.url.includes('/edit_playlist'));
    expect(editCall1).toBeDefined();
    expect(editCall1.headers.Authorization).toContain('SAPISIDHASH ');
    expect(editCall1.body.playlistId).toBe('WL');
    expect(editCall1.body.actions.map((a) => a.setVideoId)).toEqual(['SET_1', 'SET_3']);
    expect(itemsBox.querySelectorAll('ytd-playlist-panel-video-renderer').length).toBe(1);
    expect(watchedBtn.dataset.done).toBe('1');

    // Now Clear All (2-click confirm) removes the remaining VidUnwatch2
    allBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    expect(allBtn.dataset.confirm).toBe('1');
    allBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));

    const editCalls = fetchCalls.filter((c) => c.url.includes('/edit_playlist'));
    expect(editCalls.length).toBe(2);
    expect(editCalls[1].body.actions.map((a) => a.setVideoId)).toEqual(['SET_2']);
    expect(itemsBox.querySelectorAll('ytd-playlist-panel-video-renderer').length).toBe(0);

    ctrl.destroy();
  });

  test('mounts on owned public playlists (watch & /playlist page) and hides on non-owned public playlists', async () => {
    const env = createMockEnv('https://www.youtube.com/playlist?list=PLOwnedPublic1');
    const dispatched = [];
    env.app.addEventListener('yt-action', (ev) => dispatched.push(ev.detail));

    const { browse, actionsAnchor, listEl } = env.createPlaylistPage(
      'PLOwnedPublic1',
      true,
      [
        { videoId: 'PubVid00001', setVideoId: 'PSET_1', percentWatched: 100 },
        { videoId: 'PubVid00002', setVideoId: 'PSET_2', percentWatched: 0 },
      ],
      true
    );
    env.app.appendChild(browse);

    const ctrl = initExtension(env.doc, env.win);
    env.flushRaf();

    const bar = ctrl.getPlaylistBar();
    expect(bar).not.toBeNull();
    expect(bar.classList.contains('yt-nwl-pl-bar-page')).toBe(true);
    expect(bar.previousSibling).toBe(actionsAnchor);
    expect(isPlaylistPageEditable(browse, 'PLOwnedPublic1')).toBe(true);

    // Without fetch/SAPISID, Clear All falls back cleanly to yt-service-request on ytd-app!
    const allBtn = bar.querySelectorAll('.yt-nwl-pl-btn')[1];
    allBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    allBtn.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));

    expect(dispatched.length).toBe(1);
    expect(dispatched[0].actionName).toBe('yt-service-request');
    expect(dispatched[0].args[1].playlistEditEndpoint).toEqual({
      playlistId: 'PLOwnedPublic1',
      actions: [
        { action: 'ACTION_REMOVE_VIDEO', setVideoId: 'PSET_1', removedVideoId: 'PubVid00001' },
        { action: 'ACTION_REMOVE_VIDEO', setVideoId: 'PSET_2', removedVideoId: 'PubVid00002' },
      ],
    });
    expect(listEl.querySelectorAll('ytd-playlist-video-renderer').length).toBe(0);

    // Navigate to a third-party public playlist (isEditable: false) -> bar MUST unmount!
    browse.hidden = true;
    const other = env.createWatchPanel('PLSomeoneElsesPublic', false, [
      { videoId: 'OtherVid001', setVideoId: '', percentWatched: 0 },
    ]);
    env.app.appendChild(other.panel);
    expect(isWatchPanelEditable(other.panel, 'PLSomeoneElsesPublic')).toBe(false);

    env.setUrl('https://www.youtube.com/watch?v=OtherVid001&list=PLSomeoneElsesPublic');
    env.win.dispatchEvent(new env.MockEvent('yt-navigate-finish'));
    env.flushRaf();

    expect(bar.parentNode).toBeNull();

    // Navigate to an owned public playlist while watching -> bar mounts inside watch panel!
    other.panel.hidden = true;
    const ownedWatch = env.createWatchPanel('PLMyPublicWatch', true, [
      { videoId: 'MyPubVid001', setVideoId: 'MPSET_1', percentWatched: 100 },
    ]);
    env.app.appendChild(ownedWatch.panel);
    expect(isWatchPanelEditable(ownedWatch.panel, 'PLMyPublicWatch')).toBe(true);

    env.setUrl('https://www.youtube.com/watch?v=MyPubVid001&list=PLMyPublicWatch');
    env.win.dispatchEvent(new env.MockEvent('yt-navigate-finish'));
    env.flushRaf();

    expect(bar.parentNode).toBe(ownedWatch.actions);
    expect(bar.classList.contains('yt-nwl-pl-bar-page')).toBe(false);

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

  test('parses 100,000 video + playlist URLs and enhances 500 notifications well under budget', () => {
    const t0 = performance.now();
    for (let i = 0; i < 100_000; i++) {
      extractVideoIdFromHref('/watch?v=dQw4w9WgXcQ&lc=Ugz123');
      extractPlaylistIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890');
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
