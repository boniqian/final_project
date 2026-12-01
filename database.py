
import sqlite3
from datetime import datetime, timezone, timedelta
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent / "traffic.db"


def connect_db():
    return sqlite3.connect(DB_PATH)


def create_table():
    conn = connect_db()
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            road TEXT,
            problem TEXT,
            description TEXT,
            time TEXT
        )
    """)

    conn.commit()
    conn.close()


def add_report(road, problem, description):
    conn = connect_db()
    cursor = conn.cursor()

    taiwan_time = datetime.now(
        timezone(timedelta(hours=8))
    ).strftime("%Y-%m-%d %H:%M:%S")

    cursor.execute("""
        INSERT INTO reports
        (road, problem, description, time)
        VALUES (?, ?, ?, ?)
    """, (road, problem, description, taiwan_time))

    conn.commit()
    conn.close()


def get_reports():
    conn = connect_db()
    cursor = conn.cursor()

    cursor.execute("""
        SELECT * FROM reports
        ORDER BY id DESC
    """)

    data = cursor.fetchall()

    conn.close()

    return data
