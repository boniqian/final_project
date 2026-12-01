import sqlite3
from datetime import datetime

def connect_db():
    return sqlite3.connect("traffic.db")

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

    cursor.execute("""
    INSERT INTO reports
    (road, problem, description, time)
    VALUES (?, ?, ?, ?)
    """, (
        road,
        problem,
        description,
        datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ))

    conn.commit()
    conn.close()

def get_reports():

    conn = connect_db()
    cursor = conn.cursor()

    cursor.execute(
        "SELECT * FROM reports ORDER BY id DESC"
    )

    data = cursor.fetchall()
    conn.close()

    return data
