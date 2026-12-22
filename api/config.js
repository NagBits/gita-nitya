// Vercel Serverless Function: returns public runtime configuration
// Set GOOGLE_CLIENT_ID in Vercel Project Settings -> Environment Variables
module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  });
};
