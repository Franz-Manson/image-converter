// Image converter — 100% client side. No network requests carry user files.

const MAX_BYTES = 25 * 1024 * 1024;

const drop = document.getElementById('drop');
const fileInput = document.getElementById('file');
const formatSel = document.getElementById('format');
const quality = document.getElementById('quality');
const qualityVal = document.getElementById('qualityVal');
const maxSize = document.getElementById('maxSize');
const convertBtn = document.getElementById('convert');
const result = document.getElementById('result');
const preview = document.getElementById('preview');
const fileName = document.getElementById('fileName');
const sizeBefore = document.getElementById('sizeBefore');
const sizeAfter = document.getElementById('sizeAfter');
const saved = document.getElementById('saved');
const dimensions = document.getElementById('dimensions');
const download = document.getElementById('download');

let currentFile = null;
let objectUrl = null;

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

function human(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}

function showError(msg) {
  // 失败必须给出具体原因，不允许只显示"出错了"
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

function clearError() {
  const box = document.getElementById('err');
  if (box) box.remove();
}

function acceptFile(file) {
  clearError();
  if (!file) return;

  const ok = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
  if (!ok) {
    showError('That file type is not supported yet. Please use PNG, JPG or WEBP.');
    return;
  }
  if (file.size > MAX_BYTES) {
    showError('This file is ' + human(file.size) + '. The limit is 25 MB — try converting a smaller version first.');
    return;
  }

  currentFile = file;
  convertBtn.disabled = false;
  convertBtn.textContent = 'Convert';
  drop.querySelector('strong').textContent = file.name;
  drop.querySelector('small').textContent = human(file.size) + ' · ready to convert';
}

// --- input ---
drop.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', e => acceptFile(e.target.files[0]));

['dragenter', 'dragover'].forEach(ev =>
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev =>
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => acceptFile(e.dataTransfer.files[0]));

quality.addEventListener('input', () => { qualityVal.textContent = quality.value; });

// --- convert ---
convertBtn.addEventListener('click', async () => {
  if (!currentFile) return;
  clearError();

  const mime = formatSel.value;
  const q = Number(quality.value) / 100;
  const limit = Number(maxSize.value) || 0;

  convertBtn.disabled = true;
  convertBtn.textContent = 'Converting…';

  try {
    const bitmap = await createImageBitmap(currentFile);

    let w = bitmap.width;
    let h = bitmap.height;
    if (limit > 0 && Math.max(w, h) > limit) {
      const scale = limit / Math.max(w, h);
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

    const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, q));

    if (!blob) {
      showError('This browser could not encode ' + EXT[mime].toUpperCase() +
        '. Please try another format or update your browser.');
      convertBtn.disabled = false;
      convertBtn.textContent = 'Convert';
      return;
    }

    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(blob);

    const base = currentFile.name.replace(/\.[^.]+$/, '');
    const outName = base + '.' + EXT[mime];

    preview.src = objectUrl;
    fileName.textContent = outName;
    sizeBefore.textContent = human(currentFile.size);
    sizeAfter.textContent = human(blob.size);
    dimensions.textContent = w + ' × ' + h + ' px';

    const diff = currentFile.size - blob.size;
    saved.textContent = diff > 0
      ? '  (' + Math.round(diff / currentFile.size * 100) + '% smaller)'
      : (diff < 0 ? '  (' + Math.round(-diff / currentFile.size * 100) + '% larger)' : '');

    download.href = objectUrl;
    download.download = outName;
    result.classList.add('show');

    convertBtn.textContent = 'Convert again';
  } catch (err) {
    showError('Could not read this image: ' + (err && err.message ? err.message : 'unknown error') +
      '. The file may be damaged or in a format this browser cannot decode.');
    convertBtn.textContent = 'Convert';
  } finally {
    convertBtn.disabled = false;
    if (convertBtn.textContent === 'Converting…') convertBtn.textContent = 'Convert';
  }
});
