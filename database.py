
# 路況通報資料庫

reports = []


# 還原先前儲存的通報

def restore(data):

    global reports

    reports = data if isinstance(data, list) else []


# 取得全部通報

def get_reports():

    return list(reports)


# 新增通報

def add_report(report):

    reports.insert(0, report)


# 刪除指定通報

def delete_report(id):

    reports[:] = [
        r for r in reports
        if r['id'] != id
    ]


# 清除全部通報

def clear():

    reports.clear()
