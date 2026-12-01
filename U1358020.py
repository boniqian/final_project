pip install streamlit

import streamlit as st
import sqlite3
from datetime import datetime

# 建立資料庫
conn = sqlite3.connect("traffic.db")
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

# 網頁標題
st.title("🚧 苗栗南苗道路通報系統")
st.write("歡迎使用道路事故與施工通報系統")

# Google 地圖
st.subheader("📍 南苗區域地圖")

st.components.v1.iframe(
    "https://www.google.com/maps?q=苗栗市南苗&output=embed",
    height=350
)

# 通報表單
st.subheader("📝 問題回報")

roads = {
    "N01 - 中正路": "N01",
    "N02 - 中山路": "N02",
    "N03 - 民族路": "N03",
    "N04 - 復興路": "N04",
    "N05 - 中華路": "N05",
    "N06 - 為公路": "N06"
}

road = st.selectbox(
    "請選擇發生路段",
    list(roads.keys())
)

problem = st.selectbox(
    "請選擇問題類型",
    ["車禍", "道路施工", "交通阻塞", "其他"]
)

description = st.text_area(
    "問題描述",
    placeholder="請簡單描述目前路況..."
)

if st.button("送出通報"):

    cursor.execute("""
    INSERT INTO reports
    (road, problem, description, time)
    VALUES (?, ?, ?, ?)
    """, (
        roads[road],
        problem,
        description,
        datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ))

    conn.commit()

    st.success("通報成功！")

# 顯示通報紀錄
st.subheader("📋 最新通報紀錄")

cursor.execute("""
SELECT * FROM reports ORDER BY id DESC
""")

data = cursor.fetchall()

for report in data:
    st.write("路段代號：", report[1])
    st.write("問題類型：", report[2])
    st.write("問題描述：", report[3])
    st.write("通報時間：", report[4])
    st.divider()

conn.close()
streamlit run app.py
