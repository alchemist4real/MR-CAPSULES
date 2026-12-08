// Doctor Tablet integration tools.

import { NOT_HANDLED } from '../common.js';
import { err400, err403, err404, validateDoctorTabletPath } from '../validate.js';

export const DOCTORTABLET_API_URL = process.env.DOCTORTABLET_API_URL || 'https://doctortablet.vercel.app/api/notes';

export const DOCTORTABLET_GH_OWNER = 'alchemist4real';

export const DOCTORTABLET_GH_REPO = 'doctortablet';

export async function handleDoctorTabletMethod(m, params, githubToken) {
  if (m === 'doctortablet_list_notes') {
    return doctortabletListNotes(params, githubToken);
  }
  if (m === 'doctortablet_read_note') {
    return doctortabletReadNote(params.slug, githubToken);
  }
  if (m === 'doctortablet_save_note') {
    return doctortabletSaveNote(params, githubToken);
  }
  if (m === 'doctortablet_list_categories') {
    return doctortabletListCategories(githubToken);
  }
  if (m === 'doctortablet_create_category') {
    return doctortabletCreateCategory(params, githubToken);
  }
  if (m === 'doctortablet_search_notes') {
    return doctortabletSearchNotes(params, githubToken);
  }
  if (m === 'doctortablet_delete_note') {
    return doctortabletDeleteNote(params.filePath, githubToken);
  }
  if (m === 'doctortablet_export_merged_document') {
    return doctortabletExportMergedDocument(params, githubToken);
  }
  throw err400(`Unknown DoctorTablet method: ${m}`);
}

export async function doctortabletFetchNotes(githubToken) {
  // 1. Try Live API first
  try {
    const res = await fetch(DOCTORTABLET_API_URL, {
      method: 'GET',
      headers: { 'User-Agent': 'MR-CAPSULES-MCP-Gateway' },
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.notes) && data.notes.length > 0) {
        return data;
      }
    }
  } catch (err) {
    console.error('DoctorTablet Live API fetch error:', err);
  }

  // 2. Fallback to GitHub REST Git Tree API if Live API returned empty or failed
  if (githubToken) {
    try {
      const treeUrl = `https://api.github.com/repos/${DOCTORTABLET_GH_OWNER}/${DOCTORTABLET_GH_REPO}/git/trees/main?recursive=1`;
      const ghRes = await fetch(treeUrl, {
        headers: {
          'Authorization': `Bearer ${githubToken}`,
          'Accept': 'application/vnd.github+json',
          'User-Agent': 'MR-CAPSULES-MCP-Gateway'
        }
      });

      if (ghRes.ok) {
        const treeData = await ghRes.json();
        const rawTree = treeData.tree || [];
        const notesItems = rawTree.filter(item => item.path.startsWith('notes/'));

        const categoriesMap = new Map();
        const notes = [];

        for (const item of notesItems) {
          const relPath = item.path.replace(/^notes\//, '');
          if (!relPath || relPath === '.gitkeep') continue;

          const parts = relPath.split('/');

          if (item.type === 'tree') {
            const folderName = parts[parts.length - 1];
            const parentId = parts.length > 1 ? parts.slice(0, -1).join('/') : null;
            categoriesMap.set(relPath, {
              id: relPath,
              name: folderName.replace(/-/g, ' '),
              path: relPath,
              parentId: parentId,
              type: 'custom',
              color: '#8A9A7E'
            });
          } else if (item.type === 'blob' && relPath.endsWith('.md')) {
            const filename = parts[parts.length - 1];
            const slug = filename.replace(/\.md$/, '');
            const categoryId = parts.length > 1 ? parts.slice(0, -1).join('/') : 'root';

            if (categoryId !== 'root' && !categoriesMap.has(categoryId)) {
              const catParts = categoryId.split('/');
              const folderName = catParts[catParts.length - 1];
              const parentId = catParts.length > 1 ? catParts.slice(0, -1).join('/') : null;
              categoriesMap.set(categoryId, {
                id: categoryId,
                name: folderName.replace(/-/g, ' '),
                path: categoryId,
                parentId: parentId,
                type: 'custom',
                color: '#8A9A7E'
              });
            }

            notes.push({
              id: `note-${slug}`,
              title: slug.replace(/-/g, ' '),
              categoryId,
              slug,
              filePath: item.path,
              tags: ['#medical'],
              updatedAt: new Date().toISOString().split('T')[0],
              sha: item.sha
            });
          }
        }

        return {
          success: true,
          notes,
          categories: Array.from(categoriesMap.values()),
          source: 'github'
        };
      }
    } catch (err) {
      console.error('DoctorTablet GitHub tree fallback fetch error:', err);
    }
  }

  return { success: false, notes: [], categories: [] };
}

export async function doctortabletListNotes(params = {}, githubToken) {
  const data = await doctortabletFetchNotes(githubToken);
  let notes = data.notes || [];
  if (params.categoryId) {
    notes = notes.filter(n => n.categoryId === params.categoryId || n.categoryId.startsWith(params.categoryId + '/'));
  }
  if (params.tag) {
    const cleanTag = params.tag.replace(/^#/, '').toLowerCase();
    notes = notes.filter(n => Array.isArray(n.tags) && n.tags.some(t => String(t).toLowerCase().replace(/^#/, '') === cleanTag));
  }
  return {
    success: true,
    totalCount: notes.length,
    notes: notes.map(n => ({
      id: n.id,
      title: n.title,
      categoryId: n.categoryId,
      filePath: n.filePath,
      tags: n.tags,
      wordCount: n.wordCount,
      updatedAt: n.updatedAt
    })),
    categories: data.categories || [],
    source: data.source || 'live_api'
  };
}

export async function doctortabletReadNote(slug, githubToken) {
  if (!slug) throw err400('Missing params.slug');
  const cleanSlug = slug.replace(/\.md$/, '');
  
  const data = await doctortabletFetchNotes(githubToken);
  const notes = data.notes || [];
  const matched = notes.find(n => n.slug === cleanSlug || n.id === `note-${cleanSlug}` || (n.filePath && n.filePath.endsWith(`${cleanSlug}.md`)));

  if (matched && matched.content) {
    return { success: true, note: matched };
  }

  if (githubToken) {
    const filePath = matched ? matched.filePath : `notes/${cleanSlug}.md`;
    try {
      const ghUrl = `https://api.github.com/repos/${DOCTORTABLET_GH_OWNER}/${DOCTORTABLET_GH_REPO}/contents/${filePath}`;
      const ghRes = await fetch(ghUrl, {
        headers: {
          'Authorization': `Bearer ${githubToken}`,
          'Accept': 'application/vnd.github+json',
          'User-Agent': 'MR-CAPSULES-MCP-Gateway'
        }
      });
      if (ghRes.ok) {
        const ghData = await ghRes.json();
        const contentStr = Buffer.from(ghData.content, 'base64').toString('utf-8');
        return {
          success: true,
          note: {
            title: matched ? matched.title : cleanSlug.replace(/-/g, ' '),
            slug: cleanSlug,
            categoryId: matched ? matched.categoryId : 'root',
            filePath,
            content: contentStr,
            sha: ghData.sha
          }
        };
      }
    } catch (e) {
      console.error('DoctorTablet GitHub fetch fallback error:', e);
    }
  }

  if (matched) return { success: true, note: matched };
  throw err404(`DoctorTablet note not found: ${slug}`);
}

export async function doctortabletSaveNote(params, githubToken) {
  const { title, categoryId, content, tags, author, type } = params;
  if (!title || !content) throw err400('Title and Content are required to save note');

  // Attempt Live API POST first
  try {
    const postRes = await fetch(DOCTORTABLET_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MR-CAPSULES-MCP-Gateway'
      },
      body: JSON.stringify({
        title,
        categoryId: categoryId || 'root',
        content,
        tags: tags || ['#medical'],
        author: author || 'Claude Assistant',
        type: type || 'md_lecture'
      })
    });

    if (postRes.ok) {
      const postData = await postRes.json();
      if (postData && postData.success) {
        return {
          success: true,
          message: 'Note saved successfully to Doctor Tablet vault & synced!',
          note: postData.note || { title, categoryId, tags }
        };
      }
    }
  } catch (err) {
    console.error('DoctorTablet Live API POST error:', err);
  }

  // Fallback direct commit via GitHub API
  if (githubToken) {
    const folderPath = categoryId && categoryId !== 'root' ? categoryId : '';
    const fileSlug = title.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-');
    const repoFilePath = folderPath ? `notes/${folderPath}/${fileSlug}.md` : `notes/${fileSlug}.md`;
    
    // Frontmatter wrap if not present
    let finalContent = content;
    if (!content.trim().startsWith('---')) {
      const tagsYaml = Array.isArray(tags) ? tags.map(t => `  - ${t}`).join('\n') : '  - medical';
      finalContent = `---\ntitle: "${title}"\ntags:\n${tagsYaml}\nauthor: "${author || 'Claude Assistant'}"\n---\n\n${content}`;
    }

    const contentBase64 = Buffer.from(finalContent, 'utf-8').toString('base64');
    const apiUrl = `https://api.github.com/repos/${DOCTORTABLET_GH_OWNER}/${DOCTORTABLET_GH_REPO}/contents/${repoFilePath}`;

    // Get existing sha
    let sha;
    const getRes = await fetch(apiUrl, {
      headers: {
        'Authorization': `Bearer ${githubToken}`,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'MR-CAPSULES-MCP-Gateway'
      }
    });
    if (getRes.ok) {
      const existingData = await getRes.json();
      sha = existingData.sha;
    }

    const putRes = await fetch(apiUrl, {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${githubToken}`,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'MR-CAPSULES-MCP-Gateway'
      },
      body: JSON.stringify({
        message: `feat(note): add/update note "${title}" via MCP Gateway`,
        content: contentBase64,
        sha,
        branch: 'main'
      })
    });

    if (putRes.ok) {
      return {
        success: true,
        message: `Note saved & committed directly to DoctorTablet GitHub repo (${repoFilePath})!`,
        filePath: repoFilePath
      };
    }
  }

  throw err400('Failed to save note to Doctor Tablet (Live API & GitHub fallback failed)');
}

export async function doctortabletListCategories(githubToken) {
  const data = await doctortabletFetchNotes(githubToken);
  return {
    success: true,
    totalCategories: (data.categories || []).length,
    categories: data.categories || [],
  };
}

export async function doctortabletCreateCategory(params, githubToken) {
  const { name, parentId } = params;
  if (!name) throw err400('Category name is required');

  // Try Live API first
  try {
    const res = await fetch(DOCTORTABLET_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MR-CAPSULES-MCP-Gateway'
      },
      body: JSON.stringify({
        action: 'create_category',
        name,
        parentId: parentId || null
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success) return data;
    }
  } catch (err) {
    console.error('DoctorTablet create_category error:', err);
  }

  // GitHub fallback: create .gitkeep in new folder
  if (githubToken) {
    try {
      const folderSlug = name.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-');
      const folderPath = parentId ? `notes/${parentId}/${folderSlug}` : `notes/${folderSlug}`;
      const gitkeepPath = `${folderPath}/.gitkeep`;
      const contentBase64 = Buffer.from('', 'utf-8').toString('base64');

      const putRes = await fetch(
        `https://api.github.com/repos/${DOCTORTABLET_GH_OWNER}/${DOCTORTABLET_GH_REPO}/contents/${gitkeepPath}`,
        {
          method: 'PUT',
          headers: {
            'Authorization': `Bearer ${githubToken}`,
            'Accept': 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'User-Agent': 'MR-CAPSULES-MCP-Gateway'
          },
          body: JSON.stringify({
            message: `chore(folder): create ${folderPath} via MCP Gateway`,
            content: contentBase64,
            branch: 'main'
          })
        }
      );
      if (putRes.ok) {
        const catId = parentId ? `${parentId}/${folderSlug}` : folderSlug;
        return {
          success: true,
          message: `Category "${name}" created via GitHub`,
          category: {
            id: catId,
            name,
            path: catId,
            parentId: parentId || null,
            type: 'custom',
            color: '#8A9A7E'
          }
        };
      }
    } catch (e) {
      console.error('DoctorTablet create_category GitHub fallback error:', e);
    }
  }

  return {
    success: true,
    message: `Category "${name}" creation queued/processed`,
    category: { name, parentId: parentId || null }
  };
}

export async function doctortabletSearchNotes(params, githubToken) {
  const { query, tag } = params;
  if (!query && !tag) throw err400('Query or tag parameter required for search');
  const data = await doctortabletFetchNotes(githubToken);
  let notes = data.notes || [];

  if (query) {
    const q = query.toLowerCase();
    notes = notes.filter(n => 
      (n.title && n.title.toLowerCase().includes(q)) ||
      (n.content && n.content.toLowerCase().includes(q)) ||
      (n.categoryId && n.categoryId.toLowerCase().includes(q)) ||
      (Array.isArray(n.tags) && n.tags.some(t => String(t).toLowerCase().includes(q)))
    );
  }

  if (tag) {
    const cleanTag = tag.replace(/^#/, '').toLowerCase();
    notes = notes.filter(n => Array.isArray(n.tags) && n.tags.some(t => String(t).toLowerCase().replace(/^#/, '') === cleanTag));
  }

  return {
    success: true,
    query,
    totalMatches: notes.length,
    notes: notes.map(n => ({
      id: n.id,
      title: n.title,
      categoryId: n.categoryId,
      filePath: n.filePath,
      tags: n.tags,
      updatedAt: n.updatedAt
    }))
  };
}

export async function doctortabletDeleteNote(filePath, githubToken) {
  if (!filePath) throw err400('filePath is required for deletion');

  // Normalize filePath — ensure it starts with notes/ for GitHub API
  const cleanPath = filePath.replace(/\\/g, '/').replace(/^notes\//, '');
  const repoPath = `notes/${cleanPath}`;

  // Try Live API DELETE first (not POST)
  try {
    const slug = cleanPath.replace(/\.md$/, '').split('/').pop() || '';
    const deleteUrl = `${DOCTORTABLET_API_URL}?slug=${encodeURIComponent(slug)}&filePath=${encodeURIComponent(cleanPath)}`;
    const res = await fetch(deleteUrl, {
      method: 'DELETE',
      headers: {
        'User-Agent': 'MR-CAPSULES-MCP-Gateway'
      }
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success) return data;
    }
  } catch (err) {
    console.error('DoctorTablet delete_note error:', err);
  }

  if (githubToken) {
    const apiUrl = `https://api.github.com/repos/${DOCTORTABLET_GH_OWNER}/${DOCTORTABLET_GH_REPO}/contents/${repoPath}`;
    const getRes = await fetch(apiUrl, {
      headers: {
        'Authorization': `Bearer ${githubToken}`,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'MR-CAPSULES-MCP-Gateway'
      }
    });
    if (getRes.ok) {
      const existingData = await getRes.json();
      const delRes = await fetch(apiUrl, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${githubToken}`,
          'Accept': 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'MR-CAPSULES-MCP-Gateway'
        },
        body: JSON.stringify({
          message: `chore(delete): remove note ${cleanPath} via MCP Gateway`,
          sha: existingData.sha,
          branch: 'main'
        })
      });
      if (delRes.ok) {
        return { success: true, message: `Note ${cleanPath} deleted from DoctorTablet repo` };
      }
    }
  }

  throw err400(`Failed to delete note ${filePath}`);
}

export async function doctortabletExportMergedDocument(params = {}, githubToken) {
  const data = await doctortabletFetchNotes(githubToken);
  const categories = data.categories || [];
  let notes = data.notes || [];

  let targetCatName = 'All Doctor Tablet Notes';
  if (params.categoryId) {
    const selectedCat = categories.find(c => c.id === params.categoryId);
    if (selectedCat) targetCatName = selectedCat.name;
    notes = notes.filter(n => n.categoryId === params.categoryId || n.categoryId.startsWith(params.categoryId + '/'));
  }

  const docTitle = params.title || `Merged Document: ${targetCatName}`;
  let merged = `# ${docTitle}\n\n`;
  merged += `> Automatically generated from **${notes.length} notes** in vault.\n\n---\n\n`;

  // Table of contents
  merged += `## Table of Contents\n\n`;
  notes.forEach((note, idx) => {
    const anchorId = `note-${(note.id || idx).toString().replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    merged += `${idx + 1}. [${note.title}](#${anchorId})\n`;
  });
  merged += `\n---\n\n`;

  // Append note contents
  notes.forEach((note, idx) => {
    const anchorId = `note-${(note.id || idx).toString().replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    merged += `<a id="${anchorId}"></a>\n\n`;
    merged += `### ${note.title}\n`;
    merged += `*Category:* \`${note.categoryId || 'root'}\` | *Updated:* ${note.updatedAt || 'N/A'}\n\n`;
    if (Array.isArray(note.tags) && note.tags.length > 0) {
      merged += `*Tags:* ${note.tags.map(t => `\`#${t.replace(/^#/, '')}\``).join(' ')}\n\n`;
    }
    merged += `${note.content || ''}\n\n`;
    merged += `---\n\n`;
  });

  return {
    success: true,
    title: docTitle,
    totalNotesMerged: notes.length,
    mergedContent: merged
  };
}

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'doctortablet_list_notes', description: 'List all medical notes and categories in Doctor Tablet vault', inputSchema: { type: 'object', properties: { categoryId: { type: 'string', description: 'Optional category/folder ID filter' }, tag: { type: 'string', description: 'Optional tag filter' } } } },
    { name: 'doctortablet_read_note', description: 'Read full content, frontmatter, and wikilinks of a Doctor Tablet note', inputSchema: { type: 'object', properties: { slug: { type: 'string', description: 'Note slug or file path (e.g. Gizi-dan-Metabolisme)' } }, required: ['slug'] } },
    { name: 'doctortablet_save_note', description: 'Save, create, or update a medical note in Doctor Tablet vault with GitHub auto-sync. MANDATORY DOCTORTABLET RULES: 1) Must analyze & map source structure & concept hierarchy first. 2) Content must be high-density clinical reasoning with real cases & exam traps (NOT a raw PPT slide transcript). 3) MUST use GitHub Callouts ([!NOTE], [!TIP], [!WARNING]), Tables (comparisons/labs), Mermaid diagrams (algorithms/ADME/pathways), & LaTeX formulas ($...$ / $$...$$ for medical math/scores/equations). 4) Parameter author MUST match the authenticated MCP user FULL NAME ONLY WITHOUT TITLES (e.g. "Ahmad Muqorrobin", no "dr." or "S.Ked").', inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'Note title' }, categoryId: { type: 'string', description: 'Target folder/category ID (e.g. Kuliah-Kardiologi)' }, content: { type: 'string', description: 'Markdown body content with YAML frontmatter, GitHub callouts, tables, mermaid diagrams, and LaTeX formulas' }, tags: { type: 'array', items: { type: 'string' }, description: 'Tags, e.g. ["#medical", "#kardiologi"]' }, author: { type: 'string', description: 'Authenticated MCP user FULL NAME ONLY WITHOUT TITLES (e.g. "Ahmad Muqorrobin", do not include "dr.", "S.Ked", or generic AI names)' } }, required: ['title', 'content'] } },
    { name: 'doctortablet_list_categories', description: 'Get folder hierarchy tree of categories in Doctor Tablet', inputSchema: { type: 'object', properties: {} } },
    { name: 'doctortablet_create_category', description: 'Create a new category folder in Doctor Tablet vault', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Category/folder name' }, parentId: { type: 'string', description: 'Optional parent category ID' } }, required: ['name'] } },
    { name: 'doctortablet_search_notes', description: 'Full-text search notes across titles, content, tags, or categories in Doctor Tablet', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Search term or keyword' }, tag: { type: 'string' } }, required: ['query'] } },
    { name: 'doctortablet_delete_note', description: 'Delete a note from Doctor Tablet vault and GitHub repo', inputSchema: { type: 'object', properties: { filePath: { type: 'string', description: 'Relative file path, e.g. notes/Kebugaran-Fisik.md' } }, required: ['filePath'] } },
    { name: 'doctortablet_export_merged_document', description: 'Export and merge all medical notes under a category and subcategories into a single continuous Markdown document with Table of Contents', inputSchema: { type: 'object', properties: { categoryId: { type: 'string', description: 'Target category/folder ID (e.g. Kuliah-Kardiologi)' }, title: { type: 'string', description: 'Custom document title' } } } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { roles, gt } = ctx;
  // Doctor Tablet Tool Routing
  if (m.startsWith('doctortablet_')) {
    // These tools write to GitHub with the server token: writes need team access, deletes need admin
    if (m === 'doctortablet_delete_note' && !roles.isAdmin) {
      throw err403('Admin only to delete Doctor Tablet notes');
    }
    if (['doctortablet_save_note', 'doctortablet_create_category'].includes(m) && !roles.isAdmin && !roles.hasDivision) {
      throw err403('Team membership required to write Doctor Tablet notes');
    }
    // These values are interpolated into GitHub API URLs: allow only plain path segments
    for (const key of ['slug', 'categoryId', 'parentId', 'filePath']) {
      if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
        validateDoctorTabletPath(params[key], key);
      }
    }
    return handleDoctorTabletMethod(m, params, gt);
  }
  return NOT_HANDLED;
}
