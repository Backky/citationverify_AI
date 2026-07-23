const axios = require('axios');

const CROSSREF_HEADERS = {
  'User-Agent': 'CitationVerifier/1.0 (mailto:citation-verifier@example.com)',
};

async function verifyDoi(doi) {
  try {
    const res = await axios.get(
      `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
      { timeout: 10000, headers: CROSSREF_HEADERS }
    );
    const w = res.data.message;
    return {
      exists: true,
      title: w.title?.[0],
      authors: w.author?.map((a) => `${a.given || ''} ${a.family || ''}`).join(', '),
      year:
        w['published-print']?.['date-parts']?.[0]?.[0] ||
        w['published-online']?.['date-parts']?.[0]?.[0] ||
        w.created?.['date-parts']?.[0]?.[0],
      journal: w['container-title']?.[0],
      url: w.URL,
      abstract: w.abstract?.replace(/<[^>]*>/g, ''),
    };
  } catch (err) {
    return { exists: false, error: err.response?.status === 404 ? 'DOI not found' : err.message };
  }
}

async function searchPaper(author, year, titleHint) {
  const result = await searchCrossRef(author, year, titleHint);
  if (result.found) return result;
  return searchSemanticScholar(author, year);
}

async function searchCrossRef(author, year, titleHint) {
  try {
    const query = [author, year, titleHint].filter(Boolean).join(' ');
    const params = { query, rows: 5 };
    if (year) params.filter = `from-pub-date:${year},until-pub-date:${year}`;

    const res = await axios.get('https://api.crossref.org/works', {
      params,
      timeout: 10000,
      headers: CROSSREF_HEADERS,
    });

    const items = res.data.message.items;
    if (!items?.length) return { found: false };

    const authorLower = author.toLowerCase().replace(/\s+et\s+al\.?/, '');
    const match = items.find((item) => {
      const families = item.author?.map((a) => (a.family || '').toLowerCase()) || [];
      return families.some((f) => f.includes(authorLower) || authorLower.includes(f));
    });

    if (!match) return { found: false };

    return {
      found: true,
      title: match.title?.[0],
      authors: match.author?.map((a) => `${a.given || ''} ${a.family || ''}`).join(', '),
      year:
        match['published-print']?.['date-parts']?.[0]?.[0] ||
        match['published-online']?.['date-parts']?.[0]?.[0],
      doi: match.DOI,
      journal: match['container-title']?.[0],
      abstract: match.abstract?.replace(/<[^>]*>/g, ''),
    };
  } catch {
    return { found: false };
  }
}

async function searchSemanticScholar(author, year) {
  try {
    const res = await axios.get(
      'https://api.semanticscholar.org/graph/v1/paper/search',
      {
        params: {
          query: `${author} ${year || ''}`.trim(),
          limit: 5,
          fields: 'title,authors,year,abstract,externalIds,url',
        },
        timeout: 10000,
      }
    );

    const papers = res.data.data;
    if (!papers?.length) return { found: false };

    const authorLower = author.toLowerCase().replace(/\s+et\s+al\.?/, '');
    const match = papers.find((p) => {
      const names = p.authors?.map((a) => a.name.toLowerCase()) || [];
      const yearOk = !year || p.year === parseInt(year);
      const authorOk = names.some(
        (n) => n.includes(authorLower) || authorLower.includes(n.split(' ').pop())
      );
      return yearOk && authorOk;
    });

    if (!match) return { found: false };

    return {
      found: true,
      title: match.title,
      authors: match.authors?.map((a) => a.name).join(', '),
      year: match.year,
      doi: match.externalIds?.DOI,
      url: match.url,
      abstract: match.abstract,
      source: 'Semantic Scholar',
    };
  } catch {
    return { found: false };
  }
}

module.exports = { verifyDoi, searchPaper };
