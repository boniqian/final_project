
import database


def show_report():
    print("\n===== 道路問題通報 =====")

    roads = [
        "N01 中正路",
        "N02 中山路",
        "N03 民族路",
        "N04 復興路"
    ]

    print("請選擇道路：")

    for i, road in enumerate(roads, 1):
        print(f"{i}. {road}")

    print("5. 其他道路")

    choice = input("請輸入道路編號：").strip()

    if choice in ["1", "2", "3", "4"]:
        road = roads[int(choice) - 1]

    elif choice == "5":
        road = input("請輸入道路名稱：").strip()

        if not road:
            print("道路名稱不可空白！")
            return

    else:
        print("輸入錯誤！")
        return

    problems = [
        "車禍",
        "道路施工",
        "交通阻塞",
        "其他"
    ]

    print("\n請選擇問題類型：")

    for i, problem in enumerate(problems, 1):
        print(f"{i}. {problem}")

    choice = input("請輸入問題編號：").strip()

    if choice not in ["1", "2", "3", "4"]:
        print("輸入錯誤！")
        return

    problem = problems[int(choice) - 1]

    description = input("請輸入詳細路段及問題描述：").strip()

    if not description:
        print("問題描述不可空白！")
        return

    database.add_report(road, problem, description)

    print("\n通報成功！")
