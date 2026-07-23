const cheerio = require('cheerio');

let GoogleGenerativeAI;
try {
  ({ GoogleGenerativeAI } = require('@google/generative-ai'));
} catch {}

function extractTextFromHtml(html) {
  const $ = cheerio.load(html);
  $('script, style, nav, footer, header, aside, .sidebar, .ad, .advertisement, [role="navigation"]').remove();

  const main = $('article, main, .content, .post-content, .article-body, .entry-content, [role="main"]');
  const raw = main.length > 0 ? main.text() : $('body').text();
  return raw.replace(/\s+/g, ' ').trim().substring(0, 10000);
}

async function verifyClaimWithAI(claim, sourceContent, apiKey) {
  if (!apiKey || !GoogleGenerativeAI) {
    return basicVerification(claim, sourceContent);
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

    const prompt = `You are a citation verification assistant. Determine whether the source content supports the claim.

CLAIM: "${claim}"

SOURCE CONTENT (excerpt): "${sourceContent.substring(0, 5000)}"

Respond ONLY with this JSON (no markdown fences):
{
  "verdict": "SUPPORTED" or "CONTRADICTED" or "NOT_FOUND" or "UNRELATED",
  "confidence": 0.0 to 1.0,
  "explanation": "One sentence explaining your finding",
  "relevant_quote": "Most relevant quote from the source, if any"
}

Rules:
- SUPPORTED: Source clearly states or strongly implies the claim
- CONTRADICTED: Source says something conflicting
- NOT_FOUND: Source exists but doesn't discuss the claim's topic
- UNRELATED: Source is about a completely different topic
- Be conservative: if unsure, use NOT_FOUND`;

    const result = await model.generateContent(prompt);
    const text = result.response.text();
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) return JSON.parse(jsonMatch[0]);
    return { verdict: 'ERROR', explanation: 'Could not parse AI response' };
  } catch (err) {
    if (err.message?.includes('API_KEY') || err.message?.includes('API key')) {
      return { verdict: 'ERROR', explanation: 'Invalid Gemini API key' };
    }
    return basicVerification(claim, sourceContent);
  }
}

function basicVerification(claim, sourceContent) {
  const stopWords = new Set([
    'the', 'and', 'that', 'this', 'with', 'from', 'have', 'been',
    'were', 'was', 'are', 'for', 'not', 'but', 'what', 'which',
    'their', 'they', 'more', 'also', 'than', 'into', 'some',
    'could', 'would', 'should', 'about', 'after', 'before',
  ]);

  const tokenize = (s) =>
    s.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/)
      .filter((w) => w.length > 3 && !stopWords.has(w));

  const claimWords = tokenize(claim);
  const sourceWords = new Set(tokenize(sourceContent));
  const matching = claimWords.filter((w) => sourceWords.has(w));
  const ratio = claimWords.length > 0 ? matching.length / claimWords.length : 0;

  if (ratio > 0.5) {
    return {
      verdict: 'LIKELY_RELATED',
      confidence: ratio,
      explanation: `${Math.round(ratio * 100)}% keyword overlap. Add a Gemini API key for deeper verification.`,
      method: 'keyword',
    };
  }
  return {
    verdict: 'LOW_OVERLAP',
    confidence: ratio,
    explanation: `Only ${Math.round(ratio * 100)}% keyword overlap. Add a Gemini API key for accurate verification.`,
    method: 'keyword',
  };
}

module.exports = { extractTextFromHtml, verifyClaimWithAI, basicVerification };
