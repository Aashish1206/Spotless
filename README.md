# SPOTLESS

**SPOT · SCAN · SPOTLESS** — AI Waste Detection & Hotspot Mapping.

SPOTLESS is a full-stack computer-vision web application that turns street and gutter photos into quantified cleanliness scores, maps urban litter hotspots, and manages cleanup accountability through a 3-state verification loop.

---

## 3-Step Workflow

1. **Public Reporter (Spot & Scan)**
   - Upload a street photo via desktop drag-and-drop or mobile `Take Photo` (`capture="environment"`) / `Choose File`.
   - Pin the hotspot using browser GPS (`Use My Location`) or a draggable pin on the dark Leaflet map with silent Nominatim reverse geocoding.
   - `POST /analyze` runs YOLOv8n waste detection (`conf=0.35`), computes union litter area % and a **0–100 Cleanliness Score**, and creates an `OPEN` report.
2. **Operator Dispatch Console (Clean & Verify)**
   - Authenticated municipal/field operators log in via PBKDF2-salted session auth (`POST /auth/register` / `POST /auth/login`).
   - Operators open directly to the **Open** triage queue sorted by lowest cleanliness score first, inspect coordinates via `View pin`, and click `SUBMIT AFTER PHOTO` to upload cleanup proof.
3. **3-State Verification Machine (`OPEN` → `PENDING_VERIFY` → `RESOLVED`)**
   - **AI Auto-Resolve:** If the after-photo scores `>= 85`, the report immediately transitions to `RESOLVED`.
   - **Reporter-Only Sign-Off:** If `after_score < 85`, the report enters `PENDING_VERIFY` with a `Before | After` thumbnail toggle and score delta (`before% → after%`), where only Reporters see `CONFIRM` (`→ RESOLVED`) or `REOPEN` (`→ OPEN`).
   - **Lazy 48h Auto-Close:** Any `PENDING_VERIFY` report older than 48 hours automatically flips to `RESOLVED` on `GET /reports`.

---

## Tech Stack (v1 Local Baseline)

| Layer | Technology |
| --- | --- |
| **Frontend** | React 18, Vite |
| **Maps & Geocoding** | Leaflet (`react-leaflet`), OpenStreetMap tiles (CSS dark filter), Nominatim |
| **Backend API** | FastAPI, Uvicorn, Pydantic |
| **Database** | SQLite (`reports.db`) |
| **Auth & Security** | PBKDF2-HMAC (`sha256`, salted) password hashing + SQLite Bearer sessions |
| **AI / Vision** | YOLOv8n (`kendrickfff/waste-classification-yolov8-ken`) via Hugging Face Hub + OpenCV |

> **AI Model Note:** Used YOLOv8n waste-detection weights (`kendrickfff/waste-classification-yolov8-ken`) in class-agnostic mode (`conf=0.35`) to detect and quantify litter coverage without false-positive curb detections.

---

## Local Setup

### 1. Backend (Port `8000`)
```bash
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```
Interactive API docs: `http://127.0.0.1:8000/docs`

### 2. Frontend (Port `5174`)
```bash
cd frontend
npm install
npm run dev
```
App runs at `http://localhost:5174` (configured via `VITE_API_URL` in `frontend/.env.example`, defaulting to `http://127.0.0.1:8000`).

---

## Roadmap

- **`main` (v1 — Local Baseline):** Complete local MVP with FastAPI, SQLite, local `outputs/` storage, YOLOv8n inference, and React/Leaflet UI.
- **`deploy/supabase` (v2 — Cloud Deployment):** Migrate persistence and media to **Supabase Postgres + Storage**, deploy the React frontend to **Vercel**, host FastAPI + YOLOv8n in the cloud, and refine mobile UI polish.
