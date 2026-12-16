const state = {
  self: null,
  peers: [],
  selectedPeerId: null,
  queuedFiles: [], // { file: File, relativePath: string }
  transfers: { incoming: [], outgoing: [], shares: [] },
};

const el = {
  nameChipBtn: document.getElementById('nameChipBtn'),
  myStatusDot: document.querySelector('#nameChipBtn .status-dot'),
  myNameDisplay: document.getElementById('myNameDisplay'),
  connectionBanner: document.getElementById('connectionBanner'),
  settingsBtn: document.getElementById('settingsBtn'),
  settingsPopover: document.getElementById('settingsPopover'),
  myAddressBadge: document.getElementById('myAddressBadge'),
  downloadDirText: document.getElementById('downloadDirText'),
  autostartRow: document.getElementById('autostartRow'),
  autostartToggle: document.getElementById('autostartToggle'),
  installAppBtn: document.getElementById('installAppBtn'),
  quitBtn: document.getElementById('quitBtn'),
  firewallBanner: document.getElementById('firewallBanner'),
  fixFirewallBtn: document.getElementById('fixFirewallBtn'),
  peerCountBadge: document.getElementById('peerCountBadge'),
  peersList: document.getElementById('peersList'),
  selectedPeerLabel: document.getElementById('selectedPeerLabel'),
  dropzone: document.getElementById('dropzone'),
  pickFilesBtn: document.getElementById('pickFilesBtn'),
  pickFolderBtn: document.getElementById('pickFolderBtn'),
  fileInput: document.getElementById('fileInput'),
  folderInput: document.getElementById('folderInput'),
  queueBox: document.getElementById('queueBox'),
  queueStats: document.getElementById('queueStats'),
  queueList: document.getElementById('queueList'),
  clearQueueBtn: document.getElementById('clearQueueBtn'),
  sendPeerBtn: document.getElementById('sendPeerBtn'),
  createShareBtn: document.getElementById('createShareBtn'),
  transfersPanel: document.getElementById('transfersPanel'),
  incomingSection: document.getElementById('incomingSection'),
  incomingList: document.getElementById('incomingList'),
  outgoingSection: document.getElementById('outgoingSection'),
  outgoingList: document.getElementById('outgoingList'),
  sharesList: document.getElementById('sharesList'),
  uploadStatusBanner: document.getElementById('uploadStatusBanner'),
  nameModal: document.getElementById('nameModal'),
  nameForm: document.getElementById('nameForm'),
  nameModalTitle: document.getElementById('nameModalTitle'),
  nameModalSubtitle: document.getElementById('nameModalSubtitle'),
  nameModalInput: document.getElementById('nameModalInput'),
  nameModalError: document.getElementById('nameModalError'),
  nameModalCancelBtn: document.getElementById('nameModalCancelBtn'),
  nameModalSubmitBtn: document.getElementById('nameModalSubmitBtn'),
};

const CHECK_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>`;

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

function formatSpeed(bps) {
  if (!bps) return '0 MB/s';
  const mbps = (bps * 8) / 1_000_000;
  const mbs = bps / (1024 * 1024);
  return `${mbs.toFixed(1)} MB/s (${mbps.toFixed(0)} Mbps)`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (e.g. non-HTTPS LAN origins).
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  ta.style.pointerEvents = 'none';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

let toastTimer = null;
let toastHideTimer = null;

function showBanner(msg, { sticky = false } = {}) {
  clearTimeout(toastTimer);
  clearTimeout(toastHideTimer);
  el.uploadStatusBanner.textContent = msg;
  el.uploadStatusBanner.classList.remove('hidden', 'is-hiding');
  if (!sticky) {
    toastTimer = setTimeout(() => hideBanner(), 4000);
  }
}

function hideBanner() {
  clearTimeout(toastTimer);
  if (el.uploadStatusBanner.classList.contains('hidden')) return;
  el.uploadStatusBanner.classList.add('is-hiding');
  toastHideTimer = setTimeout(() => {
    el.uploadStatusBanner.classList.add('hidden');
    el.uploadStatusBanner.classList.remove('is-hiding');
  }, 200);
}

function getSelectedPeer() {
  return state.peers.find((p) => p.id === state.selectedPeerId) || null;
}

// Name modal state
let modalMode = null; // 'mandatory' | 'edit' | null
let modalCloseTimer = null;

function openNameModal({ mandatory = false } = {}) {
  clearTimeout(modalCloseTimer);
  modalMode = mandatory ? 'mandatory' : 'edit';
  el.nameModal.classList.remove('hidden', 'is-closing');
  document.body.classList.add('modal-open');

  el.nameModalError.classList.add('hidden');
  el.nameModalInput.closest('.modal-field').classList.remove('is-shaking');

  if (mandatory) {
    el.nameModalTitle.textContent = 'نام شما در پرتاب';
    el.nameModalSubtitle.textContent = 'برای دیده شدن در شبکه داخلی، نام خود را وارد کنید.';
    el.nameModalSubmitBtn.textContent = 'شروع استفاده';
    el.nameModalCancelBtn.classList.add('hidden');
    el.nameModalInput.value = '';
  } else {
    el.nameModalTitle.textContent = 'تغییر نام نمایشی';
    el.nameModalSubtitle.textContent = 'این نام برای هم‌تیمی‌های شما در شبکه نمایش داده می‌شود.';
    el.nameModalSubmitBtn.textContent = 'ذخیره نام';
    el.nameModalCancelBtn.classList.remove('hidden');
    el.nameModalInput.value = state.self?.name || '';
  }

  requestAnimationFrame(() => {
    el.nameModalInput.focus();
    if (!mandatory) el.nameModalInput.select();
  });
}

function closeNameModal() {
  if (modalMode === null) return;
  modalMode = null;
  el.nameModal.classList.add('is-closing');
  document.body.classList.remove('modal-open');
  modalCloseTimer = setTimeout(() => {
    el.nameModal.classList.add('hidden');
    el.nameModal.classList.remove('is-closing');
  }, 210);
}

function triggerNameInputError() {
  const field = el.nameModalInput.closest('.modal-field');
  el.nameModalError.classList.remove('hidden');
  field.classList.remove('is-shaking');
  void field.offsetWidth; // restart shake animation
  field.classList.add('is-shaking');
  el.nameModalInput.focus();
}

function setSettingsOpen(open) {
  el.settingsPopover.classList.toggle('hidden', !open);
  el.settingsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

/**
 * Reconcile a keyed card list in place so SSE frames never retrigger entrance animations.
 */
function reconcileList(container, items, getKey, createEl, updateEl) {
  const existingByKey = new Map();
  for (const child of Array.from(container.children)) {
    const key = child.dataset.key;
    if (key && !child.classList.contains('card-leave')) {
      existingByKey.set(key, child);
    }
  }

  const nextKeys = new Set(items.map(getKey));

  // Animate out removed cards
  for (const [key, node] of existingByKey.entries()) {
    if (!nextKeys.has(key)) {
      node.classList.remove('card-enter');
      node.classList.add('card-leave');
      const removeNode = () => node.remove();
      node.addEventListener('animationend', removeNode, { once: true });
      setTimeout(removeNode, 240);
      existingByKey.delete(key);
    }
  }

  // Remove empty state placeholder if items now exist
  if (items.length > 0) {
    container.querySelectorAll('.empty-state').forEach((n) => n.remove());
  }

  let anchor = null;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    const key = getKey(item);
    let node = existingByKey.get(key);
    if (!node) {
      node = createEl(item);
      node.dataset.key = key;
      node.classList.add('card-enter');
    }
    updateEl(node, item);
    if (node.nextElementSibling !== anchor) {
      container.insertBefore(node, anchor);
    }
    anchor = node;
  }
}

function renderHeader() {
  if (!state.self) return;
  el.myNameDisplay.textContent = state.self.name || '...';
  el.myAddressBadge.textContent = `${state.self.ip}:${state.self.port}`;
  el.autostartRow.classList.toggle('hidden', state.self.autostart === null || state.self.autostart === undefined);
  el.autostartToggle.checked = Boolean(state.self.autostart);
  el.downloadDirText.textContent = state.transfers.downloadDir || '';
  el.firewallBanner.classList.toggle('hidden', state.self.firewallOk !== false);

  if (state.self.needsName && modalMode !== 'mandatory') {
    setSettingsOpen(false);
    openNameModal({ mandatory: true });
  } else if (!state.self.needsName && modalMode === 'mandatory') {
    closeNameModal();
  }
}

function renderPeers() {
  el.peerCountBadge.textContent = `${state.peers.length} آنلاین`;

  if (state.selectedPeerId && !state.peers.some((p) => p.id === state.selectedPeerId)) {
    state.selectedPeerId = null;
  }
  if (!state.selectedPeerId && state.peers.length === 1) {
    state.selectedPeerId = state.peers[0].id;
  }

  const selected = getSelectedPeer();
  el.selectedPeerLabel.textContent = selected ? `مقصد: ${selected.name}` : 'هم‌تیمی انتخاب نشده';
  el.selectedPeerLabel.className = selected ? 'badge badge-ok' : 'badge badge-muted';
  el.sendPeerBtn.disabled = !selected || state.queuedFiles.length === 0;

  if (state.peers.length === 0) {
    reconcileList(el.peersList, [], () => '', () => document.createElement('div'), () => {});
    if (!el.peersList.querySelector('.empty-state')) {
      const empty = document.createElement('div');
      empty.className = 'empty-state card-enter';
      empty.innerHTML = 'هم‌تیمی آنلاینی روی شبکه پیدا نشد.<br>روی سیستم همکار هم «پرتاب» را باز کنید.';
      el.peersList.appendChild(empty);
    }
    return;
  }

  reconcileList(
    el.peersList,
    state.peers,
    (p) => p.id,
    (peer) => {
      const card = document.createElement('div');
      card.className = 'peer-card';
      card.dataset.peerId = peer.id;
      card.innerHTML = `
        <div class="peer-main">
          <span class="status-dot" aria-hidden="true"></span>
          <div class="peer-info">
            <div class="peer-name"></div>
            <div class="peer-meta" dir="ltr"></div>
          </div>
        </div>
        <span class="peer-check" aria-hidden="true">${CHECK_ICON_SVG}</span>`;
      return card;
    },
    (card, peer) => {
      const isSelected = peer.id === state.selectedPeerId;
      card.dataset.peerId = peer.id;
      card.classList.toggle('selected', isSelected);
      card.querySelector('.peer-name').textContent = peer.name;
      card.querySelector('.peer-meta').textContent = peer.ip;
    }
  );
}

function renderQueue() {
  if (state.queuedFiles.length === 0) {
    el.queueBox.classList.add('hidden');
    el.sendPeerBtn.disabled = true;
    return;
  }

  el.queueBox.classList.remove('hidden');
  const totalBytes = state.queuedFiles.reduce((acc, item) => acc + item.file.size, 0);
  el.queueStats.textContent = `${state.queuedFiles.length} فایل (${formatBytes(totalBytes)})`;

  el.queueList.innerHTML = state.queuedFiles
    .slice(0, 50)
    .map(
      (item, idx) => `
      <li style="animation-delay:${Math.min(idx * 25, 220)}ms">
        <span dir="ltr">${escapeHtml(item.relativePath)}</span>
        <span class="muted" dir="ltr">${formatBytes(item.file.size)}</span>
      </li>`
    )
    .join('');

  if (state.queuedFiles.length > 50) {
    el.queueList.innerHTML += `<li class="muted">و ${state.queuedFiles.length - 50} فایل دیگر...</li>`;
  }

  el.sendPeerBtn.disabled = !getSelectedPeer();
}

function statusBadge(status) {
  switch (status) {
    case 'pending':
    case 'waiting_accept':
      return '<span class="badge badge-warn">در انتظار تایید</span>';
    case 'accepted':
    case 'transferring':
      return '<span class="badge badge-info">در حال انتقال</span>';
    case 'completed':
      return '<span class="badge badge-ok">تکمیل شد</span>';
    case 'rejected':
      return '<span class="badge badge-err">رد شد</span>';
    case 'failed':
      return '<span class="badge badge-err">ناموفق</span>';
    case 'expired':
      return '<span class="badge badge-err">منقضی شد</span>';
    case 'canceled':
      return '<span class="badge badge-err">لغو شد</span>';
    default:
      return `<span class="badge">${escapeHtml(status)}</span>`;
  }
}

function renderReceivedFiles(offer) {
  const done = offer.files.filter((f) => f.status === 'completed' && f.savedPath);
  if (done.length === 0) return '';
  const base = `/api/received/${encodeURIComponent(offer.id)}`;
  const rows = done
    .map(
      (f) => `
      <li class="received-file">
        <div>
          <div dir="ltr" title="${escapeHtml(f.savedPath)}">${escapeHtml(f.relativePath)} <span class="muted">(${formatBytes(f.size)})</span></div>
        </div>
        <div class="card-actions">
          <button class="btn btn-secondary btn-sm" data-reveal="${base}/${f.index}/reveal">نمایش در پوشه</button>
          <a class="btn btn-accent btn-sm" href="${base}/${f.index}" download="${escapeHtml(f.name)}">ذخیره در…</a>
        </div>
      </li>`
    )
    .join('');
  return `
    <div class="received-box">
      <ul class="received-list">${rows}</ul>
    </div>`;
}

// Offers already completed before this page loaded; null until the first snapshot arrives.
let announcedOffers = null;

function announceCompletedOffers() {
  const completed = (state.transfers.incoming || []).filter((o) => o.status === 'completed');
  if (announcedOffers === null) {
    announcedOffers = new Set(completed.map((o) => o.id));
    return;
  }
  for (const offer of completed) {
    if (announcedOffers.has(offer.id)) continue;
    announcedOffers.add(offer.id);
    showBanner(`دریافت ${offer.files.length} فایل از ${offer.sender.name} تکمیل شد ✓`);
  }
}

function peerLabel(p) {
  const name = p.name || p.ip;
  return `${escapeHtml(name)} <span class="muted" dir="ltr">(${escapeHtml(p.ip)})</span>`;
}

function canceledNote(item, selfRole) {
  if (item.status !== 'canceled' || !item.canceledBy) return '';
  const text = item.canceledBy === selfRole ? 'توسط شما لغو شد' : `توسط ${selfRole === 'receiver' ? 'فرستنده' : 'گیرنده'} لغو شد`;
  return ` • ${text}`;
}

function updateTransferCardStatus(card, status, pct, metaHtml, actionsHtml, receivedHtml) {
  const prevStatus = card.dataset.status;
  card.dataset.status = status;

  if (prevStatus && prevStatus !== 'completed' && status === 'completed') {
    card.classList.remove('is-completed-flash');
    void card.offsetWidth;
    card.classList.add('is-completed-flash');
  }

  const badgeSlot = card.querySelector('.js-status-badge');
  if (badgeSlot && badgeSlot.dataset.status !== status) {
    badgeSlot.dataset.status = status;
    badgeSlot.innerHTML = statusBadge(status);
  }

  const fill = card.querySelector('.progress-fill');
  if (fill) {
    fill.style.width = `${pct}%`;
    fill.classList.toggle('is-active', status === 'accepted' || status === 'transferring');
  }

  const metaSlot = card.querySelector('.js-meta-text');
  if (metaSlot) metaSlot.innerHTML = metaHtml;

  const actionsSlot = card.querySelector('.js-actions');
  if (actionsSlot && actionsSlot.dataset.stateKey !== `${status}:${actionsHtml.length}`) {
    actionsSlot.dataset.stateKey = `${status}:${actionsHtml.length}`;
    actionsSlot.innerHTML = actionsHtml;
  }

  const receivedSlot = card.querySelector('.js-received');
  if (receivedSlot) {
    const completedCount = receivedHtml.length;
    if (receivedSlot.dataset.len !== String(completedCount)) {
      receivedSlot.dataset.len = String(completedCount);
      receivedSlot.innerHTML = receivedHtml;
    }
  }
}

function renderTransfers() {
  const incoming = state.transfers.incoming || [];
  const outgoing = state.transfers.outgoing || [];
  const shares = state.transfers.shares || [];

  const hasIncoming = incoming.length > 0;
  const hasOutgoingOrShares = outgoing.length > 0 || shares.length > 0;
  el.incomingSection.classList.toggle('hidden', !hasIncoming);
  el.outgoingSection.classList.toggle('hidden', !hasOutgoingOrShares);
  el.transfersPanel.classList.toggle('hidden', !hasIncoming && !hasOutgoingOrShares);

  reconcileList(
    el.incomingList,
    incoming,
    (o) => `in:${o.id}`,
    (offer) => {
      const card = document.createElement('div');
      card.className = 'transfer-card';
      const preview = offer.files.slice(0, 3).map((f) => f.relativePath).join('، ');
      const extra = offer.files.length > 3 ? ` و ${offer.files.length - 3} فایل دیگر` : '';
      card.innerHTML = `
        <div class="transfer-top">
          <strong>از: ${peerLabel(offer.sender)}</strong>
          <span class="js-status-badge"></span>
        </div>
        <div class="muted">${offer.files.length} فایل • ${formatBytes(offer.totalBytes)} — ${escapeHtml(preview + extra)}</div>
        <div class="progress-track"><div class="progress-fill" style="width:0%"></div></div>
        <div class="transfer-top">
          <span class="muted js-meta-text"></span>
          <span class="js-actions"></span>
        </div>
        <div class="js-received"></div>`;
      return card;
    },
    (card, offer) => {
      const pct = offer.totalBytes > 0
        ? Math.min(100, Math.round((offer.transferredBytes / offer.totalBytes) * 100))
        : (offer.status === 'completed' ? 100 : 0);
      const metaHtml = `<span dir="ltr">${pct}% • ${formatSpeed(offer.speedBps)}</span>${canceledNote(offer, 'receiver')}${offer.error ? ' • ' + escapeHtml(offer.error) : ''}`;
      const actionsHtml = offer.status === 'pending'
        ? `<div class="card-actions">
             <button class="btn btn-accent btn-sm" data-respond="${escapeHtml(offer.id)}" data-accept="1">تایید و دریافت</button>
             <button class="btn btn-danger btn-sm" data-respond="${escapeHtml(offer.id)}" data-accept="0">رد</button>
           </div>`
        : offer.status === 'accepted' || offer.status === 'transferring'
          ? `<button class="btn btn-danger btn-sm" data-cancel-incoming="${escapeHtml(offer.id)}">لغو دریافت</button>`
          : '';
      updateTransferCardStatus(card, offer.status, pct, metaHtml, actionsHtml, renderReceivedFiles(offer));
    }
  );

  reconcileList(
    el.outgoingList,
    outgoing,
    (tr) => `out:${tr.id}`,
    (tr) => {
      const card = document.createElement('div');
      card.className = 'transfer-card';
      card.innerHTML = `
        <div class="transfer-top">
          <strong class="js-peer-title">به: ${peerLabel(tr.peer)}</strong>
          <span class="js-status-badge"></span>
        </div>
        <div class="muted">${tr.files.length} فایل • ${formatBytes(tr.totalBytes)}</div>
        <div class="progress-track"><div class="progress-fill" style="width:0%"></div></div>
        <div class="transfer-top">
          <span class="muted js-meta-text"></span>
          <span class="js-actions"></span>
        </div>`;
      return card;
    },
    (card, tr) => {
      const pct = tr.totalBytes > 0
        ? Math.min(100, Math.round((tr.transferredBytes / tr.totalBytes) * 100))
        : (tr.status === 'completed' ? 100 : 0);
      const peerTitle = card.querySelector('.js-peer-title');
      if (peerTitle) peerTitle.innerHTML = `به: ${peerLabel(tr.peer)}`;
      const metaHtml = `<span dir="ltr">${pct}% • ${formatSpeed(tr.speedBps)}</span>${canceledNote(tr, 'sender')}${tr.error && tr.status !== 'canceled' ? ' • ' + escapeHtml(tr.error) : ''}`;
      const actionsHtml = tr.status === 'waiting_accept' || tr.status === 'transferring'
        ? `<button class="btn btn-danger btn-sm" data-cancel-outgoing="${escapeHtml(tr.id)}">لغو ارسال</button>`
        : '';
      updateTransferCardStatus(card, tr.status, pct, metaHtml, actionsHtml, '');
    }
  );

  reconcileList(
    el.sharesList,
    shares,
    (sh) => `share:${sh.token}`,
    (sh) => {
      const lanUrl = state.self ? `http://${state.self.ip}:${state.self.port}/d/${sh.token}` : `/d/${sh.token}`;
      const card = document.createElement('div');
      card.className = 'transfer-card';
      card.innerHTML = `
        <div class="transfer-top">
          <strong>لینک اشتراک (${sh.files.length} فایل)</strong>
          <div class="card-actions">
            <button class="btn btn-secondary btn-sm" data-copy="${escapeHtml(lanUrl)}">کپی لینک</button>
            <button class="btn btn-danger btn-sm" data-del-share="${escapeHtml(sh.token)}">حذف</button>
          </div>
        </div>
        <div class="muted js-share-url" dir="ltr">${escapeHtml(lanUrl)}</div>`;
      return card;
    },
    (card, sh) => {
      const lanUrl = state.self ? `http://${state.self.ip}:${state.self.port}/d/${sh.token}` : `/d/${sh.token}`;
      const readyCount = sh.files.filter((f) => f.ready).length;
      const allReady = sh.files.length > 0 && readyCount === sh.files.length;
      const urlEl = card.querySelector('.js-share-url');
      if (urlEl) urlEl.textContent = lanUrl;
      const copyBtn = card.querySelector('[data-copy]');
      if (copyBtn) {
        copyBtn.dataset.copy = lanUrl;
        copyBtn.disabled = !allReady;
        if (!allReady) {
          copyBtn.textContent = `در حال آماده‌سازی (${readyCount}/${sh.files.length})`;
        } else if (copyBtn.dataset.copied !== '1') {
          copyBtn.textContent = 'کپی لینک';
        }
      }
    }
  );
}

function addFilesToQueue(items) {
  for (const item of items) {
    state.queuedFiles.push(item);
  }
  renderQueue();
}

async function readEntryRecursively(entry, prefix = '') {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    return [{ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name }];
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const collected = [];
    while (true) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) {
        const sub = await readEntryRecursively(child, prefix ? `${prefix}/${entry.name}` : entry.name);
        collected.push(...sub);
      }
    }
    return collected;
  }
  return [];
}

// Active sends keyed by transferId so concurrent sends and cancels stay isolated.
const activeSends = new Map();

function uploadBlob(url, blob, sendHandle = null) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (sendHandle) sendHandle.xhr = xhr;
    xhr.onabort = () => reject(new Error('canceled'));
    xhr.open('POST', url, true);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText || '{}'));
      } else {
        let msg = xhr.responseText || `HTTP ${xhr.status}`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.error) msg = parsed.error;
        } catch {
          // Keep raw message.
        }
        reject(new Error(msg));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(blob);
  });
}

async function sendQueueToSelectedPeer() {
  const peer = getSelectedPeer();
  if (!peer || state.queuedFiles.length === 0) return;

  const filesToSend = [...state.queuedFiles];
  const filesPayload = filesToSend.map((item) => ({
    name: item.file.name,
    relativePath: item.relativePath,
    size: item.file.size,
  }));

  state.queuedFiles = [];
  renderQueue();

  let sendHandle = null;
  let offerCreated = false;

  try {
    showBanner(`در حال ارسال درخواست به ${peer.name}...`, { sticky: true });
    const offerRes = await fetch('/api/peers/send-offer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ peerIp: peer.ip, peerPort: peer.port, files: filesPayload }),
    });
    const offerData = await offerRes.json().catch(() => ({}));
    if (!offerRes.ok) throw new Error(offerData.error || 'خطا در ارسال درخواست');

    offerCreated = true;
    sendHandle = {
      transferId: offerData.transferId,
      canceled: false,
      xhr: null,
      abort() {
        this.canceled = true;
        this.xhr?.abort();
      },
    };
    activeSends.set(offerData.transferId, sendHandle);

    showBanner(`منتظر تایید ${peer.name}...`, { sticky: true });
    const waitUrl = `/api/peers/wait-offer?peerIp=${encodeURIComponent(peer.ip)}&peerPort=${encodeURIComponent(peer.port)}&offerId=${encodeURIComponent(offerData.offerId)}&transferId=${encodeURIComponent(offerData.transferId)}`;
    const waitRes = await fetch(waitUrl);
    const waitData = await waitRes.json().catch(() => ({}));
    if (!waitRes.ok) throw new Error(waitData.error || 'خطا در دریافت پاسخ هم‌تیمی');

    if (waitData.status !== 'accepted') {
      const msg = {
        rejected: 'درخواست توسط گیرنده رد شد.',
        canceled: 'ارسال لغو شد.',
        expired: 'گیرنده در زمان مقرر پاسخ نداد.',
      }[waitData.status] || `ارسال انجام نشد (${waitData.status}).`;
      showBanner(msg);
      return;
    }

    for (let i = 0; i < filesToSend.length; i++) {
      if (sendHandle.canceled) throw new Error('canceled');
      const item = filesToSend[i];
      showBanner(`در حال پرتاب فایل ${i + 1} از ${filesToSend.length}: ${item.relativePath}`, { sticky: true });
      const uploadUrl = `/api/peers/proxy-upload?peerIp=${encodeURIComponent(peer.ip)}&peerPort=${encodeURIComponent(peer.port)}&offerId=${encodeURIComponent(offerData.offerId)}&transferId=${encodeURIComponent(offerData.transferId)}&fileIndex=${i}`;
      await uploadBlob(uploadUrl, item.file, sendHandle);
    }

    showBanner('پرتاب با موفقیت انجام شد ✓');
  } catch (err) {
    if (!offerCreated && state.queuedFiles.length === 0) {
      state.queuedFiles = filesToSend;
      renderQueue();
    }
    const tr = sendHandle && (state.transfers.outgoing || []).find((t) => t.id === sendHandle.transferId);
    if (sendHandle?.canceled || tr?.status === 'canceled') {
      showBanner(tr?.canceledBy === 'receiver' ? 'گیرنده دریافت را لغو کرد.' : 'ارسال لغو شد.');
    } else {
      showBanner(`خطا: ${err.message}`);
    }
  } finally {
    if (sendHandle) activeSends.delete(sendHandle.transferId);
    renderPeers();
  }
}

async function createShareFromQueue() {
  if (state.queuedFiles.length === 0) return;

  const filesToShare = [...state.queuedFiles];
  state.queuedFiles = [];
  renderQueue();
  el.createShareBtn.disabled = true;

  let createdToken = null;
  try {
    showBanner('در حال آماده‌سازی لینک شبکه داخلی...', { sticky: true });
    const res = await fetch('/api/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: filesToShare.map((item) => ({
          name: item.file.name,
          relativePath: item.relativePath,
          size: item.file.size,
        })),
      }),
    });
    const share = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(share.error || 'خطا در ساخت لینک');
    createdToken = share.token;

    for (let i = 0; i < filesToShare.length; i++) {
      showBanner(`آماده‌سازی فایل ${i + 1} از ${filesToShare.length}...`, { sticky: true });
      await uploadBlob(`/api/shares/${encodeURIComponent(share.token)}/files/${i}`, filesToShare[i].file);
    }

    showBanner('لینک اشتراک آماده است ✓');
  } catch (err) {
    if (createdToken) {
      await fetch(`/api/shares/${encodeURIComponent(createdToken)}`, { method: 'DELETE' }).catch(() => {});
    } else if (state.queuedFiles.length === 0) {
      state.queuedFiles = filesToShare;
      renderQueue();
    }
    showBanner(`خطا: ${err.message}`);
  } finally {
    el.createShareBtn.disabled = false;
    renderPeers();
  }
}

function bindEvents() {
  // Name modal
  el.nameChipBtn.addEventListener('click', () => {
    setSettingsOpen(false);
    openNameModal({ mandatory: false });
  });

  el.nameModalCancelBtn.addEventListener('click', () => {
    if (modalMode === 'edit') closeNameModal();
  });

  el.nameModal.addEventListener('click', (e) => {
    if (e.target === el.nameModal && modalMode === 'edit') {
      closeNameModal();
    }
  });

  el.nameModalInput.addEventListener('input', () => {
    if (el.nameModalInput.value.trim()) {
      el.nameModalError.classList.add('hidden');
      el.nameModalInput.closest('.modal-field').classList.remove('is-shaking');
    }
  });

  el.nameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = el.nameModalInput.value.trim();
    if (!name) {
      triggerNameInputError();
      return;
    }

    el.nameModalSubmitBtn.disabled = true;
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        triggerNameInputError();
        return;
      }
      if (state.self) {
        state.self.name = name;
        state.self.needsName = false;
      }
      el.myNameDisplay.textContent = name;
      closeNameModal();
      showBanner(`نام شما به «${name}» تغییر یافت ✓`);
    } catch {
      triggerNameInputError();
    } finally {
      el.nameModalSubmitBtn.disabled = false;
    }
  });

  // Settings popover
  el.settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = !el.settingsPopover.classList.contains('hidden');
    setSettingsOpen(!isOpen);
  });

  el.settingsPopover.addEventListener('click', (e) => e.stopPropagation());

  document.addEventListener('click', () => {
    if (!el.settingsPopover.classList.contains('hidden')) {
      setSettingsOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (modalMode === 'edit') {
      closeNameModal();
    } else if (!el.settingsPopover.classList.contains('hidden')) {
      setSettingsOpen(false);
    }
  });

  // Delegated peer selection
  el.peersList.addEventListener('click', (e) => {
    const card = e.target.closest('.peer-card');
    if (!card || card.classList.contains('card-leave')) return;
    state.selectedPeerId = card.dataset.peerId;
    renderPeers();
  });

  el.pickFilesBtn.addEventListener('click', () => el.fileInput.click());
  el.pickFolderBtn.addEventListener('click', () => el.folderInput.click());

  el.fileInput.addEventListener('change', (e) => {
    const items = Array.from(e.target.files || []).map((file) => ({ file, relativePath: file.name }));
    addFilesToQueue(items);
    e.target.value = '';
  });

  el.folderInput.addEventListener('change', (e) => {
    const items = Array.from(e.target.files || []).map((file) => ({
      file,
      relativePath: file.webkitRelativePath || file.name,
    }));
    addFilesToQueue(items);
    e.target.value = '';
  });

  el.dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.dropzone.classList.add('drag-over');
  });

  el.dropzone.addEventListener('dragleave', (e) => {
    if (!el.dropzone.contains(e.relatedTarget)) {
      el.dropzone.classList.remove('drag-over');
    }
  });

  el.dropzone.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.dropzone.classList.remove('drag-over');
    // Extract DataTransferItem entries synchronously before the first await clears the list.
    const rawItems = Array.from(e.dataTransfer?.items || []).map((item) => ({
      entry: item.webkitGetAsEntry?.() || null,
      file: item.getAsFile?.() || null,
    }));
    const fallbackFiles = rawItems.length === 0 ? Array.from(e.dataTransfer?.files || []) : [];

    const collected = [];
    let failedCount = 0;
    for (const item of rawItems) {
      try {
        if (item.entry) {
          collected.push(...(await readEntryRecursively(item.entry)));
        } else if (item.file) {
          collected.push({ file: item.file, relativePath: item.file.name });
        }
      } catch {
        failedCount++;
      }
    }
    for (const file of fallbackFiles) {
      collected.push({ file, relativePath: file.name });
    }
    if (collected.length > 0) addFilesToQueue(collected);
    if (failedCount > 0) showBanner(`خواندن ${failedCount} مورد از فایل‌های کشیده‌شده ممکن نشد.`);
  });

  el.clearQueueBtn.addEventListener('click', () => {
    state.queuedFiles = [];
    renderQueue();
  });

  // Delegated incoming transfer actions
  el.incomingList.addEventListener('click', async (e) => {
    const respondBtn = e.target.closest('[data-respond]');
    if (respondBtn) {
      respondBtn.disabled = true;
      try {
        const res = await fetch(`/api/offers/${encodeURIComponent(respondBtn.dataset.respond)}/respond`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accepted: respondBtn.dataset.accept === '1' }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `HTTP ${res.status}`);
        }
      } catch (err) {
        respondBtn.disabled = false;
        showBanner(`خطا در پاسخ به درخواست: ${err.message}`);
      }
      return;
    }
    const cancelBtn = e.target.closest('[data-cancel-incoming]');
    if (cancelBtn) {
      cancelBtn.disabled = true;
      try {
        const res = await fetch(`/api/offers/${encodeURIComponent(cancelBtn.dataset.cancelIncoming)}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `HTTP ${res.status}`);
        }
      } catch (err) {
        cancelBtn.disabled = false;
        showBanner(`خطا در لغو دریافت: ${err.message}`);
      }
      return;
    }
    const revealBtn = e.target.closest('[data-reveal]');
    if (revealBtn) {
      try {
        const res = await fetch(revealBtn.dataset.reveal, { method: 'POST' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          showBanner(`باز کردن پوشه ممکن نشد: ${data.error || res.status}`);
        }
      } catch (err) {
        showBanner(`باز کردن پوشه ممکن نشد: ${err.message}`);
      }
    }
  });

  // Delegated outgoing cancel
  el.outgoingList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cancel-outgoing]');
    if (!btn) return;
    btn.disabled = true;
    const id = btn.dataset.cancelOutgoing;
    try {
      const res = await fetch(`/api/transfers/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      activeSends.get(id)?.abort();
    } catch (err) {
      btn.disabled = false;
      showBanner(`خطا در لغو ارسال: ${err.message}`);
    }
  });

  // Delegated share actions
  el.sharesList.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn && !copyBtn.disabled) {
      const ok = await copyText(copyBtn.dataset.copy);
      if (ok) {
        copyBtn.dataset.copied = '1';
        copyBtn.textContent = 'کپی شد ✓';
        setTimeout(() => {
          delete copyBtn.dataset.copied;
          if (copyBtn.isConnected && !copyBtn.disabled) copyBtn.textContent = 'کپی لینک';
        }, 1500);
      } else {
        showBanner('کپی خودکار انجام نشد؛ نشانی را به‌صورت دستی کپی کنید.');
      }
      return;
    }
    const delBtn = e.target.closest('[data-del-share]');
    if (delBtn) {
      delBtn.disabled = true;
      try {
        const res = await fetch(`/api/shares/${encodeURIComponent(delBtn.dataset.delShare)}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `HTTP ${res.status}`);
        }
      } catch (err) {
        delBtn.disabled = false;
        showBanner(`خطا در حذف لینک: ${err.message}`);
      }
    }
  });

  el.autostartToggle.addEventListener('change', async () => {
    const nextValue = el.autostartToggle.checked;
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autostart: nextValue }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      el.autostartToggle.checked = !nextValue;
      showBanner('ذخیره تنظیم اجرای خودکار ناموفق بود.');
    }
  });

  el.quitBtn.addEventListener('click', async () => {
    if (!confirm('پرتاب بسته شود؟ تا اجرای دوباره، فایلی دریافت نمی‌کنید.')) return;
    isShuttingDown = true;
    eventSource?.close();
    eventSource = null;
    await fetch('/api/shutdown', { method: 'POST' }).catch(() => {});
    document.body.classList.remove('modal-open');
    document.body.innerHTML = '<div class="closed-screen"><h2>پرتاب بسته شد</h2><p class="muted">برای اجرای دوباره، partab.exe را باز کنید.</p></div>';
  });

  el.installAppBtn.addEventListener('click', async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice.catch(() => null);
    deferredInstall = null;
    updateInstallUi();
  });

  el.sendPeerBtn.addEventListener('click', sendQueueToSelectedPeer);
  el.createShareBtn.addEventListener('click', createShareFromQueue);

  el.fixFirewallBtn.addEventListener('click', async () => {
    el.fixFirewallBtn.disabled = true;
    try {
      const res = await fetch('/api/firewall/fix', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        showBanner('فایروال ویندوز با موفقیت تنظیم شد ✓');
      } else {
        showBanner('دسترسی ادمین تایید نشد؛ لطفاً پنجره UAC ویندوز را تایید کنید.');
      }
    } finally {
      el.fixFirewallBtn.disabled = false;
    }
  });
}

let eventSource = null;
let isShuttingDown = false;

function setConnectionOffline(offline) {
  el.connectionBanner?.classList.toggle('hidden', !offline);
  el.myStatusDot?.classList.toggle('is-offline', offline);
}

function connectEvents() {
  eventSource?.close();
  const es = new EventSource('/api/events');
  eventSource = es;

  es.onopen = () => {
    setConnectionOffline(false);
  };

  es.onerror = () => {
    if (!isShuttingDown) setConnectionOffline(true);
  };

  es.addEventListener('state', (evt) => {
    setConnectionOffline(false);
    const next = JSON.parse(evt.data);
    state.self = next.self;
    state.peers = next.peers;
    state.transfers = next.transfers;
    renderHeader();
    renderPeers();
    renderTransfers();
    announceCompletedOffers();
    for (const [transferId, handle] of activeSends.entries()) {
      if (handle.canceled) continue;
      const tr = (state.transfers.outgoing || []).find((t) => t.id === transferId);
      if (tr?.status === 'canceled') handle.abort();
    }
  });
}

let deferredInstall = null;

function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches;
}

function updateInstallUi() {
  const canInstall = Boolean(deferredInstall) && !isInstalled();
  el.installAppBtn.classList.toggle('hidden', !canInstall);
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  updateInstallUi();
});

window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  updateInstallUi();
  showBanner('اپ پرتاب نصب شد ✓');
});

bindEvents();
connectEvents();
