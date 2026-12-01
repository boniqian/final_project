import streamlit as st

import U1358020
import U1358025
import database

# 建立資料庫
database.create_table()

# 網頁標題
st.title("苗栗南苗道路通報系統")

# 功能選單
menu = st.sidebar.selectbox(
    "功能選單",
    ["道路問題通報", "通報紀錄"]
)

# 呼叫組員 A 的程式
if menu == "道路問題通報":

    report.show_report()

# 呼叫組員 B 的程式
elif menu == "通報紀錄":

    records.show_records()
