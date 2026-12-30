# 🤝 Contributing to MR-CAPSULES

Thank you for your interest in contributing to **MR-CAPSULES**! We are a non-profit educational sanctuary dedicated to preserving and sharing academic resources for medical and health science students.

---

## 👥 Roles & Workflow

**Admins** run the portal and publish the content. **Members** study in the app; to help with modules, open a pull request or ask an admin.

### 1. Build
- Craft CBT choice-based practice pools and HTML summaries.
- Use **Vibe Coding** (AI Prompt Engineering via Claude / Antigravity) to generate clean HTML without writing code manually.

### 2. Check
- Inspect the live preview in the built-in HTML CodeMirror editor.
- Validate key answers against references and textbook sources.

### 3. Publish
- An admin uploads the module in the **Content** tab or via MCP.

### Points
- Admins award points; they show on the leaderboard.
- Access to the app pauses after 30 days without new points, until an admin awards more.

---

## 🤖 AI Assistant Integration via MCP

If you use AI Assistants (Claude Web, Claude Desktop, Antigravity):
1. Navigate to **Admin Panel** &rarr; **API Keys** (admins only; members can connect through OAuth sign-in).
2. Click **+ Generate Key** (`mrc_...`).
3. Connect your AI agent via MCP endpoint: `https://mr-capsules.vercel.app/api/mcp`.

---

## 📋 Pull Request Process

1. Fork the repository and create a feature branch (`git checkout -b feature/cbt-pool-semester-3`).
2. Commit your changes with clear messages (`git commit -m "feat(cbt): add block 1.3 practicum pool"`).
3. Push to your branch and open a Pull Request.
4. Ensure all static build checks pass (`npm run build`).

Thank you for helping empower students and preserve academic knowledge! 💊
