// Image converter — 100% client side. No network requests carry user files.
// Free: 1 image, 25 MB.  Pro: up to 20 images, 100 MB each.

const LIMITS = {
  free: { files: 1, bytes: 25 * 1024 * 1024 },
  pro: { files: 20, bytes: 100 * 1024 * 1024 },
};

const drop = document.getElementById('drop');
const dropHint = document.getElementById('dropHint');
const fileInput = document.getElementById('file');
const formatSel = document.getElementById('format');
const quality = document.getElementById('quality');
const qualityVal = document.getElementById('qualityVal');
const maxSize = document.getElementById('maxSize');
const convertBtn = document.getElementById('convert');
const result = document.getElementById('result');
const resultCount = document.getElementById('resultCount');
const resultList = document.getElementById('resultList');
const downloadAllBtn = document.getElementById('downloadAll');
const upgradeBox = document.getElementById('upgrade-box');
const proBox = document.getElementById('pro-box');

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

let plan = 'free';
let picked = [];
let outputs = [];

function limit() { return LIMITS[plan] || LIMITS.free; }

function human(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}

function showError(msg) {
  let box = document.getElementById('err');
  if (!box) {
    box = document.createElement('div');
    box.id = 'err';
    box.style.cssText = 'margin-top:16px;padding:12px 14px;border-radius:8px;' +
      'background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:14px;';
    drop.after(box);
  }
  box.textContent = msg;
}

function showNotice(msg, withUpgrade) {
  let box = document.getElementById('notice');
  if (!box) {
    box = document.createElement('div');
    box.id = 'notice';
    box.style.cssText = 'margin-top:16px;padding:12px 14px;border-radius:8px;' +
      'background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-size:14px;';
    drop.after(box);
  }
  box.innerHTML = '';
  box.append(document.createTextNode(msg + ' '));
  if (withUpgrade) {
    const a = document.createElement('a');
    a.href = '/pricing';
    a.textContent = 'Upgrade to Pro — $9';
    a.style.fontWeight = '600';
    box.append(a);
  }
}

function clearMessages() {
  ['err', 'notice'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.remove();
  });
}

function applyPlanUI() {
  const l = limit();
  dropHint.textContent = `PNG · JPG · WEBP | up to ${Math.round(l.bytes / 1024 / 1024)} MB each` +
    (plan === 'pro' ? ' | up to 20 at once' : '');
  upgradeBox.hidden = plan === 'pro';
  proBox.hidden = plan !== 'pro';
}

// 先问服务器「我是谁」，决定能选几张
(async function loadPlan() {
  try {
    const res = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } });
    if (res.ok) {
      const data = await res.json();
      plan = (data.user && data.user.plan) || 'free';
    }
  } catch {
    // 接口不可用时按 Free 处理，不阻断页面
  }
  applyPlanUI();
})();

function acceptFiles(fileList) {
  clearMessages();
  const l = limit();
  const all = Array.from(fileList || []);
  if (!all.length) return;

  const valid = [];
  for (const f of all) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) {
      showError(`"${f.name}" is not supported. Please use PNG, JPG or WEBP.`);
      continue;
    }
    if (f.size > l.bytes) {
      showError(`"${f.name}" is ${human(f.size)}. The limit is ${Math.round(l.bytes / 1024 / 1024)} MB.`);
      continue;
    }
    valid.push(f);
  }

  if (!valid.length) return;

  let chosen = valid;
  if (valid.length > l.files) {
    chosen = valid.slice(0, l.files);
    if (plan === 'pro') {
      showNotice(`Pro converts up to ${l.files} images at once. The first ${l.files} were kept.`);
    } else {
      showNotice(`Free converts one image at a time. Upgrade to convert up to 20 at once.`, true);
    }
  }

  picked = chosen;
  convertBtn.disabled = false;
  convertBtn.textContent = chosen.length > 1 ? `Convert ${chosen.length} images` : 'Convert';

  const total = chosen.reduce((s, f) => s + f.size, 0);
  drop.querySelector('strong').textContent =
    chosen.length === 1 ? chosen[0].name : `${chosen.length} images selected`;
  drop.querySelector('small').textContent = human(total) + ' total · ready to convert';
}

// --- input ---
drop.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', e => {
  acceptFiles(e.target.files);
  fileInput.value = '';
});

['dragenter', 'dragover'].forEach(ev =>
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev =>
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => acceptFiles(e.dataTransfer.files));

quality.addEventListener('input', () => { qualityVal.textContent = quality.value; });

// --- 单张转换 ---
async function convertOne(file, mime, q, limitPx) {
  const bitmap = await createImageBitmap(file);

  let w = bitmap.width;
  let h = bitmap.height;
  if (limitPx > 0 && Math.max(w, h) > limitPx) {
    const scale = limitPx / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // JPG 没有透明通道，必须先铺白底，否则透明区域会变黑
  if (mime === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(bitmap, 0, 0, w, h);
  if (bitmap.close) bitmap.close();

  const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, q));
  if (!blob) throw new Error('this browser could not encode ' + EXT[mime].toUpperCase());

  const base = file.name.replace(/\.[^.]+$/, '');
  return {
    url: URL.createObjectURL(blob),
    name: base + '.' + EXT[mime],
    before: file.size,
    after: blob.size,
    w,
    h,
  };
}

function renderItem(o) {
  const row = document.createElement('div');
  row.className = 'result-item';

  const img = document.createElement('img');
  img.src = o.url;
  img.alt = '';

  const info = document.createElement('div');
  info.className = 'ri-info';

  const nameEl = document.createElement('b');
  nameEl.textContent = o.name;

  const sizeEl = document.createElement('span');
  const diff = o.before - o.after;
  const pct = o.before ? Math.round(Math.abs(diff) / o.before * 100) : 0;
  sizeEl.textContent = `${human(o.before)} → ${human(o.after)}` +
    (diff > 0 ? `  (${pct}% smaller)` : diff < 0 ? `  (${pct}% larger)` : '');

  const dimEl = document.createElement('span');
  dimEl.textContent = `${o.w} × ${o.h} px`;
  dimEl.style.color = '#8b93a1';

  info.append(nameEl, sizeEl, dimEl);

  const dl = document.createElement('a');
  dl.className = 'ri-dl';
  dl.href = o.url;
  dl.download = o.name;
  dl.textContent = 'Download';

  row.append(img, info, dl);
  return row;
}

// --- 批量转换 ---
convertBtn.addEventListener('click', async () => {
  if (!picked.length) return;
  clearMessages();

  const mime = formatSel.value;
  const q = Number(quality.value) / 100;
  const limitPx = Number(maxSize.value) || 0;

  outputs.forEach(o => URL.revokeObjectURL(o.url));
  outputs = [];
  resultList.innerHTML = '';
  result.classList.remove('show');

  convertBtn.disabled = true;

  const failures = [];
  for (let i = 0; i < picked.length; i++) {
    convertBtn.textContent = picked.length > 1
      ? `Converting ${i + 1}/${picked.length}…`
      : 'Converting…';
    try {
      const out = await convertOne(picked[i], mime, q, limitPx);
      outputs.push(out);
      resultList.appendChild(renderItem(out));
    } catch (err) {
      failures.push(`${picked[i].name}: ${err && err.message ? err.message : 'unknown error'}`);
    }
  }

  convertBtn.disabled = false;
  convertBtn.textContent = outputs.length ? 'Convert again' : 'Convert';

  if (outputs.length) {
    result.classList.add('show');
    resultCount.textContent = outputs.length === 1
      ? '1 file converted'
      : `${outputs.length} files converted`;
    downloadAllBtn.hidden = outputs.length < 2;
    result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  if (failures.length) {
    showError('Some files could not be converted — ' + failures.join(' · '));
  }
});

// --- 全部下载 ---
downloadAllBtn.addEventListener('click', () => {
  outputs.forEach((o, i) => {
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = o.url;
      a.download = o.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }, i * 350);
  });
});
