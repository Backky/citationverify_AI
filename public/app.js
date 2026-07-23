const textInput = document.getElementById('textInput');
const verifyBtn = document.getElementById('verifyBtn');
const pasteBtn = document.getElementById('pasteBtn');
const wordCountEl = document.getElementById('wordCount');
const resultsSection = document.getElementById('results');
const summaryDiv = document.getElementById('summary');
const citationList = document.getElementById('citationList');

let cooldownTimer = null;

function updateCounts() {
  const text = textInput.value.trim();
  const words = text ? text.split(/\s+/).length : 0;
  wordCountEl.textContent = `${words} Word${words !== 1 ? 's' : ''}`;
  if (!cooldownTimer) verifyBtn.disabled = !text;
}

async function fetchRateStatus() {
  try {
    const res = await fetch('/api/rate-status');
    return await res.json();
  } catch { return { remaining: 2, resetIn: 0 }; }
}

function startCooldown(seconds) {
  if (cooldownTimer) clearInterval(cooldownTimer);
  let remaining = seconds;
  verifyBtn.disabled = true;

  const tick = () => {
    const m = Math.floor(remaining / 60);
    const s = remaining % 60;
    verifyBtn.innerHTML = `Wait ${m}:${String(s).padStart(2, '0')}`;
    verifyBtn.classList.add('cooldown');
    if (remaining <= 0) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
      verifyBtn.classList.remove('cooldown');
      resetVerifyBtn();
      updateCounts();
    }
    remaining--;
  };

  tick();
  cooldownTimer = setInterval(tick, 1000);
}

function resetVerifyBtn() {
  verifyBtn.innerHTML = 'Verify <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>';
}

fetchRateStatus().then(({ remaining, resetIn }) => {
  if (remaining <= 0 && resetIn > 0) startCooldown(resetIn);
});

textInput.addEventListener('input', updateCounts);

pasteBtn.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    textInput.value = text;
    updateCounts();
    textInput.focus();
  } catch {
    textInput.focus();
  }
});

verifyBtn.addEventListener('click', runVerification);

async function runVerification() {
  const text = textInput.value.trim();
  if (!text) return;

  verifyBtn.disabled = true;
  verifyBtn.innerHTML = '<div class="spinner"></div> Verifying...';
  resultsSection.classList.remove('hidden');
  summaryDiv.innerHTML = '';
  citationList.innerHTML = `
    <div class="progress-bar"><div class="progress-fill" id="progressFill" style="width:0%"></div></div>
    <div class="progress-text"><div class="spinner"></div><span id="progressLabel">Extracting citations...</span></div>
  `;

  try {
    const res = await fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });

    if (res.status === 429) {
      const data = await res.json();
      citationList.innerHTML = '';
      resultsSection.classList.add('hidden');
      startCooldown(data.resetIn || 300);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let total = 0;
    let processed = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        handleMessage(msg);

        if (msg.type === 'start') total = msg.total;
        if (msg.type === 'result') {
          processed++;
          const pct = total > 0 ? (processed / total) * 100 : 0;
          const fill = document.getElementById('progressFill');
          if (fill) fill.style.width = pct + '%';
        }
      }
    }

    if (buffer.trim()) {
      handleMessage(JSON.parse(buffer));
    }
  } catch (err) {
    citationList.innerHTML = `<div class="citation-card"><div class="card-header"><span class="badge error">Error</span></div><div class="card-details">${escapeHtml(err.message)}</div></div>`;
  }

  const status = await fetchRateStatus();
  if (status.remaining <= 0 && status.resetIn > 0) {
    startCooldown(status.resetIn);
  } else {
    verifyBtn.disabled = false;
    resetVerifyBtn();
  }
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'start':
      if (msg.total === 0) {
        citationList.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:2rem">No citations detected. Paste text containing URLs, DOIs, or academic references.</p>';
      } else {
        const label = document.getElementById('progressLabel');
        if (label) label.textContent = `Found ${msg.total} citation${msg.total > 1 ? 's' : ''}. Verifying...`;
      }
      break;

    case 'progress': {
      const label = document.getElementById('progressLabel');
      if (label) {
        const shortVal = msg.citation.value.length > 55
          ? msg.citation.value.substring(0, 52) + '...'
          : msg.citation.value;
        label.textContent = `Checking ${msg.citation.type}: ${shortVal}`;
      }
      break;
    }

    case 'result':
      appendResult(msg.data);
      break;

    case 'done':
      document.querySelector('.progress-bar')?.remove();
      document.querySelector('.progress-text')?.remove();
      if (msg.summary && msg.summary.total > 0) renderSummary(msg.summary);
      break;

    case 'error':
      citationList.innerHTML += `<div class="citation-card"><div class="card-header"><span class="badge error">Error</span></div><div class="card-details">${escapeHtml(msg.message)}</div></div>`;
      break;
  }
}

function appendResult(data) {
  const card = document.createElement('div');
  card.className = `citation-card${data.status ? ' status-' + data.status : ''}`;
  card.style.animationDelay = (data.index * 60) + 'ms';

  const statusIcons = {
    verified: '✓',
    fabricated: '✗',
    unverifiable: '?',
    misrepresented: '⚠',
    error: '!',
  };

  const displayValue = data.type === 'url'
    ? `<a href="${escapeHtml(data.value)}" target="_blank" rel="noopener">${escapeHtml(data.value)}</a>`
    : escapeHtml(data.value);

  let detailsHtml = '';
  if (data.details) {
    detailsHtml += `<p>${escapeHtml(data.details)}</p>`;
  }
  if (data.claim) {
    detailsHtml += `<div class="claim-text">"${escapeHtml(data.claim)}"</div>`;
  }
  if (data.metadata) {
    const m = data.metadata;
    let metaHtml = '<div class="meta-info">';
    if (m.title) metaHtml += `<strong>Title:</strong> ${escapeHtml(m.title)}<br>`;
    if (m.authors) metaHtml += `<strong>Authors:</strong> ${escapeHtml(m.authors)}<br>`;
    if (m.year) metaHtml += `<strong>Year:</strong> ${m.year}<br>`;
    if (m.journal) metaHtml += `<strong>Journal:</strong> ${escapeHtml(m.journal)}<br>`;
    if (m.doi) metaHtml += `<strong>DOI:</strong> ${escapeHtml(m.doi)}`;
    metaHtml += '</div>';
    detailsHtml += metaHtml;
  }
  if (data.contentCheck?.relevant_quote) {
    detailsHtml += `<div class="relevant-quote"><strong>Source says:</strong> "${escapeHtml(data.contentCheck.relevant_quote)}"</div>`;
  }

  card.innerHTML = `
    <div class="card-header">
      <div class="card-header-left">
        <div class="citation-type">${escapeHtml(data.type)}${data.number ? ' [' + data.number + ']' : ''}</div>
        <div class="citation-value">${displayValue}</div>
      </div>
      <span class="badge ${data.status || 'checking'}">${statusIcons[data.status] || '...'} ${data.status || 'checking'}</span>
    </div>
    ${detailsHtml ? `<div class="card-details">${detailsHtml}</div>` : ''}
  `;

  const progressBar = citationList.querySelector('.progress-bar');
  const progressText = citationList.querySelector('.progress-text');
  if (progressBar) {
    citationList.insertBefore(card, progressBar);
  } else if (progressText) {
    citationList.insertBefore(card, progressText);
  } else {
    citationList.appendChild(card);
  }
}

function renderSummary(s) {
  const cards = [
    { cls: '', num: s.total, label: 'Total' },
    { cls: 'verified', num: s.verified, label: 'Verified' },
    { cls: 'fabricated', num: s.fabricated, label: 'Fabricated' },
    { cls: 'unverifiable', num: s.unverifiable, label: 'Unverifiable' },
    { cls: 'misrepresented', num: s.misrepresented, label: 'Misrepresented' },
  ].filter(c => c.cls === '' || c.num > 0);

  summaryDiv.innerHTML = cards.map(c => `
    <div class="stat-card ${c.cls}">
      <div class="num">${c.num}</div>
      <div class="label">${c.label}</div>
    </div>
  `).join('');
}

function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = String(str);
  return div.innerHTML;
}
