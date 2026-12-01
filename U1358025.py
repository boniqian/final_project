import streamlit as st
import database

def show_records():

    st.subheader("道路通報紀錄")

    reports = database.get_reports()

    for report in reports:

        st.write("道路：", report[1])
        st.write("類型：", report[2])
        st.write("描述：", report[3])
        st.write("時間：", report[4])

        st.divider()
