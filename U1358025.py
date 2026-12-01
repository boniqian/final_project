import database


def show_records():
    print("\n===== 道路通報紀錄 =====")

    reports = database.get_reports()

    if not reports:
        print("目前沒有任何通報紀錄。")
        return

    for report in reports:
        print(f"通報編號：{report[0]}")
        print(f"道路名稱：{report[1]}")
        print(f"問題類型：{report[2]}")
        print(f"詳細描述：{report[3]}")
        print(f"通報時間：{report[4]}")
        print("-" * 35)

    print(f"目前共有 {len(reports)} 筆通報紀錄。")
