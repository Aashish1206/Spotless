from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
from pathlib import Path
import secrets
import shutil
import sqlite3
import tempfile
from typing import Optional
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from analyze import analyze_image


BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "reports.db"
OUTPUTS_DIR = BASE_DIR / "outputs"
AUTO_VERIFY_SCORE_THRESHOLD = 85
PENDING_AUTO_CLOSE_HOURS = 48
PBKDF2_ITERATIONS = 100_000

OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
bearer_scheme = HTTPBearer(auto_error=False)


class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str


class LoginRequest(BaseModel):
    email: str
    password: str


def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    derived = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        bytes.fromhex(salt),
        PBKDF2_ITERATIONS,
    )
    return f"{salt}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt_hex, expected_hex = stored_hash.split("$", 1)
        derived = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt_hex),
            PBKDF2_ITERATIONS,
        )
        return hmac.compare_digest(derived.hex(), expected_hex)
    except ValueError:
        return False


def create_session(conn: sqlite3.Connection, operator_id: int) -> str:
    token = secrets.token_urlsafe(32)
    created_at = datetime.now(timezone.utc).isoformat()
    conn.execute(
        "INSERT INTO sessions (token, operator_id, created_at) VALUES (?, ?, ?)",
        (token, operator_id, created_at),
    )
    return token


def init_db() -> None:
    with get_db_connection() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                location TEXT,
                lat REAL,
                lng REAL,
                timestamp TEXT NOT NULL,
                item_count INTEGER NOT NULL,
                area_percent REAL NOT NULL,
                score INTEGER NOT NULL,
                status TEXT NOT NULL,
                resolved INTEGER NOT NULL DEFAULT 0,
                status_state TEXT NOT NULL DEFAULT 'OPEN',
                after_image_url TEXT,
                after_score INTEGER,
                pending_since TEXT,
                image_url TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS operators (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                operator_id INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (operator_id) REFERENCES operators(id) ON DELETE CASCADE
            )
            """
        )

        existing_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(reports)").fetchall()
        }
        migrations = [
            ("status_state", "TEXT NOT NULL DEFAULT 'OPEN'"),
            ("after_image_url", "TEXT"),
            ("after_score", "INTEGER"),
            ("pending_since", "TEXT"),
        ]
        for col_name, col_def in migrations:
            if col_name not in existing_columns:
                conn.execute(f"ALTER TABLE reports ADD COLUMN {col_name} {col_def}")

        conn.execute(
            """
            UPDATE reports
            SET status_state = 'RESOLVED'
            WHERE resolved = 1 AND (status_state IS NULL OR status_state = 'OPEN')
            """
        )
        conn.commit()


def require_operator(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Operator Bearer token required.")

    with get_db_connection() as conn:
        row = conn.execute(
            """
            SELECT o.id, o.name, o.email
            FROM sessions s
            JOIN operators o ON o.id = s.operator_id
            WHERE s.token = ?
            """,
            (credentials.credentials,),
        ).fetchone()

    if row is None:
        raise HTTPException(status_code=401, detail="Invalid or expired operator session.")

    return {"id": row["id"], "name": row["name"], "email": row["email"]}


def parse_iso_utc(value: str) -> Optional[datetime]:
    try:
        dt = datetime.fromisoformat(value)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def auto_close_expired_pending(conn: sqlite3.Connection) -> None:
    now_utc = datetime.now(timezone.utc)
    cutoff = timedelta(hours=PENDING_AUTO_CLOSE_HOURS)
    pending_rows = conn.execute(
        "SELECT id, pending_since FROM reports WHERE status_state = 'PENDING_VERIFY' AND pending_since IS NOT NULL"
    ).fetchall()

    expired_ids = []
    for row in pending_rows:
        pending_dt = parse_iso_utc(row["pending_since"])
        if pending_dt is not None and (now_utc - pending_dt) >= cutoff:
            expired_ids.append(row["id"])

    if expired_ids:
        placeholders = ",".join("?" for _ in expired_ids)
        conn.execute(
            f"""
            UPDATE reports
            SET status_state = 'RESOLVED', resolved = 1, pending_since = NULL
            WHERE id IN ({placeholders})
            """,
            expired_ids,
        )
        conn.commit()


def row_to_report(row: sqlite3.Row) -> dict:
    status_state = row["status_state"] or ("RESOLVED" if row["resolved"] else "OPEN")
    return {
        "id": row["id"],
        "location": row["location"],
        "lat": row["lat"],
        "lng": row["lng"],
        "timestamp": row["timestamp"],
        "item_count": row["item_count"],
        "area_percent": row["area_percent"],
        "score": row["score"],
        "status": row["status"],
        "resolved": status_state == "RESOLVED",
        "status_state": status_state,
        "after_image_url": row["after_image_url"],
        "after_score": row["after_score"],
        "pending_since": row["pending_since"],
        "image_url": row["image_url"],
    }


@asynccontextmanager
async def lifespan(_: FastAPI):
    OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
    init_db()
    yield


app = FastAPI(title="Smart Cleanliness Monitor API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:5174"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/outputs", StaticFiles(directory=str(OUTPUTS_DIR)), name="outputs")


@app.post("/auth/register")
def register_operator(payload: RegisterRequest) -> dict:
    name = payload.name.strip()
    email = payload.email.strip().lower()
    password = payload.password

    if not name:
        raise HTTPException(status_code=400, detail="Name is required.")
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    if len(password) < 6:
        raise HTTPException(
            status_code=400,
            detail="Password must be at least 6 characters.",
        )

    created_at = datetime.now(timezone.utc).isoformat()
    password_hash = hash_password(password)

    with get_db_connection() as conn:
        existing = conn.execute(
            "SELECT id FROM operators WHERE email = ?", (email,)
        ).fetchone()
        if existing is not None:
            raise HTTPException(
                status_code=409,
                detail="An operator with this email already exists.",
            )

        cursor = conn.execute(
            """
            INSERT INTO operators (name, email, password_hash, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (name, email, password_hash, created_at),
        )
        operator_id = cursor.lastrowid
        token = create_session(conn, operator_id)
        conn.commit()

    return {
        "token": token,
        "operator": {
            "id": operator_id,
            "name": name,
            "email": email,
        },
    }


@app.post("/auth/login")
def login_operator(payload: LoginRequest) -> dict:
    email = payload.email.strip().lower()
    password = payload.password

    with get_db_connection() as conn:
        row = conn.execute(
            "SELECT id, name, email, password_hash FROM operators WHERE email = ?",
            (email,),
        ).fetchone()
        if row is None or not verify_password(password, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password.")

        token = create_session(conn, row["id"])
        conn.commit()

    return {
        "token": token,
        "operator": {
            "id": row["id"],
            "name": row["name"],
            "email": row["email"],
        },
    }


@app.post("/auth/logout")
def logout_operator(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    if credentials is not None and credentials.scheme.lower() == "bearer":
        with get_db_connection() as conn:
            conn.execute(
                "DELETE FROM sessions WHERE token = ?",
                (credentials.credentials,),
            )
            conn.commit()
    return {"ok": True}


@app.post("/analyze")
async def analyze_upload(
    file: UploadFile = File(...),
    location: Optional[str] = Form(None),
    lat: Optional[float] = Form(None),
    lng: Optional[float] = Form(None),
) -> dict:
    if not file.filename:
        raise HTTPException(status_code=400, detail="No image file uploaded.")

    suffix = Path(file.filename).suffix or ".jpg"
    output_filename = f"{uuid4().hex}.jpg"
    output_path = OUTPUTS_DIR / output_filename

    with tempfile.TemporaryDirectory() as tmp_dir:
        temp_input_path = Path(tmp_dir) / f"upload{suffix}"
        with temp_input_path.open("wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        try:
            analysis = analyze_image(temp_input_path, output_path)
        except ValueError as exc:
            if output_path.exists():
                output_path.unlink()
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    timestamp = datetime.now(timezone.utc).isoformat()
    image_url = f"/outputs/{output_filename}"

    with get_db_connection() as conn:
        cursor = conn.execute(
            """
            INSERT INTO reports (
                location, lat, lng, timestamp, item_count,
                area_percent, score, status, resolved, status_state, image_url
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'OPEN', ?)
            """,
            (
                location,
                lat,
                lng,
                timestamp,
                analysis["item_count"],
                analysis["area_percent"],
                analysis["score"],
                analysis["status"],
                image_url,
            ),
        )
        conn.commit()
        report_id = cursor.lastrowid
        row = conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()

    report = row_to_report(row)
    report["detections"] = analysis["detections"]
    return report


@app.get("/reports")
def list_reports() -> list[dict]:
    with get_db_connection() as conn:
        auto_close_expired_pending(conn)
        rows = conn.execute(
            "SELECT * FROM reports ORDER BY score ASC, id DESC"
        ).fetchall()
    return [row_to_report(row) for row in rows]


@app.patch("/reports/{report_id}/resolve")
async def resolve_report(
    report_id: int,
    file: Optional[UploadFile] = File(None),
    _: dict = Depends(require_operator),
) -> dict:
    with get_db_connection() as conn:
        row = conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Report not found.")

    after_image_url = row["after_image_url"]
    after_score = row["after_score"]
    now_iso = datetime.now(timezone.utc).isoformat()

    if file is not None and file.filename:
        suffix = Path(file.filename).suffix or ".jpg"
        output_filename = f"{uuid4().hex}.jpg"
        output_path = OUTPUTS_DIR / output_filename

        with tempfile.TemporaryDirectory() as tmp_dir:
            temp_input_path = Path(tmp_dir) / f"after{suffix}"
            with temp_input_path.open("wb") as buffer:
                shutil.copyfileobj(file.file, buffer)

            try:
                analysis = analyze_image(temp_input_path, output_path)
            except ValueError as exc:
                if output_path.exists():
                    output_path.unlink()
                raise HTTPException(status_code=400, detail=str(exc)) from exc

        after_image_url = f"/outputs/{output_filename}"
        after_score = analysis["score"]

        if after_score >= AUTO_VERIFY_SCORE_THRESHOLD:
            new_state = "RESOLVED"
            resolved_flag = 1
            pending_since = None
        else:
            new_state = "PENDING_VERIFY"
            resolved_flag = 0
            pending_since = now_iso
    else:
        new_state = "PENDING_VERIFY"
        resolved_flag = 0
        pending_since = now_iso

    with get_db_connection() as conn:
        conn.execute(
            """
            UPDATE reports
            SET status_state = ?,
                resolved = ?,
                after_image_url = ?,
                after_score = ?,
                pending_since = ?
            WHERE id = ?
            """,
            (
                new_state,
                resolved_flag,
                after_image_url,
                after_score,
                pending_since,
                report_id,
            ),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()

    return row_to_report(updated)


@app.delete("/reports/{report_id}")
def delete_report(report_id: int) -> dict:
    with get_db_connection() as conn:
        row = conn.execute(
            "SELECT id, image_url, after_image_url FROM reports WHERE id = ?",
            (report_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Report not found.")

        image_urls = [row["image_url"], row["after_image_url"]]
        conn.execute("DELETE FROM reports WHERE id = ?", (report_id,))
        conn.commit()

    outputs_root = OUTPUTS_DIR.resolve()
    for url in image_urls:
        if not url:
            continue
        filename = Path(url).name
        if not filename:
            continue
        candidate = (outputs_root / filename).resolve()
        if candidate.parent == outputs_root and candidate.exists() and candidate.is_file():
            candidate.unlink()

    return {"deleted": report_id}


@app.patch("/reports/{report_id}/confirm")
def confirm_report(report_id: int) -> dict:
    with get_db_connection() as conn:
        row = conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Report not found.")
        if row["status_state"] != "PENDING_VERIFY":
            raise HTTPException(
                status_code=400,
                detail="Only PENDING_VERIFY reports can be confirmed.",
            )

        conn.execute(
            """
            UPDATE reports
            SET status_state = 'RESOLVED', resolved = 1, pending_since = NULL
            WHERE id = ?
            """,
            (report_id,),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()

    return row_to_report(updated)


@app.delete("/reports/{report_id}")
def delete_report(report_id: int) -> dict:
    with get_db_connection() as conn:
        row = conn.execute(
            "SELECT id, image_url, after_image_url FROM reports WHERE id = ?",
            (report_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Report not found.")

        image_urls = [row["image_url"], row["after_image_url"]]
        conn.execute("DELETE FROM reports WHERE id = ?", (report_id,))
        conn.commit()

    outputs_root = OUTPUTS_DIR.resolve()
    for url in image_urls:
        if not url:
            continue
        filename = Path(url).name
        if not filename:
            continue
        candidate = (outputs_root / filename).resolve()
        if candidate.parent == outputs_root and candidate.exists() and candidate.is_file():
            candidate.unlink()

    return {"deleted": report_id}


@app.patch("/reports/{report_id}/reopen")
def reopen_report(report_id: int) -> dict:
    with get_db_connection() as conn:
        row = conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Report not found.")
        if row["status_state"] != "PENDING_VERIFY":
            raise HTTPException(
                status_code=400,
                detail="Only PENDING_VERIFY reports can be reopened.",
            )

        conn.execute(
            """
            UPDATE reports
            SET status_state = 'OPEN', resolved = 0, pending_since = NULL
            WHERE id = ?
            """,
            (report_id,),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()

    return row_to_report(updated)


@app.delete("/reports/{report_id}")
def delete_report(report_id: int) -> dict:
    with get_db_connection() as conn:
        row = conn.execute(
            "SELECT id, image_url, after_image_url FROM reports WHERE id = ?",
            (report_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Report not found.")

        image_urls = [row["image_url"], row["after_image_url"]]
        conn.execute("DELETE FROM reports WHERE id = ?", (report_id,))
        conn.commit()

    outputs_root = OUTPUTS_DIR.resolve()
    for url in image_urls:
        if not url:
            continue
        filename = Path(url).name
        if not filename:
            continue
        candidate = (outputs_root / filename).resolve()
        if candidate.parent == outputs_root and candidate.exists() and candidate.is_file():
            candidate.unlink()

    return {"deleted": report_id}
