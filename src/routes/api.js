const express = require('express');
const router = express.Router();
const { extractCitations } = require('../extractors/citationExtractor');
const { verifyUrl, fetchContent } = require('../verifiers/urlVerifier');
const { verifyDoi, searchPaper } = require('../verifiers/doiVerifier');
const { extractTextFromHtml, verifyClaimWithAI } = require('../verifiers/contentVerifier');

const RATE_LIMIT = 2;
const RATE_WINDOW = 5 * 60 * 1000;
const hits = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [ip, entries] of hits) {
    const valid = entries.filter((t) => now - t < RATE_WINDOW);
    if (valid.length === 0) hits.delete(ip);
    else hits.set(ip, valid);
  }
}, 60_000);

router.get('/rate-status', (req, res) => {
  const ip = req.ip;
  const now = Date.now();
  const entries = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW);
  const remaining = Math.max(0, RATE_LIMIT - entries.length);
  const resetIn = entries.length > 0 ? Math.ceil((entries[0] + RATE_WINDOW - now) / 1000) : 0;
  res.json({ remaining, resetIn });
});

router.post('/verify', async (req, res) => {
  const { text } = req.body;
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: 'Text is required' });
  }

  const ip = req.ip;
  const now = Date.now();
  const entries = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW);

  if (entries.length >= RATE_LIMIT) {
    const waitSec = Math.ceil((entries[0] + RATE_WINDOW - now) / 1000);
    return res.status(429).json({
      error: 'Rate limit reached',
      remaining: 0,
      resetIn: waitSec,
    });
  }

  entries.push(now);
  hits.set(ip, entries);

  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache');

  const send = (data) => res.write(JSON.stringify(data) + '\n');
  const geminiKey = process.env.GEMINI_API_KEY;

  try {
    const citations = extractCitations(text);
    send({ type: 'start', total: citations.length, hasAI: !!geminiKey });

    if (citations.length === 0) {
      send({ type: 'done', summary: { total: 0 } });
      return res.end();
    }

    const results = [];

    for (let i = 0; i < citations.length; i++) {
      const c = citations[i];
      send({ type: 'progress', index: i, citation: { type: c.type, value: c.value } });

      let result = { ...c, index: i };
      try {
        switch (c.type) {
          case 'url':
            result = await handleUrl(c, geminiKey, result);
            break;
          case 'doi':
            result = await handleDoi(c, geminiKey, result);
            break;
          case 'academic':
            result = await handleAcademic(c, geminiKey, result);
            break;
          case 'numbered':
            result = await handleNumbered(c, geminiKey, result);
            break;
        }
      } catch (err) {
        result.status = 'error';
        result.details = err.message;
      }

      results.push(result);
      send({ type: 'result', data: result });
    }

    send({
      type: 'done',
      summary: {
        total: results.length,
        verified: results.filter((r) => r.status === 'verified').length,
        fabricated: results.filter((r) => r.status === 'fabricated').length,
        unverifiable: results.filter((r) => r.status === 'unverifiable').length,
        misrepresented: results.filter((r) => r.status === 'misrepresented').length,
        error: results.filter((r) => r.status === 'error').length,
      },
    });
  } catch (err) {
    send({ type: 'error', message: err.message });
  }

  res.end();
});

async function handleUrl(citation, apiKey, result) {
  const check = await verifyUrl(citation.value);
  if (!check.exists) {
    result.status = 'fabricated';
    result.details = check.error
      ? `Could not reach URL: ${check.error}`
      : `URL returned HTTP ${check.statusCode}`;
    return result;
  }

  const claimText = citation.claim || '';
  const strippedClaim = claimText.replace(citation.value, '').replace(/[^\w]/g, '').trim();
  const hasMeaningfulClaim = strippedClaim.length > 15;

  if (!hasMeaningfulClaim) {
    result.status = 'unverifiable';
    result.details = 'URL is accessible but no factual claim to verify against';
    return result;
  }

  const content = await fetchContent(citation.value);
  if (content?.html) {
    const pageText = extractTextFromHtml(content.html);
    if (pageText.length > 50) {
      const v = await verifyClaimWithAI(claimText, pageText, apiKey);
      result.contentCheck = v;
      result.status = verdictToStatus(v.verdict);
      result.details = v.explanation;
      return result;
    }
  }

  result.status = 'unverifiable';
  result.details = 'URL is accessible but content could not be analyzed';
  return result;
}

async function handleDoi(citation, apiKey, result) {
  const info = await verifyDoi(citation.value);
  if (!info.exists) {
    result.status = 'fabricated';
    result.details = 'DOI not found in CrossRef registry';
    return result;
  }

  result.metadata = info;

  if (info.abstract && citation.claim) {
    const v = await verifyClaimWithAI(citation.claim, info.abstract, apiKey);
    result.contentCheck = v;
    result.status = verdictToStatus(v.verdict);
    result.details = `Paper: "${info.title}". ${v.explanation || ''}`;
    return result;
  }

  result.status = 'unverifiable';
  result.details = `Paper exists: "${info.title}" by ${info.authors} (${info.year}) — but claim could not be checked against content`;
  return result;
}

async function handleAcademic(citation, apiKey, result) {
  const info = await searchPaper(citation.author, citation.year);
  if (!info.found) {
    result.status = 'fabricated';
    result.details = `No paper by ${citation.author} (${citation.year}) found in CrossRef or Semantic Scholar`;
    return result;
  }

  result.metadata = info;

  if (info.abstract && citation.claim) {
    const v = await verifyClaimWithAI(citation.claim, info.abstract, apiKey);
    result.contentCheck = v;
    result.status = verdictToStatus(v.verdict);
    result.details = `Found: "${info.title}". ${v.explanation || ''}`;
    return result;
  }

  result.status = 'unverifiable';
  result.details = `Paper exists: "${info.title}" by ${info.authors} (${info.year}) — but claim could not be checked against content`;
  return result;
}

async function handleNumbered(citation, apiKey, result) {
  const urlMatch = citation.value.match(/https?:\/\/[^\s)\]}<>"'`,;]+/);
  if (urlMatch) {
    return handleUrl({ ...citation, value: urlMatch[0] }, apiKey, result);
  }

  const doiMatch = citation.value.match(/\b(10\.\d{4,9}\/[^\s)\]}<>"'`,;]+)/);
  if (doiMatch) {
    return handleDoi({ ...citation, value: doiMatch[1] }, apiKey, result);
  }

  const titleMatch = citation.value.match(/[""“]([^""”]+)[""”]/);
  if (titleMatch) {
    const info = await searchPaper(titleMatch[1], null, titleMatch[1]);
    if (info.found) {
      result.status = 'verified';
      result.metadata = info;
      result.details = `Found: "${info.title}"`;
      return result;
    }
  }

  result.status = 'unverifiable';
  result.details = 'Could not automatically verify this reference';
  return result;
}

function verdictToStatus(verdict) {
  switch (verdict) {
    case 'SUPPORTED':
      return 'verified';
    case 'CONTRADICTED':
      return 'misrepresented';
    case 'LIKELY_RELATED':
    case 'NOT_FOUND':
    case 'LOW_OVERLAP':
    case 'UNRELATED':
      return 'unverifiable';
    default:
      return 'unverifiable';
  }
}

module.exports = router;
