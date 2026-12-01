# คู่มือการอัปเกรดเป็น Worklog Hub v2 (Multi-User PostgreSQL Edition)

เอกสารนี้สรุปโครงสร้างใหม่ของ **Worklog Hub v2** และขั้นตอนการขึ้นระบบพร้อมย้ายข้อมูลเดิมจาก SQLite (`worklog.db`) ไปยัง **PostgreSQL 16**

## สิ่งที่เปลี่ยนและเพิ่มเข้ามาใน v2
1. **ฐานข้อมูล PostgreSQL + แยกข้อมูลขาด 100% ด้วย `user_id`:**
   - ย้ายทุกตาราง (13 ตารางเดิม + `users` + `user_webhook_keys`) ไปบน PostgreSQL 16 (`pg` connection pool) รองรับการใช้งานและเขียนข้อมูลพร้อมกันหลาย User โดยไม่มีปัญหา lock
   - แยกโฟลเดอร์ Git Cache รายบุคคลเป็น `/app/data/git-cache/u-<user_id>/repo-<repo_id>.git`
   - แยก `fcm_tokens` และ `app_notifications` ตาม `user_id` (สลับบัญชีบนเบราว์เซอร์เดียวกัน Push ไม่รั่วข้ามคน)
2. **บังคับใช้ Gemini API Key ส่วนตัว (Mandatory BYOK):**
   - ถอดการใช้ `GEMINI_API_KEY` ส่วนกลางออกทั้งหมด ทุกบัญชีต้องตั้งค่า Gemini API Key ของตัวเองในเมนู **ตั้งค่าบัญชี (ไอคอนฟันเฟืองมุมขวาบน)** ซึ่งเข้ารหัสเก็บด้วย `AES-256-GCM`
   - ทั้ง AI Chat, Summarize, Commit Risk Review, AI Gateway Proxy, Grafana Webhook AI และ Weekly Digest จะใช้คีย์ส่วนตัวของเจ้าของบัญชีนั้นๆ เสมอ
3. **Webhook Keys แยกรายคน (`user_webhook_keys`):**
   - แต่ละ User สร้าง Webhook Key ของตัวเองได้ในหน้าตั้งค่าบัญชี เมื่อยิงเข้า `/api/webhooks/notify` หรือ `/api/webhooks/grafana` ระบบจะตรวจคีย์แล้วส่งแจ้งเตือน + FCM Push เฉพาะไปยังบัญชีเจ้าของคีย์นั้น
4. **ระบบจัดการผู้ใช้ (Admin & Profile):**
   - รหัสผ่านเก็บรูปแบบ `scrypt` + random salt
   - Admin สามารถเพิ่มบัญชีให้เพื่อนร่วมงาน, รีเซ็ตรหัสผ่าน, เปิด/ปิดบัญชีได้ในแท็บ **จัดการผู้ใช้** โดย **ไม่เห็นงานส่วนตัวของคนอื่น**
   - ผู้ใช้ทั่วไปเปลี่ยนรหัสผ่าน, ตั้งชื่อแสดงผล, ใส่ Gemini Key และจัดการ Webhook Key ของตัวเองได้ทันที
5. **ปรับปรุงมาตรฐานเพิ่มเติม:**
   - อัปเกรด `commitRiskService` และ `weeklyDigestService` ให้ใช้ `AbortController` (`abortSignal`) จริงแทน `Promise.race` และขยาย default `GEMINI_TIMEOUT_MS=120000` เพื่อลดปัญหาเสียโควต้าซ้ำตอน Timeout
   - แก้ไข `kubernetes/networkpolicy.yaml` ให้เปิด DNS (Port 53), PostgreSQL (`worklog-postgres:5432`), Loki (`monitoring:3100`) และ HTTPS (`443`) ครบถ้วน

---

## ขั้นตอนการขึ้นระบบบน Kubernetes (K3s) และย้ายข้อมูลเดิม

### ขั้นที่ 1: อัปเดต `.env` และสร้าง Secret ใหม่
เพิ่มค่า PostgreSQL ลงในไฟล์ `.env` ของคุณ (ดูตัวอย่างใน `.env.example`):
```env
POSTGRES_DB="worklog_hub"
POSTGRES_USER="worklog"
POSTGRES_PASSWORD="ตั้งรหัสผ่านที่ปลอดภัย"
DATABASE_URL="postgresql://worklog:ตั้งรหัสผ่านที่ปลอดภัย@worklog-postgres:5432/worklog_hub"
LOKI_TARGET_USERNAME="admin"
```
จากนั้นอัปเดต Secret ลง K3s:
```bash
./kubernetes/create-secret.sh
```

### ขั้นที่ 2: สร้าง PostgreSQL และอัปเดต NetworkPolicy
```bash
kubectl apply -f kubernetes/postgres.yaml
kubectl apply -f kubernetes/networkpolicy.yaml
kubectl rollout status deployment/worklog-postgres -n tj-apps
```

### ขั้นที่ 3: Build & Deploy Worklog Hub v2
```bash
kubectl apply -f kubernetes/deployment.yaml
kubectl apply -f kubernetes/cronjob-weekly-digest.yaml
kubectl apply -f kubernetes/cronjob-eqm-loki-daily.yaml
./kubernetes/update-versioned.sh
```
*(ตอนเริ่ม Pod ครั้งแรก ระบบจะสร้างตาราง PostgreSQL และสร้างบัญชี Admin คนแรกจาก `AUTH_USERNAME`/`AUTH_PASSWORD` ให้อัตโนมัติ)*

### ขั้นที่ 4: ย้ายข้อมูลเดิมจาก SQLite (`worklog.db`) เข้าบัญชี Admin
เนื่องจาก PVC `worklog-hub-data` เดิมยัง mount อยู่ที่ `/app/data` และยังมีไฟล์ `/app/data/worklog.db` อยู่ ให้รันคำสั่งย้ายข้อมูลครั้งเดียวผ่าน `kubectl exec`:
```bash
kubectl exec -n tj-apps deploy/worklog-hub -- npm run migrate:sqlite -- /app/data/worklog.db
```
*(หากต้องการระบุ username ปลายทางเอง ใส่ `--username <ชื่อผู้ใช้>` ต่อท้ายได้)*

### ขั้นที่ 5: ตั้งค่าหลังย้ายข้อมูลเสร็จ
1. ล็อกอินด้วยบัญชี Admin → กด **ไอคอนตั้งค่า (ฟันเฟืองมุมขวาบน)** → วาง **Gemini API Key ส่วนตัว** ของคุณแล้วกดบันทึก
2. เข้าแท็บ **Webhook Keys** เพื่อสร้าง Webhook Key ส่วนตัวใหม่สำหรับ Grafana / แจ้งเตือนภายนอก
3. เข้าแท็บ **จัดการผู้ใช้** เพื่อสร้างบัญชีให้เพื่อนร่วมงานทั้ง 5 คน (เมื่อเพื่อนล็อกอินครั้งแรก จะมีแถบเตือนให้ใส่ Gemini API Key ของตัวเองทันที)
4. ตรวจสอบว่าข้อมูลเดิมมาครบแล้วค่อยเก็บไฟล์ `/app/data/worklog.db` ไว้เป็น backup หรือย้ายออกได้ครับ

---

## วิธีรันทดสอบบนเครื่องด้วย Docker Compose
```bash
cp .env.example .env
# แก้ไข POSTGRES_PASSWORD, AUTH_PASSWORD, APP_ENCRYPTION_KEY ใน .env
docker compose up -d --build
```
เปิดเบราว์เซอร์ที่ `http://localhost:3001`
