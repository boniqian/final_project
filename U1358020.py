import streamlit as st
import database

def show_report():

    st.subheader("道路問題通報")

    road = st.selectbox(
        "選擇道路",
        ["N01 中正路", "N02 中山路",
         "N03 民族路", "N04 復興路"]
    )

    problem = st.selectbox(
        "問題類型",
        ["車禍", "道路施工", "交通阻塞", "其他"]
    )

    description = st.text_area("問題描述")

    if st.button("送出通報"):

        database.add_report(
            road, problem, description
        )

        st.success("通報成功！")
