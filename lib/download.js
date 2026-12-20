// lib/download.js
// Same-origin streaming proxy for official Mr. Capsules release binaries.
// Uses a strict static allowlist so browsers trigger native OS downloads directly
// (no cross-origin redirect or new tab) with Content-Disposition: attachment.

import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const RELEASE_ASSETS = new Map([
  ['mr-capsules-latest.apk', {
    url: 'https://github.com/alchemist4real/MR-CAPSULES/releases/download/apk-latest/mr-capsules-latest.apk',
    contentType: 'application/vnd.android.package-archive',
    filename: 'mr-capsules-latest.apk'
  }],
  ['mr-capsules-ios-unsigned.ipa', {
    url: 'https://github.com/alchemist4real/MR-CAPSULES/releases/download/tauri-latest/mr-capsules-ios-unsigned.ipa',
    contentType: 'application/octet-stream',
    filename: 'mr-capsules-ios-unsigned.ipa'
  }],
  ['Mr.Capsules_2.0.0_x64-setup.exe', {
    url: 'https://github.com/alchemist4real/MR-CAPSULES/releases/download/tauri-latest/Mr.Capsules_2.0.0_x64-setup.exe',
    contentType: 'application/vnd.microsoft.portable-executable',
    filename: 'Mr.Capsules_2.0.0_x64-setup.exe'
  }],
  ['Mr.Capsules_2.0.0_x64_en-US.msi', {
    url: 'https://github.com/alchemist4real/MR-CAPSULES/releases/download/tauri-latest/Mr.Capsules_2.0.0_x64_en-US.msi',
    contentType: 'application/x-msi',
    filename: 'Mr.Capsules_2.0.0_x64_en-US.msi'
  }],
  ['Mr.Capsules_2.0.0_aarch64.dmg', {
    url: 'https://github.com/alchemist4real/MR-CAPSULES/releases/download/tauri-latest/Mr.Capsules_2.0.0_aarch64.dmg',
    contentType: 'application/x-apple-diskimage',
    filename: 'Mr.Capsules_2.0.0_aarch64.dmg'
  }]
]);

export default async function downloadHandler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const host = req.headers.host || 'mr-capsules.vercel.app';
  const urlObj = new URL(req.url, `https://${host}`);
  const fromPath = urlObj.pathname.startsWith('/download/')
    ? urlObj.pathname.slice('/download/'.length)
    : '';
  const assetKey = String(req.query?.asset || fromPath || '').trim();
  const asset = RELEASE_ASSETS.get(assetKey);

  if (!asset) {
    return res.status(404).json({ error: 'Release asset not found' });
  }

  try {
    const upstream = await fetch(asset.url, {
      method: req.method,
      redirect: 'follow',
      headers: {
        'User-Agent': 'mr-capsules-download-proxy/1.0'
      }
    });

    if (!upstream.ok) {
      return res.status(502).json({ error: 'Upstream release unavailable' });
    }

    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${asset.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');

    const contentLength = upstream.headers.get('content-length');
    if (contentLength && /^\d+$/.test(contentLength)) {
      res.setHeader('Content-Length', contentLength);
    }

    if (req.method === 'HEAD' || !upstream.body) {
      res.statusCode = 200;
      return res.end();
    }

    res.statusCode = 200;
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (err) {
    if (!res.headersSent) {
      return res.status(502).json({ error: 'Download failed' });
    }
    try { res.end(); } catch {}
  }
}
