require('dotenv').config();
const express = require('express');
const path = require('path');
const apiRoutes = require('./src/routes/api');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api', apiRoutes);

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Citation Verifier running at http://localhost:${PORT}`);
  });
}

module.exports = app;
