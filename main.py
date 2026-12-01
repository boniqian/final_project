
import U1358020
import U1358025
import database


def main():
    database.create_table()

    while True:
        print("\n============================")
        print("    苗栗南苗道路通報系統")
        print("============================")
        print("1. 道路問題通報")
        print("2. 查看通報紀錄")
        print("3. 結束程式")

        choice = input("請選擇功能：").strip()

        if choice == "1":
            U1358020.show_report()

        elif choice == "2":
            U1358025.show_records()

        elif choice == "3":
            print("感謝使用道路通報系統！")
            break

        else:
            print("輸入錯誤，請重新選擇！")


if __name__ == "__main__":
    main()
