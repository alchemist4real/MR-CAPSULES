// Documentation (docs.html) tools.

import { NOT_HANDLED } from '../common.js';
import { contentGet } from './content.js';
import { contentUpload } from './upload.js';
import { err400, err403 } from '../validate.js';

export async function docsGet(paramsOrGt, gtOrOwner, ownerOrRepo, repoOptional, reqHost = 'mr-capsules.vercel.app', branch = 'main') {
  let params = {}, gt, owner, repo;
  if (typeof paramsOrGt === 'object' && paramsOrGt !== null) {
    params = paramsOrGt;
    gt = gtOrOwner;
    owner = ownerOrRepo;
    repo = repoOptional;
  } else {
    gt = paramsOrGt;
    owner = gtOrOwner;
    repo = ownerOrRepo;
  }

  const fileData = await contentGet('docs.html', gt, owner, repo, undefined, branch);
  const html = fileData.content;

  if (params.full_html === true) {
    return { path: 'docs.html', html, size_bytes: html.length };
  }

  const rawSections = html.split('<div class="docs-section">');
  const outline = [];

  for (let i = 1; i < rawSections.length; i++) {
    const sec = rawSections[i];
    const endIdx = sec.indexOf('</div>');
    const secBody = endIdx !== -1 ? sec.substring(0, endIdx) : sec;
    const titleMatch = secBody.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : `Section ${i}`;
    outline.push({ sectionIndex: i, title });
  }

  if (params.sectionIndex !== undefined && params.sectionIndex !== null) {
    const sIdx = parseInt(params.sectionIndex);
    if (sIdx < 1 || sIdx >= rawSections.length) {
      throw err400(`Invalid sectionIndex: ${sIdx}. Valid range is 1 to ${rawSections.length - 1}`);
    }
    const targetSec = rawSections[sIdx];
    const endIdx = targetSec.indexOf('</div>');
    const secBody = endIdx !== -1 ? targetSec.substring(0, endIdx) : targetSec;
    const titleMatch = secBody.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : `Section ${sIdx}`;

    const cleanText = secBody
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
      .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
      .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n')
      .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, '$1\n')
      .replace(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi, ' | $1')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      sectionIndex: sIdx,
      title,
      total_sections: rawSections.length - 1,
      content_text: cleanText,
      content_html: `<div class="docs-section">\n${secBody.trim()}\n</div>`
    };
  }

  return {
    path: 'docs.html',
    total_sections: rawSections.length - 1,
    outline,
    hint: 'To read a specific section, call docs_get with { sectionIndex: <number> }. For full raw HTML, pass { full_html: true }.'
  };
}

export function sanitizeDocsHtml(rawHtml) {
  if (!rawHtml) return '';
  let cleaned = rawHtml;
  cleaned = cleaned.replace(/\s*style="[^"]*"/gi, '');
  cleaned = cleaned.replace(/\s*style='[^']*'/gi, '');
  cleaned = cleaned.replace(/<table(?!\s+class=)[^>]*>/gi, '<table class="docs-table">');
  cleaned = cleaned.replace(/<table\s+class="(?![^"]*docs-table)[^"]*"/gi, '<table class="docs-table"');
  return cleaned;
}

export async function docsUpdateSection(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  let { sectionIndex, title, contentHtml } = params;
  if (contentHtml) contentHtml = sanitizeDocsHtml(contentHtml);
  const docsData = await contentGet('docs.html', githubToken, owner, repo, undefined, branch);
  let html = docsData.content;

  const sections = html.split('<div class="docs-section">');
  if (sectionIndex < 1 || sectionIndex >= sections.length) {
    throw err400(`Invalid sectionIndex: ${sectionIndex}. Total sections: ${sections.length - 1}`);
  }

  let oldSec = sections[sectionIndex];
  let endIdx = oldSec.indexOf('</div>');
  if (endIdx === -1) endIdx = oldSec.length;

  let newSecContent = '\n';
  if (title) newSecContent += `        <h2>${title}</h2>\n`;
  if (contentHtml) newSecContent += `        ${contentHtml}\n      `;

  sections[sectionIndex] = newSecContent + oldSec.substring(endIdx);
  const updatedHtml = sections.join('<div class="docs-section">');

  const base64Content = Buffer.from(updatedHtml, 'utf-8').toString('base64');
  await contentUpload({ path: 'docs.html', contentBase64: base64Content }, adminEmail, githubToken, owner, repo, su, sk, branch);
  return { success: true, updatedSectionIndex: sectionIndex };
}

export async function docsAddSection(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  let { title, contentHtml, tabId = 'docsGeneral' } = params;
  if (contentHtml) contentHtml = sanitizeDocsHtml(contentHtml);
  const docsData = await contentGet('docs.html', githubToken, owner, repo, undefined, branch);
  let html = docsData.content;

  const sectionHtml = `\n      <div class="docs-section">\n        <h2>${title}</h2>\n        ${contentHtml}\n      </div>\n`;

  const containerMarker = `id="${tabId}"`;
  const containerIdx = html.indexOf(containerMarker);
  if (containerIdx === -1) {
    throw new Error(`Target tab container "${tabId}" not found in docs.html`);
  }

  const nextContainerIdx = html.indexOf('<div class="docs-container"', containerIdx + containerMarker.length);
  const scriptIdx = html.indexOf('<script>', containerIdx);
  let limitIdx = html.length;
  if (nextContainerIdx !== -1) limitIdx = Math.min(limitIdx, nextContainerIdx);
  if (scriptIdx !== -1) limitIdx = Math.min(limitIdx, scriptIdx);

  const closeDivIdx = html.lastIndexOf('</div>', limitIdx);
  if (closeDivIdx === -1 || closeDivIdx <= containerIdx) {
    throw new Error(`Could not find closing tag for container "${tabId}"`);
  }

  html = html.substring(0, closeDivIdx) + sectionHtml + html.substring(closeDivIdx);

  const base64Content = Buffer.from(html, 'utf-8').toString('base64');
  await contentUpload({ path: 'docs.html', contentBase64: base64Content }, adminEmail, githubToken, owner, repo, su, sk, branch);
  return { success: true, title, tabId };
}

export async function docsAddTab(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  let { tabId, title, iconSvg, contentHtml = '' } = params;
  if (contentHtml) contentHtml = sanitizeDocsHtml(contentHtml);
  const docsData = await contentGet('docs.html', githubToken, owner, repo, undefined, branch);
  let html = docsData.content;

  if (html.includes(`data-target="${tabId}"`) || html.includes(`id="${tabId}"`)) {
    throw new Error(`Tab with ID "${tabId}" already exists.`);
  }

  const defaultIcon = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`;
  const icon = iconSvg || defaultIcon;

  const tabButtonHtml = `\n      <div class="tab" data-target="${tabId}">\n        ${icon}\n        ${title}\n      </div>\n    `;
  
  const containerHtml = `\n    <div class="docs-container" id="${tabId}">\n      <div class="docs-title">${title.toUpperCase()}</div>\n      ${contentHtml}\n    </div>\n`;

  const tabsMarker = '<div class="tabs">';
  const tabsIdx = html.indexOf(tabsMarker);
  if (tabsIdx === -1) throw new Error('<div class="tabs"> not found in docs.html');
  const tabsCloseIdx = html.indexOf('</div>', tabsIdx);
  html = html.substring(0, tabsCloseIdx) + tabButtonHtml + html.substring(tabsCloseIdx);

  const scriptIdx = html.indexOf('<script>');
  const lastDivBeforeScript = html.lastIndexOf('</div>', scriptIdx);
  if (lastDivBeforeScript === -1) throw new Error('Closing container div before script not found');

  html = html.substring(0, lastDivBeforeScript) + containerHtml + html.substring(lastDivBeforeScript);

  const base64Content = Buffer.from(html, 'utf-8').toString('base64');
  await contentUpload({ path: 'docs.html', contentBase64: base64Content }, adminEmail, githubToken, owner, repo, su, sk, branch);
  return { success: true, tabId, title };
}

export async function docsUpdateTab(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  let { tabId, title, contentHtml } = params;
  if (contentHtml) contentHtml = sanitizeDocsHtml(contentHtml);
  const docsData = await contentGet('docs.html', githubToken, owner, repo, undefined, branch);
  let html = docsData.content;

  if (title) {
    const tabRegex = new RegExp(`(<div class="tab[^"]*" data-target="${tabId}">[\\s\\S]*?<\\/div>)`);
    if (tabRegex.test(html)) {
      html = html.replace(tabRegex, (match) => {
        return match.replace(/>\s*([^<]+)\s*<\/div>/, `> ${title}</div>`);
      });
    }
  }

  if (contentHtml) {
    const containerMarker = `id="${tabId}"`;
    const containerIdx = html.indexOf(containerMarker);
    if (containerIdx === -1) throw new Error(`Tab container "${tabId}" not found`);

    const startIdx = html.indexOf('>', containerIdx) + 1;
    const nextContainerIdx = html.indexOf('<div class="docs-container"', startIdx);
    const scriptIdx = html.indexOf('<script>', startIdx);
    let limitIdx = html.length;
    if (nextContainerIdx !== -1) limitIdx = Math.min(limitIdx, nextContainerIdx);
    if (scriptIdx !== -1) limitIdx = Math.min(limitIdx, scriptIdx);

    const endIdx = html.lastIndexOf('</div>', limitIdx);
    const newInner = `\n      <div class="docs-title">${(title || tabId).toUpperCase()}</div>\n      ${contentHtml}\n    `;
    html = html.substring(0, startIdx) + newInner + html.substring(endIdx);
  }

  const base64Content = Buffer.from(html, 'utf-8').toString('base64');
  await contentUpload({ path: 'docs.html', contentBase64: base64Content }, adminEmail, githubToken, owner, repo, su, sk, branch);
  return { success: true, tabId };
}

export async function docsDeleteTab(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  const { tabId } = params;
  const docsData = await contentGet('docs.html', githubToken, owner, repo, undefined, branch);
  let html = docsData.content;

  const tabBtnRegex = new RegExp(`\\s*<div class="tab[^"]*" data-target="${tabId}">[\\s\\S]*?<\\/div>`, 'g');
  html = html.replace(tabBtnRegex, '');

  const containerMarker = `id="${tabId}"`;
  const containerIdx = html.indexOf(containerMarker);
  if (containerIdx !== -1) {
    const divStartIdx = html.lastIndexOf('<div class="docs-container"', containerIdx);
    const startIdx = html.indexOf('>', containerIdx) + 1;
    const nextContainerIdx = html.indexOf('<div class="docs-container"', startIdx);
    const scriptIdx = html.indexOf('<script>', startIdx);
    let limitIdx = html.length;
    if (nextContainerIdx !== -1) limitIdx = Math.min(limitIdx, nextContainerIdx);
    if (scriptIdx !== -1) limitIdx = Math.min(limitIdx, scriptIdx);

    const endDivIdx = html.lastIndexOf('</div>', limitIdx);
    const fullEndIdx = html.indexOf('>', endDivIdx) + 1;
    html = html.substring(0, divStartIdx) + html.substring(fullEndIdx);
  }

  const base64Content = Buffer.from(html, 'utf-8').toString('base64');
  await contentUpload({ path: 'docs.html', contentBase64: base64Content }, adminEmail, githubToken, owner, repo, su, sk, branch);
  return { success: true, tabId };
}

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'docs_get', description: 'Get documentation outline or a specific section from docs.html. By default returns table of contents in ~250 tokens instead of full 86KB HTML.', inputSchema: { type: 'object', properties: { sectionIndex: { type: 'number', description: '1-indexed section number to fetch only that specific section' }, full_html: { type: 'boolean', description: 'If true, returns full raw docs.html' } } } },
    { name: 'docs_update_section', description: 'Update or revise a specific documentation section in docs.html', inputSchema: { type: 'object', properties: { sectionIndex: { type: 'number', description: '1-indexed section number' }, title: { type: 'string' }, contentHtml: { type: 'string' } }, required: ['sectionIndex'] } },
    { name: 'docs_add_section', description: 'Append a new documentation section to docs.html', inputSchema: { type: 'object', properties: { title: { type: 'string' }, contentHtml: { type: 'string' } }, required: ['title', 'contentHtml'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, cfg, su, sk, gt, contentMount } = ctx;
  if (m === 'docs_get') { const mt = await contentMount(); return docsGet(params, gt, mt.owner, mt.repo, cfg.reqHost, mt.branch); }
  if (m === 'docs_update_section') {
    if (!roles.isAdmin) throw err403('Admin only to edit documentation');
    const mt = await contentMount();
    return docsUpdateSection(params, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch);
  }
  if (m === 'docs_add_section') {
    if (!roles.isAdmin) throw err403('Admin only to edit documentation');
    const mt = await contentMount();
    return docsAddSection(params, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch);
  }
  return NOT_HANDLED;
}
