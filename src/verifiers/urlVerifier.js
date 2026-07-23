const axios = require('axios');

const HTTP_OPTS = {
  timeout: 10000,
  maxRedirects: 5,
  headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CitationVerifier/1.0)' },
  validateStatus: () => true,
};

async function verifyUrl(url) {
  try {
    const res = await axios.head(url, HTTP_OPTS);
    if (res.status >= 200 && res.status < 400) {
      return { exists: true, statusCode: res.status };
    }
    const getRes = await axios.get(url, { ...HTTP_OPTS, maxContentLength: 5 * 1024 * 1024 });
    return {
      exists: getRes.status >= 200 && getRes.status < 400,
      statusCode: getRes.status,
    };
  } catch (err) {
    try {
      const getRes = await axios.get(url, { ...HTTP_OPTS, maxContentLength: 5 * 1024 * 1024 });
      return {
        exists: getRes.status >= 200 && getRes.status < 400,
        statusCode: getRes.status,
      };
    } catch {
      return { exists: false, error: err.code || err.message };
    }
  }
}

async function fetchContent(url) {
  try {
    const res = await axios.get(url, {
      timeout: 15000,
      maxRedirects: 5,
      maxContentLength: 5 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CitationVerifier/1.0)' },
    });
    return { html: typeof res.data === 'string' ? res.data : JSON.stringify(res.data) };
  } catch {
    return null;
  }
}

module.exports = { verifyUrl, fetchContent };
