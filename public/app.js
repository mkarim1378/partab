const state = {
  self: null,
  peers: [],
  selectedPeerId: null,
  queuedFiles: [], // { file: File, relativePath: string }
  transfers: { incoming: [], outgoing: [], shares: [] },
};

const el = {
  myNameInput: document.getElementById('myNameInput'),
  saveNameBtn: document.getElementById('saveNameBtn'),
  myAddressBadge: document.getElementById('myAddressBadge'),
  downloadDirText: document.getElementById('downloadDirText'),
  peerCountBadge: document.getElementById('peerCountBadge'),
  peersList: document.getElementById('peersList'),
  manualPeerForm: document.getElementById('manualPeerForm'),
  manualIpInput: document.getElementById('manualIpInput'),
  manualPortInput: document.getElementById('manualPortInput'),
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
  uploadStatusBanner: document.getElementById('uploadStatusBanner'),
  firewallBanner: document.getElementById('firewallBanner'),
  fixFirewallBtn: document.getElementById('fixFirewallBtn'),
  autostartRow: document.getElementById('autostartRow'),
  autostartToggle: document.getElementById('autostartToggle'),
  installAppBtn: document.getElementById('installAppBtn'),
  installBanner: document.getElementById('installBanner'),
  installBannerBtn: document.getElementById('installBannerBtn'),
  installDismissBtn: document.getElementById('installDismissBtn'),
  quitBtn: document.getElementById('quitBtn'),
  incomingList: document.getElementById('incomingList'),
  outgoingList: document.getElementById('outgoingList'),
  sharesList: document.getElementById('sharesList'),
};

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

function showBanner(msg) {
  el.uploadStatusBanner.textContent = msg;
  el.uploadStatusBanner.classList.remove('hidden');
}

function hideBanner() {
  el.uploadStatusBanner.classList.add('hidden');
}

function getSelectedPeer() {
  return state.peers.find((p) => p.id === state.selectedPeerId) || null;
}

function renderHeader() {
  if (!state.self) return;
  if (document.activeElement !== el.myNameInput) {
    el.myNameInput.value = state.self.name;
  }
  el.myAddressBadge.textContent = `${state.self.hostname || ''} • ${state.self.ip}:${state.self.port}`;
  el.autostartRow.classList.toggle('hidden', state.self.autostart === null || state.self.autostart === undefined);
  el.autostartToggle.checked = Boolean(state.self.autostart);
  el.downloadDirText.textContent = `ذخیره‌سازی: ${state.transfers.downloadDir || ''}`;
  el.firewallBanner.classList.toggle('hidden', state.self.firewallOk !== false);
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
  el.selectedPeerLabel.textContent = selected ? `مقصد: ${selected.name} (${selected.ip})` : 'هم‌تیمی انتخاب نشده';
  el.selectedPeerLabel.className = selected ? 'badge badge-ok' : 'badge badge-muted';
  el.sendPeerBtn.disabled = !selected || state.queuedFiles.length === 0;

  if (state.peers.length === 0) {
    el.peersList.innerHTML = `<div class="empty-state">هنوز هم‌تیمی دیگری با «پرتاب» روی شبکه دیده نشده.<br>کافیه روی سیستم همکارتون هم برنامه رو باز کنید یا لینک شبکه داخلی بسازید.</div>`;
    return;
  }

  el.peersList.innerHTML = state.peers
    .map(
      (peer) => `
      <div class="peer-card ${peer.id === state.selectedPeerId ? 'selected' : ''}" data-peer-id="${escapeHtml(peer.id)}">
        <div>
          <div class="peer-name">💻 ${escapeHtml(peer.name)}</div>
          ${peer.hostname && peer.hostname !== peer.name ? `<div class="peer-meta peer-host" dir="ltr">${escapeHtml(peer.hostname)}</div>` : ''}
          <div class="peer-meta" dir="ltr">${escapeHtml(peer.ip)}:${peer.port} • ${escapeHtml(peer.platform)}</div>
        </div>
        <span class="badge ${peer.id === state.selectedPeerId ? 'badge-ok' : ''}">
          ${peer.id === state.selectedPeerId ? 'انتخاب‌شده' : 'انتخاب'}
        </span>
      </div>`
    )
    .join('');

  el.peersList.querySelectorAll('.peer-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedPeerId = card.dataset.peerId;
      renderPeers();
    });
  });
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
      (item) => `
      <li>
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
          <div dir="ltr">${escapeHtml(f.relativePath)} <span class="muted">(${formatBytes(f.size)})</span></div>
          <div class="muted saved-path" dir="ltr">${escapeHtml(f.savedPath)}</div>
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
      <div class="muted">✅ فایل‌ها در پوشه پرتاب ذخیره شدند. برای ذخیره یک کپی در مسیر دلخواه «ذخیره در…» را بزنید.</div>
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
    showBanner(`دریافت ${offer.files.length} فایل از ${offer.sender.name} تکمیل شد ✓ — ذخیره در: ${state.transfers.downloadDir}`);
  }
}

/** "name (hostname) ip" label for the other side of a transfer. */
function peerLabel(p) {
  const name = p.name || p.ip;
  const host = p.hostname && p.hostname !== name ? ` <span class="muted" dir="ltr">[${escapeHtml(p.hostname)}]</span>` : '';
  return `${escapeHtml(name)}${host} <span class="muted" dir="ltr">(${escapeHtml(p.ip)})</span>`;
}

function canceledNote(item, selfRole) {
  if (item.status !== 'canceled' || !item.canceledBy) return '';
  return item.canceledBy === selfRole ? 'توسط شما لغو شد' : `توسط ${selfRole === 'receiver' ? 'فرستنده' : 'گیرنده'} لغو شد`;
}

function renderTransfers() {
  const incoming = state.transfers.incoming || [];
  if (incoming.length === 0) {
    el.incomingList.innerHTML = '<div class="empty-state">درخواست ورودی ندارید</div>';
  } else {
    el.incomingList.innerHTML = incoming
      .map((offer) => {
        const pct = offer.totalBytes > 0 ? Math.min(100, Math.round((offer.transferredBytes / offer.totalBytes) * 100)) : 0;
        const preview = offer.files.slice(0, 3).map((f) => f.relativePath).join('، ');
        const extra = offer.files.length > 3 ? ` و ${offer.files.length - 3} فایل دیگر` : '';
        return `
        <div class="transfer-card">
          <div class="transfer-top">
            <strong>از: ${peerLabel(offer.sender)}</strong>
            ${statusBadge(offer.status)}
          </div>
          <div class="muted">${offer.files.length} فایل • ${formatBytes(offer.totalBytes)} — ${escapeHtml(preview + extra)}</div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="transfer-top">
            <span class="muted"><span dir="ltr">${pct}% • ${formatSpeed(offer.speedBps)}</span> ${canceledNote(offer, 'receiver')}${offer.error ? ' • ' + escapeHtml(offer.error) : ''}</span>
            ${
              offer.status === 'pending'
                ? `<div class="card-actions">
                     <button class="btn btn-accent btn-sm" data-respond="${escapeHtml(offer.id)}" data-accept="1">تایید و دریافت</button>
                     <button class="btn btn-danger btn-sm" data-respond="${escapeHtml(offer.id)}" data-accept="0">رد</button>
                   </div>`
                : offer.status === 'accepted' || offer.status === 'transferring'
                  ? `<button class="btn btn-danger btn-sm" data-cancel-incoming="${escapeHtml(offer.id)}">لغو دریافت</button>`
                  : ''
            }
          </div>
          ${renderReceivedFiles(offer)}
        </div>`;
      })
      .join('');
  }

  const outgoing = state.transfers.outgoing || [];
  if (outgoing.length === 0) {
    el.outgoingList.innerHTML = '<div class="empty-state">هنوز ارسالی انجام نشده</div>';
  } else {
    el.outgoingList.innerHTML = outgoing
      .map((tr) => {
        const pct = tr.totalBytes > 0 ? Math.min(100, Math.round((tr.transferredBytes / tr.totalBytes) * 100)) : 0;
        return `
        <div class="transfer-card">
          <div class="transfer-top">
            <strong>به: ${peerLabel(tr.peer)}</strong>
            ${statusBadge(tr.status)}
          </div>
          <div class="muted">${tr.files.length} فایل • ${formatBytes(tr.totalBytes)}</div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="transfer-top">
            <span class="muted"><span dir="ltr">${pct}% • ${formatSpeed(tr.speedBps)}</span> ${canceledNote(tr, 'sender')}${tr.error && tr.status !== 'canceled' ? ' • ' + escapeHtml(tr.error) : ''}</span>
            ${
              tr.status === 'waiting_accept' || tr.status === 'transferring'
                ? `<button class="btn btn-danger btn-sm" data-cancel-outgoing="${escapeHtml(tr.id)}">لغو ارسال</button>`
                : ''
            }
          </div>
        </div>`;
      })
      .join('');
  }

  const shares = state.transfers.shares || [];
  el.sharesList.innerHTML = shares
    .map((sh) => {
      const lanUrl = state.self ? `http://${state.self.ip}:${state.self.port}/d/${sh.token}` : `/d/${sh.token}`;
      return `
      <div class="transfer-card">
        <div class="transfer-top">
          <strong>🔗 لینک اشتراک (${sh.files.length} فایل)</strong>
          <div class="card-actions">
            <button class="btn btn-secondary btn-sm" data-copy="${escapeHtml(lanUrl)}">کپی لینک</button>
            <button class="btn btn-danger btn-sm" data-del-share="${escapeHtml(sh.token)}">حذف</button>
          </div>
        </div>
        <div class="muted" dir="ltr">${escapeHtml(lanUrl)}</div>
      </div>`;
    })
    .join('');

  el.sharesList.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(btn.dataset.copy);
      btn.textContent = 'کپی شد ✓';
      setTimeout(() => (btn.textContent = 'کپی لینک'), 1500);
    });
  });

  el.sharesList.querySelectorAll('[data-del-share]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/shares/${encodeURIComponent(btn.dataset.delShare)}`, { method: 'DELETE' });
    });
  });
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

// The send in progress, so a cancel (local or from the receiver) can abort the browser upload.
let activeSend = null;

function uploadBlob(url, blob) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (activeSend) activeSend.xhr = xhr;
    xhr.onabort = () => reject(new Error('canceled'));
    xhr.open('POST', url, true);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText || '{}'));
      } else {
        reject(new Error(xhr.responseText || `HTTP ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(blob);
  });
}

async function sendQueueToSelectedPeer() {
  const peer = getSelectedPeer();
  if (!peer || state.queuedFiles.length === 0) return;

  const filesPayload = state.queuedFiles.map((item) => ({
    name: item.file.name,
    relativePath: item.relativePath,
    size: item.file.size,
  }));

  el.sendPeerBtn.disabled = true;
  el.createShareBtn.disabled = true;

  try {
    showBanner(`در حال ارسال درخواست به ${peer.name}...`);
    const offerRes = await fetch('/api/peers/send-offer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ peerIp: peer.ip, peerPort: peer.port, files: filesPayload }),
    });
    const offerData = await offerRes.json();
    if (!offerRes.ok) throw new Error(offerData.error || 'خطا در ارسال درخواست');
    activeSend = {
      transferId: offerData.transferId,
      canceled: false,
      xhr: null,
      abort() {
        this.canceled = true;
        this.xhr?.abort();
      },
    };

    showBanner(`منتظر تایید ${peer.name}...`);
    const waitUrl = `/api/peers/wait-offer?peerIp=${encodeURIComponent(peer.ip)}&peerPort=${peer.port}&offerId=${encodeURIComponent(offerData.offerId)}&transferId=${encodeURIComponent(offerData.transferId)}`;
    const waitRes = await fetch(waitUrl);
    const waitData = await waitRes.json();
    if (waitData.status !== 'accepted') {
      const msg = {
        rejected: 'درخواست توسط گیرنده رد شد.',
        canceled: 'ارسال لغو شد.',
        expired: 'گیرنده در زمان مقرر پاسخ نداد.',
      }[waitData.status] || `ارسال انجام نشد (${waitData.status}).`;
      showBanner(msg);
      return;
    }

    for (let i = 0; i < state.queuedFiles.length; i++) {
      if (activeSend.canceled) throw new Error('canceled');
      const item = state.queuedFiles[i];
      showBanner(`در حال پرتاب فایل ${i + 1} از ${state.queuedFiles.length}: ${item.relativePath}`);
      const uploadUrl = `/api/peers/proxy-upload?peerIp=${encodeURIComponent(peer.ip)}&peerPort=${peer.port}&offerId=${encodeURIComponent(offerData.offerId)}&transferId=${encodeURIComponent(offerData.transferId)}&fileIndex=${i}`;
      await uploadBlob(uploadUrl, item.file);
    }

    showBanner('پرتاب با موفقیت انجام شد ✓');
    state.queuedFiles = [];
    renderQueue();
  } catch (err) {
    const tr = activeSend && (state.transfers.outgoing || []).find((t) => t.id === activeSend.transferId);
    if (activeSend?.canceled || tr?.status === 'canceled') {
      showBanner(tr?.canceledBy === 'receiver' ? 'گیرنده دریافت را لغو کرد.' : 'ارسال لغو شد.');
    } else {
      showBanner(`خطا: ${err.message}`);
    }
  } finally {
    activeSend = null;
    el.createShareBtn.disabled = false;
    renderPeers();
  }
}

async function createShareFromQueue() {
  if (state.queuedFiles.length === 0) return;

  el.sendPeerBtn.disabled = true;
  el.createShareBtn.disabled = true;

  try {
    showBanner('در حال آماده‌سازی لینک شبکه داخلی...');
    const res = await fetch('/api/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: state.queuedFiles.map((item) => ({
          name: item.file.name,
          relativePath: item.relativePath,
          size: item.file.size,
        })),
      }),
    });
    const share = await res.json();
    if (!res.ok) throw new Error(share.error || 'خطا در ساخت لینک');

    for (let i = 0; i < state.queuedFiles.length; i++) {
      showBanner(`آماده‌سازی فایل ${i + 1} از ${state.queuedFiles.length}...`);
      await uploadBlob(`/api/shares/${encodeURIComponent(share.token)}/files/${i}`, state.queuedFiles[i].file);
    }

    showBanner(`لینک آماده است: ${share.url}`);
    state.queuedFiles = [];
    renderQueue();
  } catch (err) {
    showBanner(`خطا: ${err.message}`);
  } finally {
    el.createShareBtn.disabled = false;
    renderPeers();
  }
}

function bindEvents() {
  el.saveNameBtn.addEventListener('click', async () => {
    const name = el.myNameInput.value.trim();
    if (!name) return;
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  });

  el.manualPeerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ip = el.manualIpInput.value.trim();
    const port = Number(el.manualPortInput.value) || 41235;
    if (!ip) return;
    hideBanner();
    const res = await fetch('/api/peers/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip, port }),
    });
    const data = await res.json();
    if (!res.ok) {
      showBanner(`اتصال به ${ip}:${port} برقرار نشد: ${data.error}`);
      return;
    }
    el.manualIpInput.value = '';
    showBanner(`${data.peer.name} به لیست هم‌تیمی‌ها اضافه شد ✓`);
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

  el.dropzone.addEventListener('dragleave', () => {
    el.dropzone.classList.remove('drag-over');
  });

  el.dropzone.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.dropzone.classList.remove('drag-over');
    const items = Array.from(e.dataTransfer?.items || []);
    const collected = [];
    for (const item of items) {
      const entry = item.webkitGetAsEntry?.();
      if (entry) {
        collected.push(...(await readEntryRecursively(entry)));
      } else {
        const file = item.getAsFile?.();
        if (file) collected.push({ file, relativePath: file.name });
      }
    }
    addFilesToQueue(collected);
  });

  el.clearQueueBtn.addEventListener('click', () => {
    state.queuedFiles = [];
    renderQueue();
  });

  // Delegated: the incoming list is re-rendered on every SSE frame.
  el.incomingList.addEventListener('click', async (e) => {
    const respondBtn = e.target.closest('[data-respond]');
    if (respondBtn) {
      respondBtn.disabled = true;
      await fetch(`/api/offers/${encodeURIComponent(respondBtn.dataset.respond)}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accepted: respondBtn.dataset.accept === '1' }),
      });
      return;
    }
    const cancelBtn = e.target.closest('[data-cancel-incoming]');
    if (cancelBtn) {
      cancelBtn.disabled = true;
      await fetch(`/api/offers/${encodeURIComponent(cancelBtn.dataset.cancelIncoming)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      return;
    }
    const revealBtn = e.target.closest('[data-reveal]');
    if (revealBtn) {
      const res = await fetch(revealBtn.dataset.reveal, { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        showBanner(`باز کردن پوشه ممکن نشد: ${data.error || res.status}`);
      }
    }
  });

  el.outgoingList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cancel-outgoing]');
    if (!btn) return;
    btn.disabled = true;
    const id = btn.dataset.cancelOutgoing;
    // Server tells the receiver before the stream is cut; the SSE update then aborts the browser upload.
    await fetch(`/api/transfers/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
    if (activeSend && activeSend.transferId === id) activeSend.abort();
  });

  el.autostartToggle.addEventListener('change', async () => {
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autostart: el.autostartToggle.checked }),
    });
  });

  el.quitBtn.addEventListener('click', async () => {
    if (!confirm('پرتاب بسته شود؟ تا اجرای دوباره، فایلی دریافت نمی‌کنید.')) return;
    await fetch('/api/shutdown', { method: 'POST' }).catch(() => {});
    quitting = true;
    document.body.innerHTML = '<div class="closed-screen"><h2>پرتاب بسته شد</h2><p class="muted">برای اجرای دوباره، partab.exe را باز کنید.</p></div>';
  });

  const promptInstall = async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice.catch(() => null);
    deferredInstall = null;
    updateInstallUi();
  };
  el.installAppBtn.addEventListener('click', promptInstall);
  el.installBannerBtn.addEventListener('click', promptInstall);
  el.installDismissBtn.addEventListener('click', () => {
    try {
      localStorage.setItem('partab.installDismissed', '1');
    } catch {}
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

function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('state', (evt) => {
    const next = JSON.parse(evt.data);
    state.self = next.self;
    state.peers = next.peers;
    state.transfers = next.transfers;
    renderHeader();
    renderPeers();
    renderTransfers();
    announceCompletedOffers();
    if (activeSend && !activeSend.canceled) {
      const tr = (state.transfers.outgoing || []).find((t) => t.id === activeSend.transferId);
      if (tr?.status === 'canceled') activeSend.abort();
    }
  });
}

let quitting = false;
let deferredInstall = null;

function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches;
}

function updateInstallUi() {
  let dismissed = false;
  try {
    dismissed = localStorage.getItem('partab.installDismissed') === '1';
  } catch {}
  const canInstall = Boolean(deferredInstall) && !isInstalled();
  el.installAppBtn.classList.toggle('hidden', !canInstall);
  el.installBanner.classList.toggle('hidden', !canInstall || dismissed);
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  updateInstallUi();
});

window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  updateInstallUi();
  showBanner('اپ پرتاب نصب شد ✓ از این به بعد از منوی استارت یا دسکتاپ بازش کنید.');
});

bindEvents();
connectEvents();
