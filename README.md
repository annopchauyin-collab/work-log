# Worklog Hub (Phase 1)

Self-Hosted Worklog & Engineering Summary Hub ด้วย **Fastify + SQLite (`better-sqlite3`) + React/Vite/Tailwind + Gemini (`@google/genai`)**

## ฟีเจอร์หลัก (Phase 1)
- **Authentication:** บังคับล็อกอินด้วย Username/Password จาก `.env` ผ่าน Signed HttpOnly Session Cookie
- **Projects & Categories (`category_id` FK):** จัดการโปรเจกต์, หัวข้องานเริ่มต้น, เปลี่ยนชื่อ, และรวมหัวข้อ (Merge) พร้อมระบบจับคู่หัวข้อเดิมก่อนเสมอเพื่อลดหัวข้อซ้ำซ้อน
- **Git Repositories & Manual Sync:** เพิ่ม Repo ผ่านหน้าเว็บ, เข้ารหัส PAT ด้วย AES-256-GCM, ส่ง Token ผ่าน `GIT_ASKPASS` ชั่วคราวโดยไม่ลง Log, กรอง `--no-merges` + `--author`, และกัน Commit ซ้ำด้วย `UNIQUE(source_ref)`
- **Dashboard & Non-Code Worklog:** Timeline กรองได้หลายมิติ, ปักหมุดงานสำคัญ, แก้ไข/เปลี่ยนสถานะ, และปุ่มเพิ่มงาน Non-Code
- **AI On-Demand Summarize:** ปุ่มสรุปงานตามช่วงเวลาและตัวกรองปัจจุบัน เลือกโทน `Executive` / `Technical` / `LINE` พร้อมปุ่ม Copy
- **Dual-Intent AI Chat:** ช่องเดียวรองรับทั้งถามสรุปย้อนหลัง (2-Step Parameterized Query) และพิมพ์บันทึกงาน (รองรับ **หลายงานในข้อความเดียว**) พร้อม Action Card แก้ไข/ลบด่วน (Undo)

## วิธีเริ่มต้นใช้งานด้วย Docker Compose (แนะนำ)

1. คัดลอกไฟล์ `.env.example` เป็น `.env` แล้วแก้ไขค่าสำคัญ:
   ```bash
   cp .env.example .env
   ```
   - สร้าง `APP_ENCRYPTION_KEY` และ `AUTH_SECRET` ขนาด 64 ตัวอักษร hex:
     ```bash
     openssl rand -hex 32
     ```
   - ตั้ง `AUTH_USERNAME` และ `AUTH_PASSWORD` สำหรับเข้าสู่ระบบ
   - ใส่ `GEMINI_API_KEY` จาก Google AI Studio

2. Build และรัน Container:
   ```bash
   docker compose up -d --build
   ```
   เปิดเบราว์เซอร์ไปที่ `http://localhost:3001`

> **หมายเหตุสำหรับ HTTP ภายในวง LAN:** ใน `docker-compose.yml` ตั้งค่า `COOKIE_SECURE=false` ไว้เป็นค่าเริ่มต้นเพื่อให้ล็อกอินผ่าน `http://<server-ip>:3001` ได้ทันที หากใช้งานหลัง HTTPS Reverse Proxy (เช่น Nginx / Traefik / K3s Ingress) แนะนำให้ตั้ง `COOKIE_SECURE=true` ใน `.env`

## วิธีรันแบบ Development บนเครื่อง (ไม่ต้องใช้ Docker)

```bash
# 1. ตั้งค่า .env ที่ root ของโปรเจกต์
cp .env.example .env

# 2. รัน Backend (Port 3001)
cd backend && npm install && npm run dev

# 3. รัน Frontend (Port 5173, proxy /api -> 3001)
cd frontend && npm install && npm run dev
```

## รัน Automated Integration Tests
```bash
cd backend && npm test
```
