# Hospitality Cloud SaaS — Enterprise Hotel PMS

A full-stack, multi-tenant Hospitality SaaS PMS featuring **Liquid Glassmorphism + 3D interactive UI**, **IndexedDB offline mirror**, **SQLite WAL persistence**, **Firebase Auth/Firestore/RTDB**, **Supabase Storage**, **Resend Email**, **bidirectional n8n Workflow Automation**, and **self-coded Python, Java, and C/C++ engines**.

## Quick Start
1. Configure your keys in `.env` (see `.env.example`).
2. Install dependencies: `npm install`
3. Run the full-stack server: `npm run dev`
4. Open `http://localhost:3000` and sign in with your configured SaaS account.

## n8n Automation Setup
- **Zero-setup local runner:** Works out of the box via `N8N_WEBHOOK_URL="http://localhost:3000/api/n8n/local-runner"` with HMAC SHA-256 verification and live logging in the Developer Console.
- **External n8n / Docker:** Start `docker compose -f n8n/docker-compose.yml up -d` and import [n8n/workflows/pms-saas-automation.json](./n8n/workflows/pms-saas-automation.json).

## Documentation
- [ARCHITECTURE.md](./ARCHITECTURE.md) — System architecture & data flow
- [BLUEPRINT.md](./BLUEPRINT.md) — Module blueprint & RBAC matrix
- [ENGINES.md](./ENGINES.md) — Python, Java, and C/C++ self-coded engines
- [config/pms-blueprint.json](./config/pms-blueprint.json) — Machine-readable stack manifest

## Security & Secret Rotation Notice
- Never commit `.env` files or real credentials (`SESSION_SECRET`, `FIREBASE_PRIVATE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `N8N_API_KEY`).
- If any secret or API key was ever committed or hardcoded in earlier Git history, **rotate/regenerate it immediately** across Firebase, Supabase, Resend, and Vercel Environment Variables.

---
Developed with ❤️ by [Abhiram](https://abhirambehera.netlify.app)
