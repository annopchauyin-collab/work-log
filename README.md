# Worklog Hub

**Self-Hosted Worklog, AI Engineering Assistant & Commit Risk Review Hub**  
ระบบรวมประวัติการทำงานประจำวันทั้งจาก **Git Repositories** และ **งาน Non-Code** ไว้ในศูนย์กลางเดียว ขับเคลื่อนด้วย **Fastify 5 + SQLite (WAL) + React/Vite/Tailwind + Gemini AI** พร้อมรองรับ **PWA บนมือถือ**, **Analytics & ปฏิทินการทำงานแบบ Hybrid**, **วิเคราะห์ความเสี่ยงราย Commit**, **สรุปรายสัปดาห์อัตโนมัติ (Telegram / Push)** และ **Kubernetes (K3s) Production Manifests**

## ฟีเจอร์หลัก

### 1. Unified Worklog Timeline (Git + Non-Code)
* **เชื่อมต่อ Git หลายโปรเจกต์จากหน้าเว็บ:** รองรับ Public/Local, HTTPS + Personal Access Token (เข้ารหัส `AES-256-GCM`) และ SSH Key พร้อมปุ่ม **Test Connection**, **Sync ราย Repo** และ **Sync All** (รองรับโหมดดึงเฉพาะ Repo ที่เกินเวลา / stale)
* **กรองเฉพาะงานของคุณและกันซ้ำอัตโนมัติ:** ดึง Commit ตาม `Author Emails` ที่กำหนด (`--author`), ตัด Merge Commit (`--no-merges`), เก็บวัน-เวลา (`work_date`, `work_time`), รองรับวันเริ่มทำ (`started_date`) และกันข้อมูลซ้ำด้วย `UNIQUE(source_ref)`
* **จัดการงาน Non-Code & ไทม์ไลน์:** เพิ่ม/แก้ไขงานหน้างานหรือประชุม, ปักหมุดงานสำคัญ, สลับสถานะ (`Done` / `In Progress` / `Blocker`), ค้นหาและกรองได้หลายมิติ
* **จัดการโปรเจกต์และหัวข้องาน (`categories`):** รองรับการเพิ่ม, เปลี่ยนชื่อ และ **รวมหัวข้อที่คล้ายกัน (Merge)** ผ่าน Transaction พร้อมระบบจับคู่คำพ้องความหมายเพื่อลดหัวข้อซ้ำซ้อน

### 2. AI Worklog Assistant & On-Demand Summarize (Gemini)
* **Dual-Intent AI Chat พร้อมประวัติแชท (`ai_chat_messages`):**
  * **โหมดบันทึกงาน (`LOG_WORK`):** พิมพ์เล่าภาษาธรรมชาติได้ทันที รองรับ **หลายงานในข้อความเดียว**, แกะ `started_date` อัตโนมัติ, เลือกใช้หัวข้องานเดิมก่อนเสมอ พร้อม Action Card สำหรับแก้ไขหรือ Undo ด่วน
  * **โหมดถามสรุปย้อนหลัง (`QUERY`):** 2-Step Parameterized Query แปลงคำถามเป็นตัวกรองไปดึงข้อมูลจริงจาก SQLite แล้วเรียบเรียงคำตอบโดยไม่มั่วชื่อระบบ
* **ปุ่มสรุปรายงาน 3 โทน:** สรุปงานตามตัวกรองและช่วงเวลาปัจจุบันในโทน **Executive**, **Technical** หรือ **LINE** พร้อมปุ่ม Copy

### 3. On-Demand AI Commit Risk Review
* **กดวิเคราะห์ความเสี่ยงราย Commit (`LOW` / `MEDIUM` / `HIGH` / `CRITICAL`):** ดึง `git diff` จาก Bare Cache มาวิเคราะห์ Logic, Security, Breaking Changes, Performance และ Config/Deploy Impact แล้วเก็บลงตาราง `commit_risk_reviews` เพื่อไม่ให้วิเคราะห์ซ้ำโดยไม่จำเป็น (มีปุ่มวิเคราะห์ใหม่เมื่อต้องการ)
* **ลดคำเตือนหลอก (Anti-Hallucination Guardrails):** แนบ 5 Commit ก่อนหน้าของ Repo เดียวกัน + เวอร์ชัน Runtime/Package จริง (`package.json`, `Dockerfile`) เพื่อไม่ให้ตีตราแพ็กเกจหรือ Syntax เวอร์ชันใหม่เป็นบั๊ก พร้อมจัดลำดับไฟล์เสี่ยงสูงก่อนตัดขนาด Diff
* **พร้อมใช้งานก่อน Deploy:** แสดงพิกัดไฟล์, แท็กความมั่นใจ (`ยืนยันจาก Diff` / `ควรตรวจสอบเพิ่ม`), เช็กลิสต์ก่อน Deploy แบบติ๊กได้, ปุ่ม **Copy Markdown** และปุ่ม **ส่งเข้า Telegram**

### 4. Analytics, Activity Heatmap & Hybrid Work Calendar
* **KPI & Breakdown:** สรุปจำนวนงานรวม, สัดส่วน Git vs Non-Code, Active Days, งานสำคัญ/Blocker และกราฟสัดส่วนแยกตามโปรเจกต์และหัวข้อ
* **Activity Heatmap:** แสดงความหนาแน่นการทำงานรายวันสไตล์ GitHub Contribution Graph คลิกวันไหนดูรายละเอียดบนปฏิทินได้ทันที
* **ปฏิทินการทำงานแบบ Hybrid (Option C):** แสดงช่วงงานต่อเนื่องตาม `started_date` จริง และมีปุ่ม Toggle เปิดโหมด **Smart Auto-Span** (นับต่อจากงานล่าสุดทั้งระบบ ข้ามเสาร์-อาทิตย์ เพดานสูงสุด 7 วันทำการ) แยกแถบสีทึบ/เส้นประชัดเจน พร้อมปุ่มตั้งวันเริ่มจริงได้จากหน้าปฏิทิน

### 5. Weekly Digest, Notifications, Webhooks & PWA
* **สรุปรายสัปดาห์อัตโนมัติ:** รันผ่าน `npm run digest:weekly` หรือ K3s `CronJob` ให้ Sync Git ทุก Repo แล้วให้ Gemini สรุปรายสัปดาห์ (พร้อม Model Fallback & Timeout) บันทึกลง `weekly_digests` และส่งแจ้งเตือน
* **ระบบแจ้งเตือนหลายช่องทาง:** รองรับ **In-App Notification Drawer**, **Firebase Cloud Messaging (FCM Push)** และ **Telegram** รวมถึง Webhook Endpoints (`POST /api/webhooks/notify`, `POST /api/webhooks/grafana`) ที่ป้องกันด้วย `WEBHOOK_API_KEY`
* **Progressive Web App (PWA):** ติดตั้งบนหน้าจอมือถือ (Add to Home Screen) เปิดใช้งานเต็มจอพร้อมเมนู Bottom Navigation

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend** | Node.js (ESM), Fastify 5, SQLite (`better-sqlite3` + WAL Mode), Zod 4 |
| **AI & Messaging** | `@google/genai`, Telegram Bot API, `firebase-admin` (FCM) |
| **Frontend** | React 18, Vite 5, TypeScript, Tailwind CSS, Lucide Icons, PWA (`sw.js`) |
| **Container & Infra** | Multi-stage Docker (`node:26-bookworm-slim`), Docker Compose, Kubernetes (K3s) |

## โครงสร้างโปรเจกต์

```text
work-log/
├── Dockerfile                  # Multi-stage build (Frontend + Backend ใน Container เดียว)
├── docker-compose.yml          # รันแบบ self-hosted พร้อม Volume เก็บ DB และ Git Cache
├── .env.example                # ตัวอย่างตัวแปรระบบทั้งหมด
├── backend/
│   ├── src/
│   │   ├── app.js              # Fastify setup, Auth middleware, SPA static serving
│   │   ├── server.js           # Entry point
│   │   ├── config/env.js       # โหลดและตรวจสอบ Environment Variables
│   │   ├── db/index.js         # SQLite schema (WAL) + migrations + default seed
│   │   ├── jobs/               # weeklyDigest.js (CronJob runner)
│   │   ├── routes/             # auth, projects, categories, repositories, workItems, ai, analytics, notifications, webhooks, health
│   │   ├── services/           # gitSync, ai, aiPrompts, analytics, commitRisk, weeklyDigest, notification, webhook, auth
│   │   └── utils/              # crypto.js (AES-256-GCM), sanitize.js
│   └── test/e2e.test.js        # Integration & E2E tests
├── frontend/
│   ├── public/                 # manifest.webmanifest, sw.js, PWA icons
│   └── src/
│       ├── api/client.ts       # Typed API client
│       ├── components/         # FilterBar, WorkItemCard, WorkItemModal, AiChatPanel, AiSummaryModal, CommitRiskModal, ActivityHeatmap, WorkCalendarView, NotificationDrawer
│       └── pages/              # DashboardPage, AnalyticsPage, RepositoriesPage, ProjectsPage, LoginPage
└── kubernetes/                 # Deployment, PVC, Service, NetworkPolicy, CronJob และสคริปต์ deploy บน K3s
```

## การตั้งค่าตัวแปรระบบ (`.env`)

คัดลอกไฟล์ `.env.example` เป็น `.env` แล้วกำหนดค่าสำคัญ:

| ตัวแปร | จำเป็น | คำอธิบาย |
| :--- | :---: | :--- |
| `APP_ENCRYPTION_KEY` | ใช่ | คีย์ 64-char hex (`openssl rand -hex 32`) สำหรับเข้ารหัส Git PAT ด้วย AES-256-GCM |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | ใช่ | ชื่อผู้ใช้และรหัสผ่านสำหรับล็อกอินเข้าใช้งานระบบ |
| `AUTH_SECRET` | แนะนำ | คีย์สำหรับเซ็น Signed HttpOnly Session Cookie |
| `GEMINI_API_KEY` | ใช่ | API Key จาก Google AI Studio |
| `GEMINI_MODEL` / `GEMINI_REVIEW_MODEL` | ไม่บังคับ | โมเดลหลักสำหรับสรุป/แชท และโมเดลเฉพาะสำหรับวิเคราะห์ความเสี่ยง Commit (optional) |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ADMIN_ID` | ไม่บังคับ | สำหรับส่งสรุปรายสัปดาห์และผลวิเคราะห์ Commit เข้า Telegram |
| `NOTIFY_CHANNELS` | ไม่บังคับ | ช่องทางแจ้งเตือน เช่น `fcm,telegram` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | ไม่บังคับ | Service Account JSON สำหรับส่ง FCM Push Notification |
| `WEBHOOK_API_KEY` | ไม่บังคับ | คีย์สำหรับยืนยันตัวตน Webhook (`/api/webhooks/*`) |
| `COOKIE_SECURE` | ไม่บังคับ | ตั้ง `false` หากเข้าใช้งานผ่าน HTTP ภายในวง LAN และตั้ง `true` เมื่อใช้งานหลัง HTTPS |

## วิธีเริ่มต้นใช้งาน

### 1. รันด้วย Docker Compose (แนะนำสำหรับ Self-Hosted)
```bash
cp .env.example .env
# แก้ไขค่าใน .env (สร้าง key ด้วย: openssl rand -hex 32)
docker compose up -d --build
```
เปิดเบราว์เซอร์ไปที่ `http://localhost:3001`

### 2. รันแบบ Development บนเครื่อง
```bash
cp .env.example .env

# Terminal 1: Backend (Port 3001)
cd backend && npm install && npm run dev

# Terminal 2: Frontend (Port 5173, proxy /api -> 3001)
cd frontend && npm install && npm run dev
```

### 3. Deploy บน Kubernetes (K3s)
ไฟล์ในโฟลเดอร์ `kubernetes/` ตั้งค่า Production Hardening ไว้แล้ว (`readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `drop: ALL`, `Recreate` strategy สำหรับ SQLite RWO PVC และ Egress `NetworkPolicy`):
```bash
# 1. สร้าง/อัปเดต Secret จากไฟล์ .env
./kubernetes/create-secret.sh

# 2. Apply PVC, Deployment, Service และ NetworkPolicy
kubectl apply -f kubernetes/pvc.yaml
kubectl apply -f kubernetes/deployment.yaml
kubectl apply -f kubernetes/service.yaml
kubectl apply -f kubernetes/networkpolicy.yaml

# (ไม่บังคับ) เปิดใช้งาน CronJob สรุปรายสัปดาห์
kubectl apply -f kubernetes/cronjob-weekly-digest.yaml

# อัปเดตเวอร์ชันครั้งถัดไป (Build + Import เข้า k3s + Rolling/Recreate)
./kubernetes/update-versioned.sh
```

## คำสั่งทดสอบและงานเบื้องหลัง

```bash
# รัน Automated Integration Tests
cd backend && npm test

# ทดสอบรัน Weekly Digest ด้วยมือ
cd backend && npm run digest:weekly
```

## ภาพรวม API Endpoints หลัก

| กลุ่ม | Endpoints |
| :--- | :--- |
| **Auth & Health** | `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| **Projects & Categories** | `GET/POST /api/projects`, `PATCH/DELETE /api/projects/:id`, `GET/POST /api/categories`, `PATCH/DELETE /api/categories/:id`, `POST /api/categories/merge` |
| **Git Repositories** | `GET/POST /api/repositories`, `PATCH/DELETE /api/repositories/:id`, `POST /api/repositories/test-connection`, `POST /api/repositories/:id/sync`, `POST /api/repositories/sync-all` |
| **Work Items & Risk Review** | `GET/POST /api/work-items`, `PATCH/DELETE /api/work-items/:id`, `GET /api/work-items/:id/risk-review`, `POST /api/work-items/:id/analyze-risk`, `POST /api/work-items/:id/risk-review/telegram` |
| **AI & Analytics** | `POST /api/ai/summarize`, `POST /api/ai/chat`, `GET/DELETE /api/ai/chat/history`, `GET /api/analytics/overview`, `GET /api/analytics/calendar` |
| **Notifications & Webhooks** | `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`, `POST/DELETE /api/notifications/fcm-token`, `POST /api/notifications/test`, `POST /api/webhooks/notify`, `POST /api/webhooks/grafana` |
