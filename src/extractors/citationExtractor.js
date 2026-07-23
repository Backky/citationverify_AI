function extractCitations(text) {
  const citations = [];
  const seen = new Set();

  extractUrls(text, citations, seen);
  extractDois(text, citations, seen);
  extractAcademicCitations(text, citations);
  extractNumberedReferences(text, citations);

  citations.sort((a, b) => a.position - b.position);
  return citations;
}

function extractUrls(text, citations, seen) {
  const regex = /https?:\/\/[^\s\]<>"'`,;]+/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    let url = match[0];
    // Balance parentheses — strip trailing unmatched closing parens
    let depth = 0;
    let end = url.length;
    for (let i = 0; i < url.length; i++) {
      if (url[i] === '(') depth++;
      else if (url[i] === ')') {
        if (depth > 0) depth--;
        else { end = i; break; }
      }
    }
    url = url.substring(0, end).replace(/[.]+$/, '');
    if (seen.has(url)) continue;
    seen.add(url);

    if (url.match(/\b10\.\d{4,9}\//)) continue;

    citations.push({
      type: 'url',
      value: url,
      position: match.index,
      claim: extractClaim(text, match.index, match[0].length),
    });
  }
}

function extractDois(text, citations, seen) {
  const regex = /\b(10\.\d{4,9}\/[^\s)\]}<>"'`,;]+)/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const doi = match[1].replace(/[.)]+$/, '');
    if (seen.has(doi)) continue;
    seen.add(doi);

    citations.push({
      type: 'doi',
      value: doi,
      position: match.index,
      claim: extractClaim(text, match.index, match[0].length),
    });
  }
}

function extractAcademicCitations(text, citations) {
  const patterns = [
    /([A-Z][a-zÀ-ɏ]+(?:\s+(?:et\s+al\.?|&\s+[A-Z][a-zÀ-ɏ]+(?:\s+&\s+[A-Z][a-zÀ-ɏ]+)*))?)\s*\((\d{4}[a-z]?)\)/g,
    /\(([A-Z][a-zÀ-ɏ]+(?:\s+(?:et\s+al\.?|&\s+[A-Z][a-zÀ-ɏ]+))?),?\s*(\d{4}[a-z]?)\)/g,
  ];

  const seen = new Set();
  for (const regex of patterns) {
    let match;
    while ((match = regex.exec(text)) !== null) {
      const author = match[1];
      const year = match[2];
      const key = `${author}-${year}`;
      if (seen.has(key)) continue;
      seen.add(key);

      citations.push({
        type: 'academic',
        value: `${author} (${year})`,
        author,
        year,
        position: match.index,
        claim: extractClaim(text, match.index, match[0].length),
      });
    }
  }
}

function extractNumberedReferences(text, citations) {
  const refHeader = text.match(
    /\n\s*(?:references|bibliography|works\s+cited|sources)\s*\n/i
  );
  if (!refHeader) return;

  const bodyText = text.substring(0, refHeader.index);
  const refSection = text.substring(refHeader.index);

  const refMap = {};
  const refRegex = /\[(\d+)\]\s*(.+?)(?=\n\[\d+\]|\n\n|$)/gs;
  let match;
  while ((match = refRegex.exec(refSection)) !== null) {
    refMap[match[1]] = match[2].trim();
  }

  const inlineRegex = /\[(\d+)\]/g;
  const seen = new Set();
  while ((match = inlineRegex.exec(bodyText)) !== null) {
    const num = match[1];
    if (!refMap[num] || seen.has(num)) continue;
    seen.add(num);

    citations.push({
      type: 'numbered',
      value: refMap[num],
      number: parseInt(num),
      position: match.index,
      claim: extractClaim(bodyText, match.index, match[0].length),
    });
  }
}

function extractClaim(text, position, matchLength) {
  let start = position;
  while (start > 0 && !/[.!?\n]/.test(text[start - 1])) start--;
  while (start < position && /\s/.test(text[start])) start++;

  let end = position + matchLength;
  while (end < text.length && !/[.!?\n]/.test(text[end])) end++;
  if (end < text.length && /[.!?]/.test(text[end])) end++;

  return text.substring(start, end).trim();
}

module.exports = { extractCitations };
